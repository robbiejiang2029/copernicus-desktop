// block6 动作诚实审计：批注原 await invoke 无 catch（失败零反馈，用户以为记上了）；
// 重新申请成功无反馈且可连点重复申请；吊销配对码走 g() 吞错误（失败也像吊销了，
// 配对码其实还有效）。现三处都禁用按钮、成功才报成功、失败明说没成。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

const src = fs.readFileSync(`${__dirname}/src/block6.js`, 'utf8').replace(/\r\n/g, '\n');

const reapply = src.slice(src.indexOf("'[data-reapply]'"), src.indexOf("'[data-ws]'"));
ok(reapply.includes('x.disabled=true'), '重新申请点击即禁用防连点重复申请');
ok(reapply.indexOf("await invoke('cmd_reapply_approval'") >= 0 &&
   reapply.indexOf("await invoke('cmd_reapply_approval'") < reapply.indexOf("T('已重新申请，等你拍板。')"),
  '重新申请后端成功后才报已重新申请');
ok(reapply.includes("catch(e){alert(T('处理失败：')+HE(e));}"), '重新申请失败明说处理失败');

const ann = src.slice(src.indexOf('const ann='), src.indexOf("'[data-acc]'"));
ok(ann.includes("try{await invoke('cmd_annotate_task'") && ann.includes("note(T('批注已记录。'))"),
  '批注后端成功后才报已记录');
ok(ann.includes("catch(e){note(T('批注没记上：')+HE(e));}"), '批注失败明说没记上不零反馈');

const revoke = src.slice(src.indexOf("$('#b6-revoke')"));
ok(revoke.includes('ev.target.disabled=true'), '吊销点击即禁用防连点');
ok(revoke.includes("await invoke('cmd_revoke_pairing_code')") && !revoke.includes("g('cmd_revoke_pairing_code')"),
  '吊销直调判错不再走 g() 吞错误');
ok(revoke.indexOf("await invoke('cmd_revoke_pairing_code')") < revoke.indexOf("T('配对码已吊销。')"),
  '吊销后端成功后才报已吊销');
ok(revoke.includes("alert(T('没吊销成功，配对码还有效。再试一次。'))"),
  '吊销失败明说配对码还有效');

const pair = src.slice(src.indexOf("$('#b6-pair')"), src.indexOf("$('#b6-revoke')"));
ok(pair.includes('ev.target.disabled=true'), '生成配对码点击即禁用防连点多码');

const langs = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
for (const key of ['已重新申请，等你拍板。', '批注没记上：', '配对码已吊销。', '没吊销成功，配对码还有效。再试一次。']) {
  const m = langs.match(new RegExp(`"${key}": \\[([^\\]]+)\\]`));
  ok(!!m && (m[1].match(/","/g) || m[1].match(/", "/g) || []).length >= 6,
    `文案「${key}」七语言齐全`);
}

console.log(`\n${pass} passed`);
