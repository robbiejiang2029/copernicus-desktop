const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');

assert.match(html, /id="execution-overlay" hidden/);
assert.match(html, /controlExecution\('pause'\)/);
assert.match(html, /controlExecution\('stop'\)/);
assert.match(html, /now - lastEscapeAt < 800/);
assert.match(html, /finally \{ clearInterval\(thinkTimer\); finishExecution\(\); \}/);
assert.match(html, /Array\.isArray\(activeExecution\.userMessage\)/); // pause removes echo from both containers
assert.match(html, /originalInput\?\.offsetParent === null/);
assert.match(html, /currentView === 'fullscreen' \? 'fs-chat-input' : 'chat-input'/);
assert.match(html, /listen\('chat-execution-progress'/);
assert.match(html, /progress\.uses_local_evidence/);
assert.match(backend, /tokio::select!/);
assert.match(backend, /"chat-execution-progress"/);
assert.match(backend, /cmd_stop_current_chat/);
assert.match(backend, /已停止当前任务/);
assert.match(backend, /DELETE FROM messages WHERE id=\?1 AND role='user'/);
assert.match(commands, /daemon::cmd_stop_current_chat/);
assert.doesNotMatch(html, /id="employee-list"/);
assert.doesNotMatch(html, /id="fs-employee-list"/);
assert.match(html, /帮我写邮件 · 排日程/);
assert.doesNotMatch(html, /启用语音输入（调用系统听写/);
assert.doesNotMatch(html, /source-status planned/);
assert.doesNotMatch(commands, /cmd_list_employees/);

console.log('Execution overlay regression passed');
