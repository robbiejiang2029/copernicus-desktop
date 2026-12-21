const fs = require('fs');
const assert = require('assert');
const meter = require('./src/token-meter.js');
const budget = require('./src/block9-budget.js');
const {
  parseUsage, summarizeTokens, normalizeUsageSummary, tokenBudgetStatus, renderTokenHtml,
} = meter;

// --- 只认服务商真实 usage：四种格式 ---
assert.deepStrictEqual(
  parseUsage({ usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } }),
  { inputTokens: 11, outputTokens: 7, totalTokens: 18, source: 'provider_reported', format: 'openai' });
assert.deepStrictEqual(
  parseUsage({ usage: { input_tokens: 3, output_tokens: 5 } }),
  { inputTokens: 3, outputTokens: 5, totalTokens: 8, source: 'provider_reported', format: 'anthropic' });
assert.strictEqual(parseUsage({ prompt_eval_count: 20, eval_count: 9 }).totalTokens, 29);
assert.strictEqual(parseUsage({
  usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 6, totalTokenCount: 10 },
}).format, 'gemini');
// 没返回 / 脏数据：一律未采集，不估算、不编 0
assert.strictEqual(parseUsage({ choices: [{ message: { content: 'hi' } }] }), null);
assert.strictEqual(parseUsage({ usage: { prompt_tokens: -1 } }), null);
assert.strictEqual(parseUsage(null), null);
assert.strictEqual(parseUsage('usage'), null);

// --- 汇总报覆盖率，未采集不冒充 0 用量 ---
const summary = summarizeTokens([
  { provider: 'deepseek', input_tokens: 100, output_tokens: 50 },
  { provider: 'deepseek', input_tokens: null, output_tokens: null },
  { provider: 'ollama', inputTokens: 20, outputTokens: 10 },
  {},
]);
assert.strictEqual(summary.calls, 4);
assert.strictEqual(summary.reportedCalls, 2);
assert.strictEqual(summary.unreportedCalls, 2);
assert.strictEqual(summary.coveragePercent, 50);
assert.strictEqual(summary.totalTokens, 180);
assert.strictEqual(summary.byProvider[0].provider, 'deepseek');
assert.strictEqual(summarizeTokens([]).coveragePercent, null);

// --- 后端汇总字段：旧后端缺字段返回 null（界面按未接通处理）---
assert.strictEqual(normalizeUsageSummary({ local_calls_30: 1, cloud_calls_30: 2 }), null);
const backend = normalizeUsageSummary({
  local_calls_30: 2, cloud_calls_30: 3,
  input_tokens_30: 1000, output_tokens_30: 500, token_calls_30: 4,
});
assert.strictEqual(backend.totalTokens, 1500);
assert.strictEqual(backend.coveragePercent, 80);

// --- token 预算判定与次数预算同口径 ---
assert.strictEqual(tokenBudgetStatus(10, null).status, 'unlimited');
assert.strictEqual(tokenBudgetStatus(79, 100).status, 'ok');
assert.strictEqual(tokenBudgetStatus(80, 100).status, 'warning');
assert.strictEqual(tokenBudgetStatus(100, 100).status, 'exhausted');
assert.strictEqual(tokenBudgetStatus(0, 0).status, 'exhausted');
assert.strictEqual(tokenBudgetStatus(130, 100).overBy, 30);
assert.strictEqual(tokenBudgetStatus(10, -1).limitInvalid, true);

// --- 渲染：有真实数显示真实数+覆盖率；没有就说未采集；永不显示金额 ---
const html = renderTokenHtml(backend);
for (const k of ['输入 token', '1,000', '输出 token', '合计 token', '1,500', '覆盖 80%', '费用尚未接通']) {
  assert(html.includes(k), '渲染缺：' + k);
}
assert(!/[¥$€£]/.test(html), '不得显示金额符号');
const empty = renderTokenHtml(null);
assert(empty.includes('尚未采集到') && empty.includes('不按次数估算'));
assert(!/[¥$€£]/.test(empty));

// --- 预算面板接通：usage 带 token 字段就显示真实 token 区 ---
const panel = budget.renderBudgetHtml({
  quota: [{ name: '甲', used: 1, limit: 10 }],
  usage: {
    local_calls_30: 2, cloud_calls_30: 3,
    input_tokens_30: 1000, output_tokens_30: 500, token_calls_30: 4,
  },
});
assert(panel.includes('近 30 天 token 用量'), '面板应显示 token 区');
assert(panel.includes('费用尚未接通'));
assert(!panel.includes('token 用量与费用尚未接通'), '已采集到就不许再说 token 未接通');
assert(!/[¥$€£]/.test(panel));
// 旧后端（无 token 字段）保持原诚实文案
const legacy = budget.renderBudgetHtml({
  quota: [],
  usage: { local_calls_30: 1, cloud_calls_30: 1 },
});
assert(legacy.includes('token 用量与费用尚未接通'));

// --- 静态检查：Rust 采集链路在位（本机无 cargo，只做静态断言）---
const router = fs.readFileSync('src-tauri/src/router.rs', 'utf8');
for (const k of ['pub struct TokenUsage', 'parse_cloud_usage', 'prompt_eval_count',
  'chat_with_risk_with_usage', 'call_cloud_with_usage']) {
  assert(router.includes(k), 'router.rs 缺：' + k);
}
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
for (const k of ['ALTER TABLE model_calls ADD COLUMN input_tokens',
  'record_model_call_with_usage', 'input_tokens_30', 'token_calls_30']) {
  assert(daemon.includes(k), 'daemon.rs 缺：' + k);
}
console.log('test-token-meter ok');
