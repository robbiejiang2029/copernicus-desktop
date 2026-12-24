// 审批批准/拒绝诚实审计：block5/block6 原直接 await invoke 无 try/catch、
// 不禁用按钮——后端失败零反馈（未处理 rejection），用户不知道批没批成；
// 连点批准+拒绝还会竞态。现统一 resolveApproval：禁用同排按钮、
// 成功才报已批准/已拒绝、失败明说处理失败且重渲染保留卡片可重试。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

for (const file of ['block5.js', 'block6.js']) {
  const src = fs.readFileSync(`${__dirname}/src/${file}`, 'utf8').replace(/\r\n/g, '\n');
  const helper = src.slice(src.indexOf('const resolveApproval='), src.indexOf("'[data-ok]'"));
  ok(helper.includes("querySelectorAll('button')") && helper.includes('b.disabled=true'),
    `${file} 处理前禁用同排按钮防连点竞态`);
  ok(helper.indexOf("await invoke('cmd_resolve_approval'") >= 0 &&
     helper.indexOf("await invoke('cmd_resolve_approval'") < helper.indexOf("T('已批准，任务继续执行')"),
    `${file} 后端成功后才报已批准`);
  ok(helper.includes("catch(e)") && helper.includes("T('处理失败：')+HE(e)"),
    `${file} 失败明说处理失败不零反馈`);
  ok(helper.trimEnd().endsWith('render();};') || helper.includes('render();};'),
    `${file} 成败都重渲染（失败卡片保留可重试）`);
  ok(!/await invoke\('cmd_resolve_approval'[^)]*\);render\(\);/.test(src.replace(helper, '')),
    `${file} 无绕过 helper 的裸 invoke 批准/拒绝`);
  ok(src.includes('await resolveApproval(x,true,dbl)') && src.includes('await resolveApproval(x,false,true)'),
    `${file} 批准/拒绝都走统一 helper`);
}

const langs = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
for (const key of ['已批准，任务继续执行', '已拒绝', '处理失败：']) {
  const m = langs.match(new RegExp(`"${key}": \\[([^\\]]+)\\]`));
  ok(!!m && (m[1].match(/","/g) || m[1].match(/", "/g) || []).length >= 6,
    `文案「${key}」七语言齐全`);
}

console.log(`\n${pass} passed`);
