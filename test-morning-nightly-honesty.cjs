// 晨报夜间建议诚实审计：处理完最后一条后 renderMorningNightly 原在
// 空列表时直接 return，旧卡片残留、已处理的建议还能再点；读取失败
// 被吞成空列表，旧卡片冒充还没处理；同卡只禁用被点的按钮，
// 应用/忽略/关闭同类可竞态连点；推迟/纠错按钮可连点重复提交。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8').replace(/\r\n/g, '\n');

const seg = html.slice(html.indexOf('async function renderMorningNightly()'),
  html.indexOf('async function snoozeMorningReport'));
ok(seg.includes("if (!items.length) { host.innerHTML = ''; return; }"),
  '建议处理完清空旧卡片，不残留可再点');
ok(!seg.includes('catch (_) { items = []; }'),
  '读取失败不再吞成空列表');
ok(seg.includes("uiText('读取失败：') + humanError(error)"),
  '读取失败如实展示，不冒充没有建议');
ok(seg.includes("const cardBtns = [...card.querySelectorAll('[data-act]')];") &&
   seg.includes('cardBtns.forEach(b => { b.disabled = true; });'),
  '同卡三动作点击即全禁用防竞态连点');
ok((seg.match(/cardBtns\.forEach\(b => \{ b\.disabled = false; \}\);/g) || []).length === 2,
  '取消确认与处理失败都恢复同卡按钮可重试');
ok(seg.indexOf('cardBtns.forEach(b => { b.disabled = true; });') <
   seg.indexOf("invoke('cmd_resolve_nightly_suggestion'"),
  '禁用发生在后端调用之前');

const snooze = html.slice(html.indexOf('async function snoozeMorningReport'),
  html.indexOf('async function correctMorningReport'));
ok(html.includes('onclick="snoozeMorningReport(this)"') &&
   snooze.indexOf('btn.disabled = true') < snooze.indexOf("invoke('cmd_snooze_morning_report'"),
  '推迟按钮点击即禁用防连点');
ok(snooze.includes('btn.disabled = false'),
  '推迟失败恢复按钮可重试');

const correct = html.slice(html.indexOf('async function correctMorningReport'),
  html.indexOf('// ── Message history'));
ok(html.includes("correctMorningReport(this,'") &&
   correct.indexOf('btn.disabled = true') < correct.indexOf('askInPage'),
  '纠错按钮点击即禁用防连点开两个输入框重复提交');
ok(correct.includes('finally { if (btn) btn.disabled = false; }'),
  '纠错取消/失败/成功都恢复按钮');

console.log(`\n${pass} passed`);
