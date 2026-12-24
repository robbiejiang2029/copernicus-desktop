// 第四轮欠账：审批拒绝路径未实测。静态回归：批准/拒绝都必须清 paused，
// 拒绝落 failed 终态且副作用不执行（不 spawn），结果哨兵文案七语言齐全。
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

const daemon = read('src-tauri/src/daemon.rs');
const resolveFn = daemon.slice(daemon.indexOf('pub async fn cmd_resolve_approval'));
const body = resolveFn.slice(0, resolveFn.indexOf('\n/// Employee submits'));

ok('批准清 paused 并置 running', body.includes("status='running',paused=0"));
ok('拒绝清 paused 并置 failed', body.includes("status='failed',paused=0,result='用户拒绝审批'"));
ok('拒绝分支不 spawn 执行', !/else \{[^}]*spawn_task_execution/s.test(body));
ok('已处理/过期不重复决议', body.includes('already_resolved') && body.includes('sweep_expired_approvals'));
ok('拒绝写审计', body.includes('"approval_rejected"'));

const html = read('src/index.html');
ok('结果哨兵走 uiText 翻译', html.includes('RESULT_SENTINELS') && html.includes('uiText(detail.result)'));
ok('拒绝入口调用 cmd_resolve_approval approved:false 或变量', /cmd_resolve_approval', \{ id, approved, confirmed \}/.test(html));

const langs = read('src/languages.js');
for (const key of ['用户拒绝审批', '你没答应，这件事没做。可以重新申请。']) {
  const m = langs.match(new RegExp('"' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\]'));
  ok(`字典键「${key}」七语言齐全`, !!m && (m[1].match(/","/g) || []).length === 6);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
