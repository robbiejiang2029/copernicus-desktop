// 秘书草稿审计：已发送草稿原在主界面显示「待审阅」且还能点标记已审阅，
// 后端 review 也不拦 sent，改回 ready 后可绕过防重发重复发送；
// 未知 kind 冒充日程建议、未知 state 冒充待审阅。现全白名单人话，
// sent 为终态前后端双拦。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8').replace(/\r\n/g, '\n');
const start = html.indexOf('function secretaryKindLabel');
const end = html.indexOf('async function loadSecretaryDrafts');
ok(start >= 0 && end > start, '主界面秘书草稿文案 helper 存在');
const ctx = { uiText: s => s };
vm.runInNewContext(html.slice(start, end), ctx);
ok(ctx.secretaryKindLabel('email') === '邮件草稿', '邮件草稿人话');
ok(ctx.secretaryKindLabel('schedule') === '日程建议', '日程建议人话');
ok(ctx.secretaryKindLabel('whatever') === '秘书草稿' &&
   ctx.secretaryKindLabel(undefined) === '秘书草稿', '未知类型不冒充日程建议');
ok(ctx.secretaryStateLabel('sent') === '已发送', '已发送如实显示不冒充待审阅');
ok(ctx.secretaryStateLabel('ready').includes('已审阅'), '已审阅人话');
ok(ctx.secretaryStateLabel('discarded') === '已弃用', '已弃用人话');
ok(ctx.secretaryStateLabel(undefined) === '待审阅' &&
   ctx.secretaryStateLabel('') === '待审阅', '无审阅记录才算待审阅');
ok(ctx.secretaryStateLabel('weird_state') === '状态未知', '未知状态不回显原码不冒充待审阅');
ok(html.includes("states.get(draft.id) === 'sent'") &&
   html.includes('box.append(title, state, body, copy)'),
  '已发送草稿不给审阅/弃用按钮');

const b8 = fs.readFileSync(`${__dirname}/src/block8.js`, 'utf8').replace(/\r\n/g, '\n');
ok(b8.includes("d.kind==='schedule'?T('日程建议'):T('秘书草稿')"),
  '发送面板未知类型不冒充日程建议');
ok(b8.includes("state[d.id]==null||state[d.id]===''?T('待审阅'):T('状态未知')"),
  '发送面板未知状态说状态未知');

const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
ok(daemon.includes('已发送是终态') &&
   daemon.includes('这份草稿已经发送过，不能再改状态，避免重复发送'),
  '后端 sent 终态拒绝改状态');
ok(daemon.includes('review_secretary_draft(&db, "b", "ready").is_err()'),
  '后端 sent 终态有回归用例');

const langs = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
for (const key of ['秘书草稿', '已发送', '状态未知']) {
  ok(langs.includes(`"${key}":`), `${key} 键在字典`);
}
console.log(`\n${pass}/${pass} passed`);
