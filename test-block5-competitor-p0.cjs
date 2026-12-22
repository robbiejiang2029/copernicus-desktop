
const fs=require('fs'),assert=require('assert');
const js=fs.readFileSync('src/block5.js','utf8'),html=fs.readFileSync('src/preferences.js','utf8'),
brain=fs.readFileSync('src-tauri/src/block5_memory.rs','utf8'),lib=fs.readFileSync('src-tauri/src/lib.rs','utf8'),
doc=fs.readFileSync('docs/EasyFinder磁盘呈现对比与吸收-2026-12-21.md','utf8');
for(const k of ['一页选择题认识你','垃圾清理概况','清理成果页','可编辑记忆','简报','先认识我','决策快捷回复','data-open','隔离不冒充释放空间'])assert(js.includes(k),k);
assert(html.includes('block5.js')&&html.includes('block5.css'));
assert(brain.includes('cmd_update_ontology_memory')&&brain.includes('cmd_delete_ontology_memory'));
assert(lib.includes('cmd_delete_ontology_memory'));
assert(doc.includes('我们更强')&&doc.includes('面包屑'));
console.log('block5 ok');
