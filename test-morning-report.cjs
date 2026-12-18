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

// ── 早报交互闭环（推迟/纠错/关闭同类）防回潮 ──
const daemonRs = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const nightlyRs = fs.readFileSync(`${__dirname}/src-tauri/src/nightly.rs`, 'utf8');
const libRs = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
const ok = (cond, msg) => assert.ok(cond, msg);

ok(daemonRs.includes('CREATE TABLE IF NOT EXISTS morning_report_snooze'), '推迟态落库表');
ok(daemonRs.includes('CREATE TABLE IF NOT EXISTS morning_report_corrections'), '纠错反馈落库表');
ok(daemonRs.includes("'morning_report_snoozed'"), '推迟写审计');
ok(daemonRs.includes("'morning_report_corrected'"), '纠错写审计');
ok(daemonRs.includes('纠错内容为空或超长'), '纠错输入校验（空/超长拒绝）');
ok(nightlyRs.includes('CREATE TABLE IF NOT EXISTS nightly_kind_dismissals'), '关闭同类落库表');
ok(nightlyRs.includes('NOT EXISTS(SELECT 1 FROM nightly_kind_dismissals d'), 'list 建议过滤被关闭类别');
ok(nightlyRs.includes("'nightly_kind_dismissed'"), '关闭同类写审计');
ok(nightlyRs.includes("'nightly_kind_restored'"), '恢复写审计');
for (const cmd of ['cmd_dismiss_nightly_kind','cmd_list_dismissed_nightly_kinds','cmd_restore_nightly_kind','cmd_snooze_morning_report','cmd_is_morning_report_snoozed','cmd_submit_morning_correction','cmd_list_morning_corrections']) {
  const reg = libRs.includes(`nightly::${cmd}`) || libRs.includes(`daemon::${cmd}`);
  ok(reg, `lib.rs 注册 ${cmd}`);
}
ok(html.includes('morningReportExpanded'), '推迟折叠有展开标记');
ok(html.includes('cmd_is_morning_report_snoozed'), '早报先查推迟态');
ok(html.includes('cmd_snooze_morning_report'), '推迟按钮走真实命令');
ok(html.includes('cmd_submit_morning_correction'), '纠错走真实命令');
ok(html.includes('cmd_dismiss_nightly_kind') && html.includes('cmd_restore_nightly_kind'), '关闭同类与恢复走真实命令');
ok(html.includes('morning-nightly-block'), '早报含夜间发现区（真实建议数据）');
ok(html.includes('renderNightlyDismissedKinds') && html.includes('renderMorningCorrections'), '设置页可查关闭类别与纠错记录');
ok(!/Today|Pachat|Paseo/.test(html.slice(html.indexOf('morningReportExpanded'), html.indexOf('── Message history'))), '早报交互区无参考产品名');
