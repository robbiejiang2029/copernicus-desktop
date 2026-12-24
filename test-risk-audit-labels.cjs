// 风险/审计/任务状态文案审计：block5/block6/block9 原样显示
// t.status（done/running）、a.risk（L1/L3）、e.event（approval_*）英文原码，
// index.html riskLabel/auditEventLabel 未知时也回显原码。
// 现统一走字典白名单，未知如实说风险未知/操作记录/状态未知。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const T = s => s;
const uiText = s => s;

// block5/block6 的 taskStatusLabel + block6 riskLabel 真跑
for (const f of ['src/block5.js', 'src/block6.js']) {
  const src = read(f);
  const m = src.match(/const taskStatusLabel=[\s\S]*?;\n/);
  ok(!!m, f + ' 有 taskStatusLabel');
  const taskStatusLabel = eval('(() => { ' + m[0] + 'return taskStatusLabel; })()');
  ok(taskStatusLabel('done') === '已完成' && taskStatusLabel('running') === '正在处理',
    f + ' 已知任务状态人话');
  ok(taskStatusLabel('weird_status') === '状态未知' && taskStatusLabel('') === '状态未知' &&
     taskStatusLabel(null) === '状态未知', f + ' 未知/空任务状态不回显原码');
  ok(!src.includes('esc(t.status'), f + ' 不再原样显示 t.status');
}
const b6 = read('src/block6.js');
const risk6 = eval('(() => { ' + b6.match(/const riskLabel=[\s\S]*?;\n/)[0] + 'return riskLabel; })()');
ok(risk6('L0') === '只查看' && risk6('L3') === '重要操作·二次确认', 'block6 已知风险人话');
ok(risk6('L9') === '风险未知' && risk6('') === '风险未知' && risk6(null) === '风险未知',
  'block6 未知/空风险不回显原码');
ok(!b6.includes('esc(a.risk)'), 'block6 不再原样显示 a.risk');

// block9 riskLabel + auditEventLabel 真跑
const b9 = read('src/block9-sandbox.js');
const helpers = b9.match(/function riskLabel\(r\) \{[\s\S]*?\n\}\nfunction auditEventLabel\(event\) \{[\s\S]*?\n\}\n/);
ok(!!helpers, 'block9 有 riskLabel/auditEventLabel');
const { riskLabel, auditEventLabel } = eval(
  '(() => { ' + helpers[0] + 'return { riskLabel, auditEventLabel }; })()');
ok(riskLabel('L1') === '低风险' && riskLabel('L2') === '需要你确认', 'block9 已知风险人话');
ok(riskLabel('safe') === '风险未知' && riskLabel(undefined) === '风险未知',
  'block9 未知风险不回显原码');
ok(auditEventLabel('approval_approved') === '审批通过' &&
   auditEventLabel('task_finished') === '任务结束', 'block9 已知审计事件人话');
ok(auditEventLabel('some_new_event') === '操作记录' && auditEventLabel('') === '操作记录',
  'block9 未知审计事件不回显原码');
ok(!b9.includes('esc(a.risk') && !b9.includes('esc(e.risk') && !b9.includes('esc(e.event)'),
  'block9 不再原样显示 risk/event');

// index.html 同口径
const index = read('src/index.html');
const idxHelpers = index.match(/function auditEventLabel\(event\) \{[\s\S]*?\n\}\nfunction riskLabel\(risk\) \{[\s\S]*?\n\}/);
ok(!!idxHelpers, 'index.html 有 auditEventLabel/riskLabel');
const idx = eval('(() => { ' + idxHelpers[0] + 'return { auditEventLabel, riskLabel }; })()');
ok(idx.riskLabel('L3') === '重要操作·二次确认' && idx.riskLabel('L9') === '风险未知' &&
   idx.riskLabel(null) === '风险未知', 'index 风险未知不回显原码');
ok(idx.auditEventLabel('approval_rejected') === '审批拒绝' &&
   idx.auditEventLabel('new_event_xyz') === '操作记录', 'index 审计未知不回显原码');
ok(!index.includes('}[risk] || risk') && !index.includes('}[event] || event'),
  'index 不再回显 risk/event 原码');

// 字典两新键七语言齐
const lang = read('src/languages.js');
for (const k of ['风险未知', '操作记录']) {
  const m = lang.match(new RegExp('"' + k + '": \\[([^\\]]*)\\]'));
  ok(!!m && (m[1].match(/"/g) || []).length === 14, `字典键 ${k} 七语言齐`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
