// 预算 token 计量（2026-12-22，本地接通计量层）：
// 只认服务商响应里真实返回的 usage，拿不到就记「未采集」，绝不按
// 字数/次数估算 token，更不折算金额（没有带版本的价格表就不谈钱）。
//
// 口径：
// - OpenAI 兼容接口：usage.prompt_tokens / completion_tokens / total_tokens
// - Anthropic：usage.input_tokens / output_tokens（无 total，自己相加是算术不是估算）
// - Ollama 本机：prompt_eval_count / eval_count
// - Google Gemini：usageMetadata.promptTokenCount / candidatesTokenCount / totalTokenCount
// 汇总时同时报覆盖率：多少次调用有真实 usage、多少次没有，避免拿
// 部分数据冒充全量。历史记录（接通前）没有 token 字段，算未采集。
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CopernicusTokenMeter = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const WARN_RATIO = 0.8;
  const T = (s) => (typeof uiText === 'function' ? uiText(s) : s);

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    }[c]));
  }

  // token 数必须是有限非负整数；脏数据返回 null（未采集），不编 0 冒充。
  function toTokens(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  }

  function makeUsage(inputTokens, outputTokens, totalTokens, format) {
    if (inputTokens == null && outputTokens == null && totalTokens == null) return null;
    const total = totalTokens != null
      ? totalTokens
      : (inputTokens || 0) + (outputTokens || 0);
    return {
      inputTokens,
      outputTokens,
      totalTokens: total,
      source: 'provider_reported',
      format,
    };
  }

  // 解析一次模型调用的真实 usage。payload 是服务商原始响应 JSON。
  // 识别不了/没返回 usage 一律 null，调用方记未采集。
  function parseUsage(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const usage = payload.usage && typeof payload.usage === 'object' ? payload.usage : null;
    if (usage) {
      if (usage.prompt_tokens != null || usage.completion_tokens != null) {
        return makeUsage(toTokens(usage.prompt_tokens), toTokens(usage.completion_tokens),
          toTokens(usage.total_tokens), 'openai');
      }
      if (usage.input_tokens != null || usage.output_tokens != null) {
        return makeUsage(toTokens(usage.input_tokens), toTokens(usage.output_tokens),
          toTokens(usage.total_tokens), 'anthropic');
      }
    }
    if (payload.prompt_eval_count != null || payload.eval_count != null) {
      return makeUsage(toTokens(payload.prompt_eval_count), toTokens(payload.eval_count),
        null, 'ollama');
    }
    const meta = payload.usageMetadata && typeof payload.usageMetadata === 'object'
      ? payload.usageMetadata : null;
    if (meta) {
      return makeUsage(toTokens(meta.promptTokenCount), toTokens(meta.candidatesTokenCount),
        toTokens(meta.totalTokenCount), 'gemini');
    }
    return null;
  }

  // 一条 model_calls 记录归一：兼容后端字段名（input_tokens/output_tokens）
  // 与前端字段名（inputTokens/outputTokens）。两边都缺 = 未采集。
  function normalizeRecord(row) {
    const r = row && typeof row === 'object' ? row : {};
    const inputTokens = toTokens(r.input_tokens != null ? r.input_tokens : r.inputTokens);
    const outputTokens = toTokens(r.output_tokens != null ? r.output_tokens : r.outputTokens);
    const reported = inputTokens != null || outputTokens != null;
    return {
      provider: r.provider ? String(r.provider) : null,
      model: r.model ? String(r.model) : null,
      route: r.route ? String(r.route) : null,
      success: r.success == null ? null : Boolean(r.success),
      inputTokens,
      outputTokens,
      totalTokens: reported ? (inputTokens || 0) + (outputTokens || 0) : null,
      reported,
    };
  }

  // 汇总：只加真实上报的；覆盖率单独报，未采集的不进分子也不假装是 0 用量。
  function summarizeTokens(rows) {
    const records = (Array.isArray(rows) ? rows : []).map(normalizeRecord);
    const reported = records.filter((r) => r.reported);
    const byProvider = {};
    for (const r of reported) {
      const key = r.provider || r.route || T('未知来源');
      if (!byProvider[key]) {
        byProvider[key] = { provider: key, calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      }
      byProvider[key].calls += 1;
      byProvider[key].inputTokens += r.inputTokens || 0;
      byProvider[key].outputTokens += r.outputTokens || 0;
      byProvider[key].totalTokens += r.totalTokens || 0;
    }
    return {
      calls: records.length,
      reportedCalls: reported.length,
      unreportedCalls: records.length - reported.length,
      coveragePercent: records.length
        ? Math.round((reported.length / records.length) * 1000) / 10 : null,
      inputTokens: reported.reduce((s, r) => s + (r.inputTokens || 0), 0),
      outputTokens: reported.reduce((s, r) => s + (r.outputTokens || 0), 0),
      totalTokens: reported.reduce((s, r) => s + (r.totalTokens || 0), 0),
      byProvider: Object.values(byProvider).sort((a, b) => b.totalTokens - a.totalTokens),
    };
  }

  // 后端 usage_metrics 的 token 汇总字段归一（cmd_get_usage_metrics 扩展后）。
  // 字段缺失（旧后端）返回 null，界面按「尚未接通」处理，不显示假 0。
  function normalizeUsageSummary(usage) {
    if (!usage || typeof usage !== 'object') return null;
    if (usage.input_tokens_30 == null && usage.output_tokens_30 == null &&
        usage.token_calls_30 == null) return null;
    const inputTokens = toTokens(usage.input_tokens_30) || 0;
    const outputTokens = toTokens(usage.output_tokens_30) || 0;
    const reportedCalls = toTokens(usage.token_calls_30) || 0;
    const totalCalls = (toTokens(usage.local_calls_30) || 0) + (toTokens(usage.cloud_calls_30) || 0);
    return {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      reportedCalls,
      totalCalls,
      coveragePercent: totalCalls
        ? Math.round((reportedCalls / totalCalls) * 1000) / 10 : null,
    };
  }

  // token 预算判定：与次数预算同一口径（八成警告、用尽/超限如实）。
  // limit 为空 = 未设上限；limit=0 = 已用尽。
  function tokenBudgetStatus(usedTokens, limitTokens) {
    const used = toTokens(usedTokens) || 0;
    if (limitTokens == null || limitTokens === '') {
      return { status: 'unlimited', used, limit: null, percent: null, remaining: null, overBy: 0 };
    }
    const limit = toTokens(limitTokens);
    if (limit == null) {
      return { status: 'unlimited', used, limit: null, percent: null, remaining: null, overBy: 0, limitInvalid: true };
    }
    const percent = limit > 0 ? Math.round((used / limit) * 1000) / 10 : null;
    let status = 'ok';
    if (limit === 0 || used >= limit) status = 'exhausted';
    else if (used / limit >= WARN_RATIO) status = 'warning';
    return {
      status,
      used,
      limit,
      percent,
      remaining: Math.max(0, limit - used),
      overBy: Math.max(0, used - limit),
    };
  }

  function formatTokens(n) {
    const v = toTokens(n);
    if (v == null) return '—';
    return v.toLocaleString('en-US');
  }

  // 渲染 token 区：有真实数据就显示真实数 + 覆盖率；没有就明说尚未采集到。
  // 任何情况下不显示金额、不估算。
  function renderTokenHtml(summary) {
    if (!summary || !summary.reportedCalls) {
      return '<p class="b9-token-note">' + T('token 用量尚未采集到：现在只按可核对的执行次数计量，不显示金额，也不按次数估算 token 或费用。模型调用返回真实 usage 后，这里会按真实数展示。') + '</p>';
    }
    const coverage = summary.coveragePercent == null ? ''
      : T('（近 30 天成功调用里 {a} / {b} 次有真实 usage，覆盖 {p}%；没采集到的不估算）')
          .replace('{a}', summary.reportedCalls).replace('{b}', summary.totalCalls)
          .replace('{p}', summary.coveragePercent);
    return '<section class="b9-tokens"><h3>' + T('近 30 天 token 用量（服务商真实返回）') + '</h3>' +
      '<div class="b9-row"><span>' + T('输入 token') + '</span><strong>' + esc(formatTokens(summary.inputTokens)) + '</strong></div>' +
      '<div class="b9-row"><span>' + T('输出 token') + '</span><strong>' + esc(formatTokens(summary.outputTokens)) + '</strong></div>' +
      '<div class="b9-row"><span>' + T('合计 token') + '</span><strong>' + esc(formatTokens(summary.totalTokens)) + '</strong></div>' +
      '<p class="b9-muted">' + esc(coverage) + '</p>' +
      '<p class="b9-token-note">' + T('费用尚未接通：没有带版本的价格表之前不显示金额，也不按 token 估算费用。') + '</p></section>';
  }

  return {
    WARN_RATIO,
    toTokens,
    parseUsage,
    normalizeRecord,
    summarizeTokens,
    normalizeUsageSummary,
    tokenBudgetStatus,
    formatTokens,
    renderTokenHtml,
  };
});
