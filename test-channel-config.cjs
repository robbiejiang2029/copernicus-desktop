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
assert.match(backend, /provider IN \('feishu','wecom','slack','notion','todoist','linear'\)/);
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
// B11 回归（2026-12-18）：断开清除必须按保存时的 credential_ref 键（provider:channel:{id}），
// 清 provider 名键=假清除，真实密钥残留钥匙串与断开声明不符。
assert.match(backend, /DELETE FROM channel_configs WHERE id=\?1/);
assert.match(backend, /store_provider_key\(&scope\.credential_ref, ""\)/);
assert.doesNotMatch(backend, /store_provider_key\(&scope\.provider, ""\)/);

for (const command of [
  'cmd_list_channel_configs',
  'cmd_save_channel_config',
  'cmd_test_channel_config',
  'cmd_delete_channel_config'
]) {
  assert.match(commands, new RegExp(`daemon::${command}`));
}

console.log('Channel configuration contract passed');

// ⑨ 脱敏范式落地（2026-12-18，哲学⑬）：审计与 last_error 密不透风
const connection = fs.readFileSync(`${__dirname}/src-tauri/src/connection.rs`, 'utf8');
assert.match(connection, /pub fn redact_for_storage/);
assert.match(connection, /redact_key_value_pairs/);
assert.match(connection, /bearer\|basic/);
assert.match(connection, /已脱敏/);
assert.match(connection, /if secret\.len\(\) < 8/);
assert.match(backend, /'channel_saved'/);
assert.match(backend, /'channel_tested'/);
assert.match(backend, /redact_for_storage\(&error\.message, &\[&secret\]\)/);
assert.match(backend, /redact_for_storage\(\s*&format!\("id=\{\}; provider=\{\}; account_id=\{\}/);
// last_error 落库的是脱敏后的 redacted_error，不再是原始 err
assert.match(backend, /redacted_error,/);
assert.doesNotMatch(backend, /last_error=\?3[\s\S]{0,200}result\.as_ref\(\)\.err\(\)/);

console.log('成熟客户端 redaction pattern: audit + last_error sanitized');

// ⑩ 通道「已连接但缺权限」独立态（2026-12-18，范式库挂账项落地）
// 后端：三通道真实权限探针 + 三态落库 + 状态机映射
assert.match(backend, /pub struct ChannelTestReport/);
assert.match(backend, /permission_note: Option<String>/);
assert.match(backend, /department\/simplelist/);
assert.match(backend, /conversations\.list/);
// 旧三态落库断言已由下方「凭证拒绝独立态」节的四态匹配取代。
assert.match(backend, /"permission_limited" => Some\(ConnectionState::PermissionLimited\)/);
assert.match(connection, /ConnectionState::PermissionLimited,\r?\n\s*ConnectionState::TemporarilyFailed,\r?\n\s*ConnectionState::Disconnected,\r?\n\s*\],\r?\n\s*\/\/ 仅认证通过/);
// 前端：受限态播报与状态行展示 + 8 语言文案
assert.match(html, /已连接，但第三方账号缺权限/);
assert.match(html, /permission_limited/);
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
for (const key of ['"已连接，但第三方账号缺权限"', '"已连接但缺权限"', '"已保存，凭证有效；第三方账号缺权限，部分能力受限"']) {
  assert.match(languages, new RegExp(key.replace(/[，；]/g, '.')));
}

console.log('Permission-limited state: probe + three-state persistence + i18n');

// ⑪ 通道真实数据同步（2026-12-18）：Slack 第一段 + 飞书第二段 + 企微通讯录第三段
assert.match(backend, /async fn sync_slack_messages/);
assert.match(backend, /async fn sync_feishu_messages/);
assert.match(backend, /async fn sync_wecom_contacts/);
assert.match(backend, /fn persist_channel_source_items/); // 三通道共用落库
assert.match(backend, /conversations\.history/);
assert.match(backend, /SLACK_SYNC_CHANNEL_LIMIT/);
assert.match(backend, /FEISHU_SYNC_CHANNEL_LIMIT/);
assert.match(backend, /WECOM_SYNC_DEPARTMENT_LIMIT/);
assert.match(backend, /im\/v1\/messages/);
assert.match(backend, /tenant_access_token/);
assert.match(backend, /department\/simplelist/);
assert.match(backend, /user\/simplelist/);
// 三通道真实面：Slack/飞书=消息，企微=通讯录（群消息存档是企业付费接口，如实不做）
assert.match(backend, /"slack" \| "feishu" \| "wecom" \| "notion" \| "todoist" \| "linear"/);
assert.match(html, /同步通讯录/);
assert.match(backend, /'channel_synced'/);
assert.match(commands, /daemon::cmd_sync_channel_data/);
assert.match(html, /cmd_sync_channel_data/);
assert.match(html, /同步消息/);
const langSync = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
assert.match(langSync, /"同步消息": \[/);
assert.match(langSync, /"已同步": \[/);
assert.match(langSync, /"条消息": \[/);

console.log('Slack real data sync: command + honest provider gate + i18n');

// ⑪ 通道凭证拒绝独立态（2026-12-18，成熟范式 reauthorization_required 落地，哲学⑬）
// 后端：分类纯函数 + 四态落库（auth_failed/error/permission_limited/ready）+ 审计标记
assert.match(connection, /pub enum ChannelFailureKind/);
assert.match(connection, /pub fn channel_failure_kind\(provider: &str, body: &serde_json::Value\)/);
assert.match(connection, /CHANNEL_TRANSIENT_FEISHU_CODES/);
assert.match(connection, /CHANNEL_TRANSIENT_WECOM_CODES/);
assert.match(connection, /CHANNEL_TRANSIENT_SLACK_ERRORS/);
assert.match(backend, /pub struct ChannelTestError/);
assert.match(backend, /kind: crate::connection::ChannelFailureKind/);
assert.match(backend, /crate::connection::channel_failure_kind\(provider, &body\)/);
assert.match(backend, /Some\(_\) => \("permission_limited", false\)/);
assert.match(backend, /ChannelFailureKind::AuthRejected => \("auth_failed", true\)/);
assert.match(backend, /ChannelFailureKind::Transient => \("error", false\)/);
assert.match(backend, /"auth_failed" => Some\(ConnectionState::AuthorizationExpired\)/);
assert.match(backend, /authorization_expired: has_secret && status == "auth_failed"/);
assert.match(backend, /auth_rejected=true; error=/);
// 状态机：暂时失败重试可揭示凭证被拒（TemporarilyFailed → AuthorizationExpired）
assert.match(connection, /ConnectionState::AuthorizationExpired,\r?\n\s*ConnectionState::Disconnected,\r?\n\s*\],\r?\n\s*ConnectionState::SystemRestricted/);
assert.match(connection, /RecoveryAction::Reauthorize => "reauthorize"/);
// 前端：独立状态标签（8 语言文案）+ 异常自动展开 + 总览恢复动作=编辑（重新填写凭证）
assert.match(html, /auth_failed: uiText\('凭证被拒绝，需重新连接'\)/);
assert.match(html, /connectionStatusLabel\(config\.status, '仅认证通过'\)/);
assert.match(html, /c\.status === 'error' \|\| c\.status === 'auth_failed'/);
assert.match(html, /'authorization_expired', 'permission_changed', 'permission_limited'\]\.includes\(object\.state\)/);
const authLanguages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const authKey = '"凭证被拒绝，需重新连接"';
assert.match(authLanguages, new RegExp(authKey.replace(/[，]/g, '.')));
// i18n 完整性：新键必须七种语言齐全（简中 + 繁中/英/日/韩/德/法）
{
  const entry = authLanguages.split('\n').find(l => l.includes(authKey));
  assert.ok(entry, 'languages.js 缺少凭证拒绝状态键');
  const values = entry.slice(entry.indexOf('[')).split('","');
  assert.strictEqual(values.length, 7, '凭证拒绝状态键语言数量不是 7：' + values.length);
}

console.log('Auth-rejected state: classify + four-state persistence + recovery + i18n x7');

// ⑫ 成熟范式「断开范围声明」（2026-12-18，第九章对照基准）：断开确认前
// 如实声明只删什么（真实数量）/保留什么/第三方口径；删除审计带 scope 明细可核对。
assert.match(backend, /pub struct ChannelDisconnectScope/);
assert.match(backend, /fn channel_disconnect_scope/);
assert.match(backend, /SELECT COUNT\(\*\) FROM source_items WHERE source_id=\?1/);
assert.match(backend, /SELECT COUNT\(\*\) FROM source_sync_state WHERE source_id=\?1/);
assert.match(backend, /scope_source_items=/);
assert.match(backend, /scope_credential=/);
assert.match(backend, /"channel_not_found"/);
assert.match(commands, /daemon::cmd_get_channel_disconnect_scope/);
// 前端确认框三段式声明 + 失败如实 toast
assert.match(html, /cmd_get_channel_disconnect_scope/);
assert.match(html, /将删除：/);
assert.match(html, /将保留：/);
assert.match(html, /已导入「我的资料」的本体对象与证据、任务、聊天记录、审计日志/);
assert.match(html, /断开只影响本机；如需让凭证在第三方服务失效/);
assert.match(html, /断开失败：/);
for (const key of ['将删除：','将保留：','连接配置','本机保存的凭证','条该通道索引条目','条同步进度记录','已导入「我的资料」的本体对象与证据、任务、聊天记录、审计日志','断开只影响本机；如需让凭证在第三方服务失效，请前往该服务的账号设置。','断开失败：']) {
  const line = languages.split('\n').find(l => l.includes(`"${key}": [`));
  assert.ok(line, `languages.js 缺少断开范围声明键：${key}`);
  assert.ok((line.match(/,/g) || []).length >= 7, `断开范围声明键语言数量不足 7：${key}`);
}

console.log('Disconnect scope declaration: real counts + keep-list + third-party scope + i18n x7');
