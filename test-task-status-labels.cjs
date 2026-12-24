// 任务状态文案审计：core-chat 缺 cancelled、core-ontology 只认 3 个状态、
// index.html 未知状态回显英文原码——傻瓜用户会看到 "cancelled"/"done"
// 这种英文。现三处全状态人话、未知如实说「状态未知」，不回显原码。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');

const chat = require('./src/core-chat.js');
const ont = require('./src/core-ontology.js')._pure;
const ALL = ['pending', 'running', 'wait_approval', 'done', 'completed',
  'failed', 'cancelled', 'stopped', 'paused'];
for (const s of ALL) {
  const a = chat.taskStatusLabel(s);
  ok(a && a !== s && !/^[a-z_]+$/.test(a), `core-chat ${s} 人话文案: ${a}`);
  const b = ont.taskStatusText(s);
  ok(b && b !== s && !/^[a-z_]+$/.test(b), `core-ontology ${s} 人话文案: ${b}`);
}
ok(chat.taskStatusLabel('cancelled') === '已停止', 'core-chat cancelled=已停止');
ok(ont.taskStatusText('done') === '做完了', 'core-ontology done=做完了');
ok(chat.taskStatusLabel('weird_new_status') === '状态未知', 'core-chat 未知状态不回显原码');
ok(ont.taskStatusText('weird_new_status') === '状态未知', 'core-ontology 未知状态不回显原码');
ok(chat.taskStatusLabel('') === '状态未知' && ont.taskStatusText(null) === '状态未知',
  '空状态也说状态未知，不空白不原码');

const index = read('src/index.html');
ok(index.includes("paused:uiText('已暂停')}[s] || uiText('状态未知')"),
  'index.html taskLabel 未知状态走状态未知，不回显原码');
ok(!index.includes("cancelled:uiText('已停止')}[s] || s;"),
  'index.html 旧回显原码写法已清');

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
