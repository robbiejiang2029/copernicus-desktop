const fs=require('fs'),assert=require('assert');
const js=fs.readFileSync('src/ontology-port.js','utf8');
const css=fs.readFileSync('src/ontology-port.css','utf8');
const rs=fs.readFileSync('src-tauri/src/ontology_port.rs','utf8');
const lib=fs.readFileSync('src-tauri/src/lib.rs','utf8');
const pref=fs.readFileSync('src/preferences.js','utf8');
const idx=fs.readFileSync('src/index.html','utf8');
const brain=fs.readFileSync('src-tauri/src/brain.rs','utf8');

// 前端：点选文件、不手输路径、页面内二次确认、无原生 prompt/confirm
for(const k of ['cmd_pick_ontology_export_destination','cmd_pick_ontology_import_source',
  'cmd_export_ontology','cmd_import_ontology','cmd_list_profession_templates',
  'cmd_apply_profession_template','不含密钥','导入前会先帮你留一份现在的备份','op-confirm',
  'cmd_preview_ontology_import','cmd_import_ontology_with_undo','cmd_undo_last_ontology_import',
  '谁能动你的东西','只这一次','这个任务里可以','长期可以','cmd_create_access_grant','cmd_revoke_access_grant'])
  assert(js.includes(k),k);
assert(!/\bprompt\(|\bconfirm\(/.test(js),'no native prompt/confirm in ontology-port.js');
assert(css.includes('#op-panel')&&css.includes('.op-grid'));
assert(pref.includes('ontology-port.js')&&pref.includes('ontology-port.css'));
// 旧入口不再手输路径
assert(!idx.includes("prompt(uiText('导出到哪个文件？')"));
assert(!idx.includes("prompt(uiText('输入 Copernicus 本体 JSON 路径：')"));
assert(idx.includes("invoke('cmd_pick_ontology_export_destination')"));
assert(idx.includes("invoke('cmd_pick_ontology_import_source')"));

// 后端注册与模板
for(const k of ['pub mod ontology_port','cmd_pick_ontology_export_destination',
  'cmd_pick_ontology_import_source','cmd_list_profession_templates','cmd_apply_profession_template'])
  assert(lib.includes(k),k);
for(const id of ['lawyer','doctor','product_manager','engineer','designer','founder'])
  assert(rs.includes(`id: "${id}"`),id);
assert(rs.includes('INSERT OR IGNORE INTO ontology_nodes'));
assert(rs.includes('INSERT OR IGNORE INTO ontology_edges'));
assert(rs.includes('profession_template_applied'));
assert(rs.includes('apply_template_is_idempotent_and_never_overwrites'));
// 导出格式事实：v3 只含节点/关系/正文 + manifest，导入兼容 v1/v2/v3
assert(brain.includes('"format": "copernicus-ontology"'));
assert(brain.includes('"version": 3'));
assert(brain.includes('"manifest"'));
assert(brain.includes('Some(1 | 2 | 3)'));
console.log('ontology-port ok');
