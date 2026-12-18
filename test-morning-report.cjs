const assert = require('node:assert/strict');
const fs = require('node:fs');

// 早报条目化（V3.0 §五 半做项第一步：逐条查看证据）。
// 数据全部来自 cmd_get_morning_report 的真实返回；点击条目走既有
// showTaskResult 证据路径；计数为 0 不渲染行；不画没有数据支撑的假按钮（哲学⑪）。

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');

// 提取 loadMorningReport 函数体，断言只针对本功能，避免误伤其他模块。
const start = html.indexOf('async function loadMorningReport()');
assert.ok(start > 0, 'loadMorningReport must exist');
const end = html.indexOf('\nasync function ', start + 10);
assert.ok(end > start, 'loadMorningReport must be followed by another function');
const block = html.slice(start, end);

// 数据来源：只允许来自 cmd_get_morning_report 的真实返回。
assert.match(block, /cmd_get_morning_report/);
assert.match(block, /r\.recent_tasks/);
assert.match(block, /r\.pending_approvals/);
assert.match(block, /r\.running_tasks/);

// 逐条条目：真实任务数据 + 既有 showTaskResult 证据路径（结果/产物/验证记录）。
assert.match(block, /showTaskResult\(this\.dataset\.taskId\)/);
assert.match(block, /taskLabel\(t\.status\)/);
assert.match(block, /taskTagClass\(t\.status\)/);

// 诚实渲染：计数为 0 不渲染行；列表为空用既有「暂无任务」文案，不留假骨架。
assert.match(block, /if \(r\.pending_approvals > 0\)/);
assert.match(block, /if \(r\.running_tasks > 0\)/);
assert.match(block, /uiText\('暂无任务'\)/);

// 状态词汇与文案走八语言键，不在模板里硬编码中文（早报标题同样走键）。
assert.match(block, /uiText\('早报'\)/);
assert.match(block, /uiText\('最近任务'\)/);
assert.match(block, /uiText\('待审批'\)/);
assert.match(block, /uiText\('运行中'\)/);
assert.match(block, /uiText\('项'\)/);
assert.match(block, /uiText\('点击查看'\)/);
assert.doesNotMatch(block, /早报<\/div>/, '早报 title must go through uiText, not hardcoded');

// 哲学⑪：不画假入口——早报块不得出现伪造的打开文件/外链/付费接口占位按钮。
assert.doesNotMatch(block, /cmd_open_external_link/);
assert.doesNotMatch(block, /打开文件/);
assert.doesNotMatch(block, /shell|spawn/);

// 渲染进今天页与全屏工作台两处既有挂载点。
assert.match(block, /renderInto\(\['morning-report', 'panel-morning-report'\]/);

// i18n：新增键「最近任务」八语言列齐全（zh-CN 基列 + 7 个翻译列）。
const keyMatch = languages.match(/"最近任务": \[([^\]]*)\]/);
assert.ok(keyMatch, 'languages.js must define 最近任务');
const columns = keyMatch[1].split(',').map(s => s.trim()).filter(s => s.length > 0);
assert.equal(columns.length, 7, '最近任务 must have 7 translation columns');

// 既有依赖键仍存在（防止他人删键导致本功能回退为硬编码）。
for (const key of ['早报', '暂无任务', '待审批', '运行中', '项', '点击查看']) {
  assert.match(languages, new RegExp(`"${key.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}": \\[`), `key ${key} must remain`);
}

console.log('test-morning-report: all assertions passed');
