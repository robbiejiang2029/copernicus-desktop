// Block9: 预算计量接通（独立模块，未改共享加载文件）。
// 数据口径（诚实边界）：
// - cmd_get_quota_gauge 只读 cli_adapters 的 budget_used / budget_calls，
//   即 CLI Agent 的累计执行次数 / 次数上限；不含 smart_agents 群聊预算。
// - cmd_get_usage_metrics 是近 30 天成功模型调用计数（本地/云端），
//   与上面的执行次数不是同一口径，不能相加，也不是预算内用量。
// - token 计量（2026-12-22 接通计量层）：后端 model_calls 新增
//   provider/model/input_tokens/output_tokens，只记服务商真实返回的 usage，
//   cmd_get_usage_metrics 汇总近 30 天并报覆盖次数；前端只显示真实数。
//   费用仍未接通（无带版本价格表），不显示金额、不估算。
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CopernicusBlock9Budget = api;
  if (typeof document !== 'undefined') api.mount();
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const WARN_RATIO = 0.8;
  const T = (s) => (typeof uiText === 'function' ? uiText(s) : s);
  const HE = (e) => (typeof humanError === 'function' ? humanError(e) : String(e));

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    }[c]));
  }

  function toCount(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  // 归一化一条 quota 记录。占比一律用 used/limit 重算，不盲信后端
  // percent/warning（后端 limit=0 时 percent=null、warning=false，
  // 但语义上上限为 0 即已用尽，前端必须如实提醒）。
  function normalizeQuota(row) {
    const source = row && typeof row === 'object' ? row : {};
    const used = toCount(source.used);
    let limit = null;
    let limitInvalid = false;
    if (source.limit != null && source.limit !== '') {
      const n = Number(source.limit);
      if (Number.isFinite(n) && n >= 0) limit = Math.floor(n);
      else limitInvalid = true;
    }
    const ratio = limit != null && limit > 0 ? used / limit : null;
    const percent = ratio == null ? null : Math.round(ratio * 1000) / 10;
    let status = 'unlimited';
    if (limit != null) {
      if (limit === 0 || used >= limit) status = 'exhausted';
      else if (ratio >= WARN_RATIO) status = 'warning';
      else status = 'ok';
    }
    return {
      name: String(source.name || source.agent || 'Agent'),
      used,
      limit,
      limitInvalid,
      percent,
      ratio,
      remaining: limit == null ? null : Math.max(0, limit - used),
      overBy: limit == null ? 0 : Math.max(0, used - limit),
      status,
    };
  }

  function summarizeQuota(rows) {
    const items = (Array.isArray(rows) ? rows : []).map(normalizeQuota);
    const capped = items.filter((q) => q.limit != null);
    const unlimited = items.filter((q) => q.limit == null);
    const cappedUsed = capped.reduce((s, q) => s + q.used, 0);
    const cappedLimit = capped.reduce((s, q) => s + q.limit, 0);
    const bySeverity = items
      .filter((q) => q.status === 'exhausted' || q.status === 'warning')
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'exhausted' ? -1 : 1;
        return (b.ratio == null ? Infinity : b.ratio) - (a.ratio == null ? Infinity : a.ratio);
      });
    return {
      items,
      totalUsed: items.reduce((s, q) => s + q.used, 0),
      cappedCount: capped.length,
      cappedUsed,
      cappedLimit,
      // 总占比只算有上限的 Agent；无上限的已用次数不进分母，避免误导。
      cappedPercent: cappedLimit > 0 ? Math.round((cappedUsed / cappedLimit) * 1000) / 10 : null,
      cappedRemaining: Math.max(0, cappedLimit - cappedUsed),
      unlimitedCount: unlimited.length,
      unlimitedUsed: unlimited.reduce((s, q) => s + q.used, 0),
      warningCount: items.filter((q) => q.status === 'warning').length,
      exhaustedCount: items.filter((q) => q.status === 'exhausted').length,
      alerts: bySeverity,
    };
  }

  function statusText(q) {
    if (q.status === 'exhausted') {
      return q.overBy > 0 ? T('已超上限 {n} 次').replace('{n}', q.overBy) : T('已用尽');
    }
    if (q.status === 'warning') return T('快用完，还剩 {n} 次').replace('{n}', q.remaining);
    if (q.status === 'ok') return T('还剩 {n} 次').replace('{n}', q.remaining);
    return q.limitInvalid ? T('上限数据无效，按未设上限显示') : T('未设上限');
  }

  function quotaRowHtml(q) {
    const limitText = q.limit == null ? T('未设上限') : String(q.limit);
    const percentText = q.percent == null ? '—' : q.percent + '%';
    const barWidth = q.percent == null ? 0 : Math.min(100, q.percent);
    const bar = q.limit == null ? '' :
      '<div class="b9-bar" role="progressbar" aria-label="' + esc(q.name + T(' 预算用量')) + '" ' +
      'aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(barWidth) + '">' +
      '<i class="b9-fill b9-fill-' + q.status + '" style="width:' + barWidth + '%"></i></div>';
    return '<section class="b9-agent b9-agent-' + q.status + '">' +
      '<div class="b9-row"><strong>' + esc(q.name) + '</strong>' +
      '<span class="b9-status b9-status-' + q.status + '">' + esc(statusText(q)) + '</span></div>' +
      '<div class="b9-row b9-nums"><span>' + T('已用 {n} 次').replace('{n}', q.used) + '</span>' +
      '<span>' + T('上限 {n}').replace('{n}', limitText) + (q.limit == null ? '' : T(' 次')) + '</span>' +
      '<span>' + T('占比 {p}').replace('{p}', percentText) + '</span></div>' + bar + '</section>';
  }

  // 纯渲染：quota 读取失败时如实报错，不拿 0 冒充真实用量。
  function renderBudgetHtml(input) {
    const data = input || {};
    if (data.quotaError) {
      return '<p class="b9-alert" role="alert">' + esc(T('预算读取失败：') + HE(data.quotaError)) +
        esc(T('。没有拿到真实数据，这里不显示猜测数字。')) + '</p>' + tokenNoteHtml(data.usage);
    }
    const s = summarizeQuota(data.quota);
    const usage = data.usage && typeof data.usage === 'object' ? data.usage : null;
    let html = '<p class="b9-muted">' + T('这里统计 CLI Agent 的累计执行次数（真实读库）。群聊智能体的预算不在这个命令里，不冒充全量。') + '</p>';

    if (s.exhaustedCount || s.warningCount) {
      html += '<p class="b9-alert" role="alert">' +
        (s.exhaustedCount ? T('{n} 个 Agent 已用尽或超上限，继续执行会被预算闸门拒绝。').replace('{n}', s.exhaustedCount) : '') +
        (s.warningCount ? T('{n} 个 Agent 已用掉八成以上。').replace('{n}', s.warningCount) : '') +
        ' ' + T('需要继续用，请先调高上限。') + '</p>';
    }

    html += '<div class="b9-summary">' +
      '<div class="b9-stat"><span>' + T('全部已用') + '</span><strong>' + T('{n} 次').replace('{n}', s.totalUsed) + '</strong></div>' +
      '<div class="b9-stat"><span>' + T('有上限用量') + '</span><strong>' + s.cappedUsed + ' / ' + s.cappedLimit +
      T(' 次') + (s.cappedPercent == null ? '' : '（' + s.cappedPercent + '%）') + '</strong></div>' +
      '<div class="b9-stat"><span>' + T('有上限还剩') + '</span><strong>' + T('{n} 次').replace('{n}', s.cappedRemaining) + '</strong></div>' +
      '<div class="b9-stat"><span>' + T('未设上限') + '</span><strong>' + T('{n} 个 · 已用 {m} 次').replace('{n}', s.unlimitedCount).replace('{m}', s.unlimitedUsed) + '</strong></div></div>';

    html += s.items.length ? s.items.map(quotaRowHtml).join('') :
      '<p class="b9-muted">' + T('暂无 CLI Agent 额度记录。接入 Agent 后，这里会显示已用、上限和占比。') + '</p>';

    if (usage) {
      html += '<section class="b9-usage"><h3>' + T('近 30 天模型调用') + '</h3>' +
        '<div class="b9-row"><span>' + T('本地模型成功调用') + '</span><strong>' + T('{n} 次').replace('{n}', toCount(usage.local_calls_30)) + '</strong></div>' +
        '<div class="b9-row"><span>' + T('云端模型成功调用') + '</span><strong>' + T('{n} 次').replace('{n}', toCount(usage.cloud_calls_30)) + '</strong></div>' +
        '<p class="b9-muted">' + T('这是调用次数统计，和上面的 Agent 执行预算不是同一口径，不能相加。') + '</p></section>';
    } else if (data.usageError) {
      html += '<p class="b9-muted">' + esc(T('近 30 天模型调用读取失败：') + HE(data.usageError)) + esc(T('（不影响上面的预算数字）。')) + '</p>';
    }
    return html + tokenNoteHtml(usage);
  }

  // token 区：后端给了真实汇总（input_tokens_30 等）且有采集到的调用，
  // 就显示真实数与覆盖率；旧后端/还没采集到，如实说尚未接通，不显示假 0。
  // 费用在任何情况下都不显示（无价格表）。
  function tokenSummary(usage) {
    const meter = typeof CopernicusTokenMeter !== 'undefined' ? CopernicusTokenMeter : null;
    if (meter && meter.normalizeUsageSummary) return meter.normalizeUsageSummary(usage);
    if (!usage || typeof usage !== 'object') return null;
    if (usage.input_tokens_30 == null && usage.output_tokens_30 == null &&
        usage.token_calls_30 == null) return null;
    const inputTokens = toCount(usage.input_tokens_30);
    const outputTokens = toCount(usage.output_tokens_30);
    const reportedCalls = toCount(usage.token_calls_30);
    const totalCalls = toCount(usage.local_calls_30) + toCount(usage.cloud_calls_30);
    return {
      inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
      reportedCalls, totalCalls,
      coveragePercent: totalCalls ? Math.round((reportedCalls / totalCalls) * 1000) / 10 : null,
    };
  }

  function tokenNoteHtml(usage) {
    const summary = tokenSummary(usage);
    if (!summary || !summary.reportedCalls) {
      return '<p class="b9-token-note">' + T('token 用量与费用尚未接通：现在只按可核对的执行次数计量，不显示金额，也不按次数估算 token 或费用。接通后会按服务商返回的真实 usage 展示。') + '</p>';
    }
    const meter = typeof CopernicusTokenMeter !== 'undefined' ? CopernicusTokenMeter : null;
    if (meter && meter.renderTokenHtml) return meter.renderTokenHtml(summary);
    const coverage = summary.coveragePercent == null ? ''
      : T('（近 30 天成功调用里 {a} / {b} 次有真实 usage，覆盖 {p}%；没采集到的不估算）')
          .replace('{a}', summary.reportedCalls).replace('{b}', summary.totalCalls)
          .replace('{p}', summary.coveragePercent);
    return '<section class="b9-tokens"><h3>' + T('近 30 天 token 用量（服务商真实返回）') + '</h3>' +
      '<div class="b9-row"><span>' + T('输入 token') + '</span><strong>' + summary.inputTokens + '</strong></div>' +
      '<div class="b9-row"><span>' + T('输出 token') + '</span><strong>' + summary.outputTokens + '</strong></div>' +
      '<div class="b9-row"><span>' + T('合计 token') + '</span><strong>' + summary.totalTokens + '</strong></div>' +
      '<p class="b9-muted">' + esc(coverage) + '</p>' +
      '<p class="b9-token-note">' + T('费用尚未接通：没有带版本的价格表之前不显示金额，也不按 token 估算费用。') + '</p></section>';
  }

  // invokeFn 可注入，便于测试；quota 失败与 usage 失败分开报告。
  async function loadBudget(invokeFn) {
    const call = invokeFn || (typeof invoke === 'function' ? invoke : null);
    if (!call) return { quota: null, quotaError: T('后端命令不可用'), usage: null, usageError: null };
    const settle = async (cmd) => {
      try { return { value: await call(cmd), error: null }; }
      catch (e) { return { value: null, error: String((e && e.message) || e) }; }
    };
    const [quota, usage] = await Promise.all([
      settle('cmd_get_quota_gauge'),
      settle('cmd_get_usage_metrics'),
    ]);
    return {
      quota: Array.isArray(quota.value) ? quota.value : null,
      quotaError: quota.error || (Array.isArray(quota.value) ? null : T('预算数据格式不对')),
      usage: usage.value,
      usageError: usage.error,
    };
  }

  function mount() {
    if (typeof document === 'undefined' || document.getElementById('b9-fab')) return;
    const button = document.createElement('button');
    button.id = 'b9-fab';
    button.type = 'button';
    const fabLabel = () => { button.textContent = typeof uiText === 'function' ? uiText('预算计量') : '预算计量'; }; fabLabel(); window.addEventListener('languagechange-ui', fabLabel);
    const panel = document.createElement('div');
    panel.id = 'b9-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    const shell = () => {
      panel.setAttribute('aria-label', T('预算计量'));
      panel.innerHTML = '<div class="b9-row"><h2>' + T('预算计量') + '</h2>' +
        '<span class="b9-actions"><button type="button" id="b9-refresh">' + T('刷新') + '</button>' +
        '<button type="button" id="b9-close">' + T('关闭') + '</button></span></div>' +
        '<div id="b9-body">' + T('加载中…') + '</div>';
      panel.querySelector('#b9-close').onclick = () => { panel.hidden = true; };
      panel.querySelector('#b9-refresh').onclick = render;
    };
    async function render() {
      const body = panel.querySelector('#b9-body');
      body.textContent = T('加载中…');
      body.innerHTML = renderBudgetHtml(await loadBudget());
    }
    shell();
    document.body.append(button, panel);
    button.onclick = () => { panel.hidden = false; render(); };
    window.addEventListener('languagechange-ui', () => { shell(); if (!panel.hidden) render(); });
  }

  return { WARN_RATIO, normalizeQuota, summarizeQuota, statusText, tokenSummary, renderBudgetHtml, loadBudget, mount };
});
