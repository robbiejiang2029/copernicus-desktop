// 授权/文件动作连点审计：ontology-port 授权按钮原不禁用，连点会重复建
// 访问授权；收回可连点；本体导出/导入、手机分享包导入/导出连点会开
// 两个文件选择框。现点击即禁用，文件按钮 finally 恢复（取消选文件
// 早返回也不能把按钮永久禁用）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };
const read = f => fs.readFileSync(`${__dirname}/${f}`, 'utf8').replace(/\r\n/g, '\n');

const op = read('src/ontology-port.js');
const revoke = op.slice(op.indexOf("'[data-revoke]'"), op.indexOf("'[data-tier]'"));
ok(revoke.includes('b.disabled=true') &&
   revoke.indexOf('b.disabled=true') < revoke.indexOf("call('cmd_revoke_access_grant'"),
  '收回授权点击即禁用防连点');
ok(revoke.indexOf("call('cmd_revoke_access_grant'") < revoke.indexOf("T('已收回，马上生效"),
  '收回后端成功后才报已收回');

const grant = op.slice(op.indexOf('if(go)go.onclick'), op.indexOf("$('#op-templates')"));
ok(grant.includes('go.disabled=true') &&
   grant.indexOf('go.disabled=true') < grant.indexOf("call('cmd_create_access_grant'"),
  '授权点击即禁用防连点重复建授权');
ok(grant.indexOf("call('cmd_create_access_grant'") < grant.indexOf("T('已授权。随时能在这一页收回。')"),
  '授权后端成功后才报已授权');

for (const [id, cmd] of [['#op-export', 'cmd_pick_ontology_export_destination'],
                         ['#op-import', 'cmd_pick_ontology_import_source']]) {
  const seg = op.slice(op.indexOf(`p.querySelector('${id}')`));
  ok(seg.includes('ev.target.disabled=true') &&
     seg.indexOf('ev.target.disabled=true') < seg.indexOf(cmd),
    `${id} 点击即禁用防连点开两个选择框`);
  ok(seg.includes('finally{ev.target.disabled=false;}'),
    `${id} finally 恢复按钮，取消选文件不永久禁用`);
}

const ms = read('src/mobile-sync.js');
for (const [id, cmd] of [['#ms-import', 'cmd_pick_mobile_bundle_source'],
                         ['#ms-export', 'cmd_pick_mobile_bundle_destination']]) {
  const seg = ms.slice(ms.indexOf(`p.querySelector('${id}')`));
  ok(seg.includes('ev.target.disabled=true') &&
     seg.indexOf('ev.target.disabled=true') < seg.indexOf(cmd),
    `${id} 点击即禁用防连点开两个选择框`);
  ok(seg.includes('finally{ev.target.disabled=false;}'),
    `${id} finally 恢复按钮，取消选文件不永久禁用`);
}

console.log(`\n${pass} passed`);
