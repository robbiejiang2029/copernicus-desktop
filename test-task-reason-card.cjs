const assert = require('node:assert/strict');
const fs = require('node:fs');

// P1-A 实机验收遗留收口：防编造看门狗把虚报派活落 failed 时，
// 任务卡要如实展示未核实原因（此前卡片只有标题/状态，原因埋在详情里）。
// 数据通道 = TaskItem.result（真实 DB 列），原因句取自后端
// 「未真正完成：…。」首句，前缀走八语言键；不编造、不画假按钮（哲学⑪）。

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const employeesRs = fs.readFileSync(`${__dirname}/src-tauri/src/employees.rs`, 'utf8');
const daemonRs = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const ok = (cond, msg) => assert.ok(cond, msg);

// ── Rust 数据通道：TaskItem 带 result，三处读取都带出该列 ──
ok(/pub struct TaskItem \{[\s\S]*?pub result: Option<String>/m.test(employeesRs),
  'TaskItem struct must carry result field');

ok(/SELECT id,title,employee,status,created_at,goal,paused,artifact_path,artifact_kind,updated_at,result FROM tasks WHERE space=\?1/m.test(daemonRs),
  'tasks_in_space SELECT must include result column');
ok(/SELECT id,title,employee,status,created_at,goal,paused,artifact_path,artifact_kind,updated_at,result FROM tasks ORDER BY created_at DESC LIMIT 5/m.test(daemonRs),
  'morning report recent SELECT must include result column');
ok(/artifact_kind,COALESCE\(updated_at,created_at\),result/m.test(daemonRs),
  'day carryover SELECT must include result column');

const resultAssignments = daemonRs.match(/result: r\.get\(10\)\?/g) || [];
ok(resultAssignments.length >= 3, `three TaskItem constructors must map result (found ${resultAssignments.length})`);

// ── Rust 单测：真实回传 + NULL 不编造 ──
ok(daemonRs.includes('mod task_item_result_tests'), 'task_item_result_tests module exists');
ok(daemonRs.includes('failed_task_result_round_trips_for_reason_card'), 'result round-trip test exists');
ok(daemonRs.includes('null_result_stays_none_not_fabricated'), 'NULL-result honesty test exists');

// ── 前端：失败任务卡渲染原因行（数据驱动，不是所有卡都画） ──
const loadStart = html.indexOf('async function loadTasks()');
ok(loadStart > 0, 'loadTasks must exist');
const loadEnd = html.indexOf('\nfunction taskTagClass', loadStart);
ok(loadEnd > loadStart, 'loadTasks block must be bounded');
const loadBlock = html.slice(loadStart, loadEnd);

ok(loadBlock.includes("t.status === 'failed' && typeof t.result === 'string' && t.result.includes('未真正完成：')"),
  'reason line renders only for failed tasks whose real result carries the watchdog prefix');
ok(loadBlock.includes('taskUnverifiedReason(t.result)'), 'reason line goes through the extractor');
ok(/taskUnverifiedReason\(t\.result\)\)\}<\/div>/.test(loadBlock), 'reason text must be esc()-wrapped');

// ── 提取器：取「未真正完成：」后首句；取不到时如实退回状态词，不编造 ──
const fnStart = html.indexOf('function taskUnverifiedReason(');
ok(fnStart > 0, 'taskUnverifiedReason must exist');
const fnBlock = html.slice(fnStart, html.indexOf('\n}', fnStart) + 2);
ok(fnBlock.includes("result.indexOf('未真正完成：')"), 'extractor locates the watchdog prefix');
ok(fnBlock.includes("uiText('未真正完成：{reason}')"), 'prefix goes through the i18n key');
ok(fnBlock.includes("uiText('未完成')"), 'missing-reason fallback is the honest status label');
ok(!/打开文件|shell|spawn|cmd_open_external_link/.test(fnBlock),
  'extractor adds no fake action buttons (philosophy 11)');

// ── i18n：新键八语言列齐全（zh-CN 基列 + 7 个翻译列） ──
const keyIdx = languages.indexOf('"未真正完成：{reason}": [');
ok(keyIdx > 0, 'languages.js must define 未真正完成：{reason}');
const keyEnd = languages.indexOf(']', keyIdx);
const columns = languages.slice(languages.indexOf('[', keyIdx) + 1, keyEnd)
  .split(',').map(s => s.trim()).filter(s => s.length > 0);
assert.equal(columns.length, 7, '未真正完成：{reason} must have 7 translation columns');
ok(columns[0].includes('{reason}'), 'traditional column keeps the {reason} placeholder');
ok(columns[1].includes('{reason}'), 'English column keeps the {reason} placeholder');

// ── 既有依赖键仍在（防回潮） ──
for (const key of ['未完成', '目标', '点击查看']) {
  ok(languages.includes(`"${key}": [`), `key ${key} must remain`);
}

console.log('test-task-reason-card: all assertions passed');
