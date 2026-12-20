const fs=require('fs');const assert=require('assert');
const html=fs.readFileSync('src/index.html','utf8');const rs=fs.readFileSync('src-tauri/src/disk_cleaner.rs','utf8');
assert(rs.includes('cmd_cleaner_status')&&rs.includes('cmd_cleaner_reclaim_expired'));
assert(rs.includes('不在隔离区内，拒绝删除')&&rs.includes('超过 30 天'));
assert(html.includes('cleaner-status')&&html.includes('隔离不释放空间'));
assert(html.includes('reclaimExpiredCleaner'));
console.log('disk cleaner plus checks passed');
