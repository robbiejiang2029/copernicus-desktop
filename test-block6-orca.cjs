const fs=require('fs'),assert=require('assert');
const js=fs.readFileSync('src/block6.js','utf8'),pref=fs.readFileSync('src/preferences.js','utf8'),
rs=fs.readFileSync('src-tauri/src/block6_orca.rs','utf8'),lib=fs.readFileSync('src-tauri/src/lib.rs','utf8'),
doc=fs.readFileSync('docs/每日思考反思复盘机制-2026-12-21.md','utf8');
for(const k of ['统一审批箱','额度油表','任务隔离区','批注验收','手机扫码配对','不冒充已连','cmd_resolve_approval'])assert(js.includes(k),k);
assert(pref.includes('block6.js')&&pref.includes('block6.css'));
for(const k of ['cmd_get_approval_inbox','cmd_ensure_task_workspace','cmd_annotate_task','cmd_get_quota_gauge','cmd_create_pairing_code','cmd_revoke_pairing_code','task_workspaces','task_annotations','pairing_codes'])assert(rs.includes(k),k);
assert(lib.includes('block6_orca')&&lib.includes('cmd_get_approval_inbox'));
assert(doc.includes('每日循环')&&doc.includes('反思复盘')&&doc.includes('真逛真执行'));
console.log('block6 ok');
