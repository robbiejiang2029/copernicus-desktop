const fs = require('fs');
const assert = require('assert');
const budget = require('./src/block9-budget.js');
const { normalizeQuota, summarizeQuota, renderBudgetHtml, loadBudget } = budget;

// --- 状态判定：未设上限 / 正常 / 八成警告 / 用尽 / 超限 / 上限为 0 ---
assert.strictEqual(normalizeQuota({ name: 'a', used: 5, limit: null }).status, 'unlimited');
assert.strictEqual(normalizeQuota({ name: 'a', used: 5, limit: null }).percent, null);
assert.strictEqual(normalizeQuota({ name: 'a', used: 7, limit: 10 }).status, 'ok');
assert.strictEqual(normalizeQuota({ name: 'a', used: 8, limit: 10 }).status, 'warning', '80% 应警告');
assert.strictEqual(normalizeQuota({ name: 'a', used: 10, limit: 10 }).status, 'exhausted');
const over = normalizeQuota({ name: 'a', used: 13, limit: 10 });
assert.strictEqual(over.status, 'exhausted');
assert.strictEqual(over.overBy, 3);
assert.strictEqual(over.remaining, 0);
assert.strictEqual(over.percent, 130, '占比如实超过 100，不截断数字本身');
// 后端 limit=0 时 percent=null/warning=false，前端必须纠正为已用尽
const zero = normalizeQuota({ name: 'a', used: 0, limit: 0, percent: null, warning: false });
assert.strictEqual(zero.status, 'exhausted');
assert.strictEqual(zero.percent, null);
// 脏数据不编数字：负数/非数字上限按无效处理，已用钳到非负整数
assert.strictEqual(normalizeQuota({ name: 'a', used: -3, limit: -1 }).used, 0);
assert.strictEqual(normalizeQuota({ name: 'a', used: 1, limit: -1 }).limitInvalid, true);
assert.strictEqual(normalizeQuota(null).name, 'Agent');
assert.strictEqual(normalizeQuota({ used: '4.9', limit: '10' }).percent, 40);

// --- 汇总：总占比只算有上限的，无上限不进分母 ---
const s = summarizeQuota([
  { name: '甲', used: 8, limit: 10 },
  { name: '乙', used: 12, limit: 10 },
  { name: '丙', used: 100, limit: null },
]);
assert.strictEqual(s.totalUsed, 120);
assert.strictEqual(s.cappedUsed, 20);
assert.strictEqual(s.cappedLimit, 20);
assert.strictEqual(s.cappedPercent, 100);
assert.strictEqual(s.unlimitedUsed, 100);
assert.strictEqual(s.warningCount, 1);
assert.strictEqual(s.exhaustedCount, 1);
assert.strictEqual(s.alerts[0].name, '乙', '用尽排在警告前');
assert.strictEqual(summarizeQuota([]).cappedPercent, null);
assert.strictEqual(summarizeQuota(undefined).items.length, 0);

// --- 渲染：已用/上限/占比/超限提醒齐全，名称转义 ---
const html = renderBudgetHtml({
  quota: [
    { name: '<甲>', used: 13, limit: 10 },
    { name: '乙', used: 3, limit: null },
  ],
  usage: { local_calls_30: 4, cloud_calls_30: 6 },
});
for (const k of ['已用 13 次', '上限 10 次', '占比 130%', '已超上限 3 次', '未设上限',
  '近 30 天模型调用', '不能相加', 'token 用量与费用尚未接通', '不显示金额',
  '不按次数估算', '群聊智能体的预算不在这个命令里', 'role="alert"', 'role="progressbar"']) {
  assert(html.includes(k), '渲染缺：' + k);
}
assert(html.includes('&lt;甲&gt;') && !html.includes('<甲>'), '名称必须转义');
// token 未接通：绝不出现货币符号或估算金额
assert(!/[¥$€£]/.test(html), '不得显示金额符号');
assert(!/约\s*\d|estimated cost/i.test(html), '不得估算费用');
// 空数据与读取失败都如实说明，不拿 0 冒充
assert(renderBudgetHtml({ quota: [] }).includes('暂无 CLI Agent 额度记录'));
const failed = renderBudgetHtml({ quotaError: 'db locked' });
assert(failed.includes('预算读取失败') && failed.includes('不显示猜测数字'));
assert(!failed.includes('全部已用'), '失败时不显示假汇总');

// --- 数据加载：两命令分开报告，usage 失败不拖垮 quota ---
(async () => {
  const ok = await loadBudget(async (cmd) =>
    cmd === 'cmd_get_quota_gauge' ? [{ name: '甲', used: 1, limit: 2 }] : { local_calls_30: 1, cloud_calls_30: 2 });
  assert.strictEqual(ok.quotaError, null);
  assert.strictEqual(ok.usage.cloud_calls_30, 2);

  const partial = await loadBudget(async (cmd) => {
    if (cmd === 'cmd_get_usage_metrics') throw new Error('no metrics');
    return [];
  });
  assert.deepStrictEqual(partial.quota, []);
  assert.strictEqual(partial.usageError, 'no metrics');

  const bad = await loadBudget(async () => { throw new Error('boom'); });
  assert.strictEqual(bad.quotaError, 'boom');
  const wrongShape = await loadBudget(async (cmd) => (cmd === 'cmd_get_quota_gauge' ? {} : null));
  assert.strictEqual(wrongShape.quotaError, '预算数据格式不对');

  // --- 静态检查：只新增独立文件，命令名与样式齐全 ---
  const js = fs.readFileSync('src/block9-budget.js', 'utf8');
  const css = fs.readFileSync('src/block9-budget.css', 'utf8');
  for (const k of ['cmd_get_quota_gauge', 'cmd_get_usage_metrics', 'b9-fab', 'b9-panel']) {
    assert(js.includes(k), 'js 缺：' + k);
  }
  for (const k of ['#b9-panel', '.b9-bar', '.b9-fill-exhausted', '@media (max-width:640px)']) {
    assert(css.includes(k), 'css 缺：' + k);
  }
  assert(fs.existsSync('docs/预算计量接通评估-2026-12-21.md'), '缺评估文档');
  console.log('test-block9-budget ok');
})().catch((e) => { console.error(e); process.exit(1); });
