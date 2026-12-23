const fs=require('fs');const assert=require('assert');
const html=fs.readFileSync('src/index.html','utf8').replace(/\r\n/g,'\n');
const rs=fs.readFileSync('src-tauri/src/daemon.rs','utf8');
assert(html.includes('thinkTimer')&&html.includes('管家思考中'));
assert(html.includes('Promise.race')&&html.includes('15000'));
assert(rs.includes('guard_fabricated_execution_claim'));
assert(rs.includes('普通对话没有真正执行'));
assert(rs.includes('没有任何文件或系统执行工具'));
console.log('realmachine p1 ok');
