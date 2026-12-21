const fs=require('fs'),assert=require('assert');
const js=fs.readFileSync('src/block7.js','utf8'),css=fs.readFileSync('src/block7.css','utf8'),pref=fs.readFileSync('src/preferences.js','utf8');
for(const k of ['夜间沉淀','第二天成长简报','预算计量','cmd_run_nightly_now','后端已接通','不编造','不估算冒充','cmd_get_tasks','cmd_get_quota_gauge','cmd_get_approval_inbox','copernicus-night-settle'])assert(js.includes(k),k);
assert(css.includes('#b7-panel')&&css.includes('.b7-grid'));
assert(pref.includes('block7.js')&&pref.includes('block7.css'));
console.log('block7 ok');
