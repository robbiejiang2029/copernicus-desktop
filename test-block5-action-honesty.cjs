// block5「认识我」面板动作诚实审计：恢复/确认记忆/改删记忆/文件导入/粘贴导入/
// 待确认处理原都不禁用按钮，连点会重复提交（重复搬记忆、重复处理待确认、
// 开两个文件选择框）；粘贴为空还直发后端。现点击即禁用（render 重建 DOM
// 后恢复），粘贴为空先人话提示不发请求。
const assert = require('node:assert/strict');
const fs = require('node:fs');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

const src = fs.readFileSync(`${__dirname}/src/block5.js`, 'utf8').replace(/\r\n/g, '\n');
const seg = (from, to) => src.slice(src.indexOf(from), to ? src.indexOf(to, src.indexOf(from)) : undefined);

const batch = seg("'[data-batch]'", "'[data-batch-back]'");
ok(batch.includes('x.disabled=true') && batch.indexOf('x.disabled=true') < batch.indexOf("await invoke('cmd_list_cleaner_outcome_items'"),
  '批次明细点击即禁用再发请求');

const restore = seg("'[data-restore]'", "'[data-brief]'");
ok(restore.includes('x.disabled=true') && restore.indexOf('x.disabled=true') < restore.indexOf("await invoke('cmd_cleaner_restore'"),
  '恢复文件点击即禁用防连点重复恢复');

const fresh = seg("'[data-fresh]'", "'[data-fresh-all]'");
ok(fresh.includes('x.disabled=true'), '单条确认记忆点击即禁用');
const freshAll = seg("'[data-fresh-all]'", "'[data-edit]'");
ok(freshAll.includes('async x=>{x.disabled=true'), '整批确认记忆点击即禁用');

const editSave = seg("'[data-edit-save]'", "'[data-del]'");
ok(editSave.includes('x.disabled=true') && editSave.indexOf('x.disabled=true') < editSave.indexOf("await invoke('cmd_update_ontology_memory'"),
  '保存记忆修改点击即禁用防连点重复保存');

const delYes = seg("'[data-del-yes]'", 'const importBtn');
ok(delYes.includes('x.disabled=true') && delYes.indexOf('x.disabled=true') < delYes.indexOf("await invoke('cmd_delete_ontology_memory'"),
  '确认删除记忆点击即禁用防连点');

const importFile = seg('const importBtn', 'const pasteBtn');
ok(importFile.includes('importBtn.disabled=true') && importFile.indexOf('importBtn.disabled=true') < importFile.indexOf("await invoke('cmd_pick_memory_import_source')"),
  '文件导入点击即禁用防连点开两个选择框');

const pasteGo = seg('const pasteGo', 'const resolvePending');
ok(pasteGo.includes("if(!text.trim()){note=T('先粘贴几条记忆，一行一条。');render();return;}"),
  '粘贴为空人话提示不发后端请求');
ok(pasteGo.indexOf('pasteGo.disabled=true') >= 0 &&
   pasteGo.indexOf('pasteGo.disabled=true') < pasteGo.indexOf("await invoke('cmd_import_external_memory_preview'"),
  '粘贴导入点击即禁用防连点重复搬记忆');

const resolvePending = seg('const resolvePending', 'const py=');
ok(resolvePending.includes("document.querySelectorAll('#b5-pending-yes,#b5-pending-no').forEach(b=>b.disabled=true)") &&
   resolvePending.indexOf('b.disabled=true') < resolvePending.indexOf("await invoke('cmd_resolve_pending_memory'"),
  '待确认存好/不要两按钮一并禁用防连点重复处理');

console.log(`\n${pass}/${pass} passed`);
