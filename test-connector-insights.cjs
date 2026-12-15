const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const parser = fs.readFileSync(`${__dirname}/src-tauri/src/document_parser.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');

assert.match(html, /id="connector-insights"/);
assert.match(html, /invoke\('cmd_connector_insights'\)/);
assert.match(html, /insight\.source_path/);
assert.match(html, /insight\.warning/);
assert.match(backend, /pub async fn cmd_connector_insights/);
assert.match(backend, /与“\{previous\}”开始时间相同，请核对冲突/);
assert.match(backend, /邮件正文可能包含待办或截止要求，请核对原文/);
assert.match(parser, /"ics" \| "eml"/);
assert.match(commands, /daemon::cmd_connector_insights/);
assert.match(html, /id="connector-editor"/);
assert.match(html, /cmd_save_connector_config/);
assert.match(html, /cmd_test_connector_config/);
assert.match(html, /cmd_mark_connector_synced/);
assert.match(html, /cmd_delete_connector_config/);
assert.match(backend, /CREATE TABLE IF NOT EXISTS connector_configs/);
assert.match(commands, /daemon::cmd_list_connector_configs/);

console.log('Connector insight UI regression passed');
