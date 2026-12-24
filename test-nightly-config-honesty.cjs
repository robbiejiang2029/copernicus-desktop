// 夜里整理配置诚实审计：cmd_set_nightly_config 成功也回空，原代码用
// g()（失败回 null）分不清成败——后端保存失败也报「已保存到后端」，
// 开关也先存本机再假装生效。现直调判错，成功才存本机/报已保存，
// 失败明说没保存成功且界面回滚原值。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

const src = fs.readFileSync(`${__dirname}/src/block7.js`, 'utf8').replace(/\r\n/g, '\n');
ok(src.includes('async function call(c,a){try{await invoke(c,a);return true}catch(e){return false}}'),
  '保存类命令直调判错（成功回空也不误判）');
ok(!src.includes("await g('cmd_set_nightly_config'"),
  '不再用分不清成败的 g() 保存配置');
const toggle = src.slice(src.indexOf("$('#b7-toggle').onclick"), src.indexOf("const run=document.createElement"));
ok(toggle.indexOf('await call(') >= 0 &&
   toggle.indexOf('await call(') < toggle.indexOf('save(c)'),
  '开关先等后端成功才存本机');
ok(toggle.includes("T('没保存成功，设置还是原来的。再试一次。')") &&
   toggle.includes('ev.target.disabled=false'),
  '开关保存失败明说且按钮恢复可重试');
const hour = src.slice(src.indexOf("$('#b7-hour').onchange"));
ok(hour.indexOf('await call(') >= 0 &&
   hour.indexOf('await call(') < hour.indexOf('save(c)'),
  '改时间先等后端成功才存本机');
ok(hour.includes('e.target.value=String(hour)'),
  '改时间失败下拉回滚原值不假装生效');
ok(hour.indexOf("T('已保存到后端") > hour.indexOf('if(okSave)'),
  '只有后端成功才报已保存到后端');

const langs = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const m = langs.match(/"没保存成功，设置还是原来的。再试一次。": \[([^\]]+)\]/);
ok(!!m && (m[1].match(/", "/g) || []).length === 6,
  '新文案七语言齐全');

console.log(`\n${pass} passed`);
