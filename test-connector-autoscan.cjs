const fs=require('fs');const assert=require('assert');
const html=fs.readFileSync('src/index.html','utf8');const rs=fs.readFileSync('src-tauri/src/autoscan.rs','utf8');const lib=fs.readFileSync('src-tauri/src/lib.rs','utf8');
assert(html.includes('connector-autoscan')&&html.includes('cmd_connector_autoscan'));
assert(html.includes('一次授权连接')&&html.includes('cmd_save_connector_config'));
assert(rs.includes('needs_authorization')&&rs.includes('未读取文件内容'));
assert(lib.includes('autoscan::cmd_connector_autoscan'));
console.log('connector autoscan checks passed');
