const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');

// User-configurable local connector center.
assert.match(html, /id="connector-editor"/);
assert.match(html, /id="connector-configs-fold"/);
assert.match(html, /cmd_save_connector_config/);
assert.match(html, /cmd_test_connector_config/);
assert.match(html, /cmd_mark_connector_synced/);
assert.match(html, /cmd_delete_connector_config/);

// First channel providers and their official authentication endpoints.
assert.match(backend, /provider IN \('feishu','wecom','slack'\)/);
assert.match(backend, /https:\/\/open\.feishu\.cn\/open-apis\/auth\/v3\/tenant_access_token\/internal/);
assert.match(backend, /https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/gettoken/);
assert.match(backend, /https:\/\/slack\.com\/api\/auth\.test/);

// Secrets stay in the OS credential store. Serialized channel output exposes
// only a boolean and the database stores a credential reference.
const channelOutput = backend.slice(
  backend.indexOf('pub struct ChannelConfig {'),
  backend.indexOf('pub struct ChannelConfigInput {')
);
assert.doesNotMatch(channelOutput, /pub secret\s*:/);
assert.match(channelOutput, /has_secret: bool/);
assert.match(backend, /credential_ref TEXT NOT NULL/);
assert.match(backend, /store_provider_key\(&credential_ref, &input\.secret\)/);
assert.match(backend, /load_provider_key\(&credential_ref\)/);
assert.doesNotMatch(backend, /INSERT INTO channel_configs[^\n]*secret/);

// Removing a channel deletes both metadata and the OS-stored credential.
assert.match(backend, /DELETE FROM channel_configs WHERE id=\?1/);
assert.match(backend, /store_provider_key\(&credential, ""\)/);

for (const command of [
  'cmd_list_channel_configs',
  'cmd_save_channel_config',
  'cmd_test_channel_config',
  'cmd_delete_channel_config'
]) {
  assert.match(commands, new RegExp(`daemon::${command}`));
}

console.log('Channel configuration contract passed');

// ⑨ Pachat 脱敏范式落地（2026-12-18，哲学⑬）：审计与 last_error 密不透风
const connection = fs.readFileSync(`${__dirname}/src-tauri/src/connection.rs`, 'utf8');
assert.match(connection, /pub fn redact_for_storage/);
assert.match(connection, /redact_key_value_pairs/);
assert.match(connection, /bearer\|basic/);
assert.match(connection, /已脱敏/);
assert.match(connection, /if secret\.len\(\) < 8/);
assert.match(backend, /'channel_saved'/);
assert.match(backend, /'channel_tested'/);
assert.match(backend, /redact_for_storage\(error, &\[&secret\]\)/);
assert.match(backend, /redact_for_storage\(\s*&format!\("id=\{\}; provider=\{\}; account_id=\{\}/);
// last_error 落库的是脱敏后的 redacted_error，不再是原始 err
assert.match(backend, /redacted_error,/);
assert.doesNotMatch(backend, /last_error=\?3[\s\S]{0,200}result\.as_ref\(\)\.err\(\)/);

console.log('Pachat redaction pattern: audit + last_error sanitized');

// ⑩ 通道「已连接但缺权限」独立态（2026-12-18，范式库挂账项落地）
// 后端：三通道真实权限探针 + 三态落库 + 状态机映射
assert.match(backend, /pub struct ChannelTestReport/);
assert.match(backend, /permission_note: Option<String>/);
assert.match(backend, /department\/simplelist/);
assert.match(backend, /conversations\.list/);
assert.match(backend, /\(Ok\(_\), Some\(_\)\) => "permission_limited"/);
assert.match(backend, /"permission_limited" => Some\(ConnectionState::PermissionLimited\)/);
assert.match(connection, /ConnectionState::PermissionLimited,\n\s*ConnectionState::TemporarilyFailed,\n\s*ConnectionState::Disconnected,\n\s*\],\n\s*\/\/ 仅认证通过/);
// 前端：受限态播报与状态行展示 + 8 语言文案
assert.match(html, /已连接，但第三方账号缺权限/);
assert.match(html, /permission_limited/);
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
for (const key of ['"已连接，但第三方账号缺权限"', '"已连接但缺权限"', '"已保存，凭证有效；第三方账号缺权限，部分能力受限"']) {
  assert.match(languages, new RegExp(key.replace(/[，；]/g, '.')));
}

console.log('Permission-limited state: probe + three-state persistence + i18n');
