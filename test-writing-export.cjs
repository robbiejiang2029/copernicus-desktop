const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');

assert.match(html, /role === 'assistant' && content\) addWritingDraftAction/);
assert.match(html, /invoke\('cmd_export_writing_draft'/);
assert.match(html, /addWritingDraftAction\(thinkingDiv, reply\)/);
assert.match(html, /await invoke\('cmd_export_writing_draft'/);
assert.match(html, /addWritingDraftAction\(thinkingDiv, reply\)/);
// 2026-12-17 产品决策：顶栏 4 场景下拉（生活/日常工作/代码开发/视频制作）移除，
// 空间归属（life/work）保留在数据层；入口不得回潮。
assert.doesNotMatch(html, /<select id="work-mode"/);
assert.doesNotMatch(html, /onchange="changeDraftSpace\(this\.value\); setWorkMode\(this\.value\)"/);
assert.match(html, /let workMode = 'work';/);
assert.match(
  fs.readFileSync(`${__dirname}/src-tauri/tauri.conf.json`, 'utf8'),
  /index\.html\?v=\d+\.\d+\.\d+/,
);
assert.match(backend, /\.create_new\(true\)/);
assert.match(backend, /文件已存在，请换一个名称保存。原文件未改动。/);
assert.match(commands, /daemon::cmd_export_writing_draft/);
assert.match(commands, /daemon::cmd_inspect_code_project/);
assert.match(html, /id="inspect-code-project"/);
assert.match(html, /invoke\('cmd_inspect_code_project'/);
assert.match(html, /id="code-project-report" hidden/);
assert.match(html, /code-project-report'\)\.hidden = false/);

console.log('Writing export UI regression passed');
