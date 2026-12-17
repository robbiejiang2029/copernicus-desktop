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
