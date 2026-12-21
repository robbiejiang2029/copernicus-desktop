// 手机同步口协议 v1 + 导入/分享最小版契约。
// 诚实边界：无手机 App、无实时同步——界面与规格必须如实标注，
// 状态落库 imported 不是 synced，冲突不覆盖，分享包不带密钥。
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const rs = read('src-tauri/src/mobile_sync.rs');
const lib = read('src-tauri/src/lib.rs');
const js = read('src/mobile-sync.js');
const css = read('src/mobile-sync.css');
const pref = read('src/preferences.js');
const langs = read('src/languages.js');
const spec = read('docs/手机同步口协议与导入分享最小版-2026-12-22.md');

// 1. 协议常量与 provider 口径（与规格文档一致）
ok(rs.includes('BUNDLE_FORMAT: &str = "copernicus-mobile-bundle"'), '包格式名');
ok(rs.includes('BUNDLE_VERSION: u64 = 1'), '协议版本 1');
for (const [provider, type] of [
  ['mobile_note', 'note'], ['mobile_share', 'share'], ['mobile_photo', 'photo'],
  ['mobile_file', 'file'], ['mobile_contact', 'contact'], ['mobile_calendar', 'calendar_event'],
]) {
  ok(rs.includes(`("${provider}", "${type}")`), `provider 口径 ${provider}`);
  ok(spec.includes(provider), `规格含 ${provider}`);
}

// 2. 治理红线在代码里，不只在文档里
ok(rs.includes('metadata_has_secret_key'), 'metadata 密钥键递归扫描');
ok(rs.includes('整包拒绝（分享包不带密钥）'), '疑似密钥整包拒绝');
ok(rs.includes('只收 http/https 链接'), 'source_uri 只收 http/https');
ok(rs.includes("status='imported'") || rs.includes("'imported'"), '状态 imported');
ok(!/status\s*=\s*'synced'/.test(rs), '文件导入不得标 synced（不冒充实时同步）');
ok(rs.includes('Classification::Conflict'), '冲突分类存在');
ok(rs.includes('Classification::Stale'), '过期分类存在');
ok(rs.includes('ON CONFLICT(source_id,remote_id)'), '幂等键 (source_id,remote_id)');
ok(rs.includes('mobile_bundle_imported'), '导入写审计');
ok(rs.includes('墓碑只传删除信号') || rs.includes('删除墓碑只传删除信号'), '导出墓碑去正文');
ok(rs.includes('MAX_ITEMS: usize = 5000'), '单包上限');
ok(rs.includes('truncated'), '截断如实标注');

// 3. 命令注册齐全
ok(lib.includes('pub mod mobile_sync;'), 'lib 注册模块');
for (const cmd of ['cmd_preview_mobile_bundle', 'cmd_import_mobile_bundle',
  'cmd_export_mobile_share_bundle', 'cmd_list_mobile_items',
  'cmd_pick_mobile_bundle_source', 'cmd_pick_mobile_bundle_destination']) {
  ok(lib.includes(`mobile_sync::${cmd}`), `命令注册 ${cmd}`);
  ok(rs.includes(`pub async fn ${cmd}`), `命令实现 ${cmd}`);
}

// 4. 前端：点选文件、先预览后确认、无原生 prompt/confirm、诚实文案
for (const k of ['cmd_pick_mobile_bundle_source', 'cmd_preview_mobile_bundle',
  'cmd_import_mobile_bundle', 'cmd_export_mobile_share_bundle', 'cmd_list_mobile_items',
  '还没有手机 App 实时同步', '冲突待确认', '不是实时同步', 'ms-confirm']) {
  ok(js.includes(k), `前端含 ${k}`);
}
ok(!/\bprompt\(|\bconfirm\(/.test(js), '无原生 prompt/confirm');
ok(js.indexOf('cmd_preview_mobile_bundle') < js.indexOf('pendingPath=path'),
  '先预览、预览成功才记 pendingPath 待确认导入');
ok(css.includes('#ms-panel') && css.includes('#ms-fab'), '面板样式');
ok(pref.includes('mobile-sync.js') && pref.includes('mobile-sync.css'), 'loader 注册');
ok(pref.includes("'ms-fab'"), 'dock 收 ms-fab');

// 5. i18n：入口键 7 列
ok(langs.includes('"手机分享 · 同步口"'), '入口 i18n 键');
const line = langs.split('\n').find(l => l.includes('"手机分享 · 同步口"'));
ok(line && JSON.parse(line.slice(line.indexOf('['), line.lastIndexOf(']') + 1)).length === 7,
  '入口键应有 7 列翻译');

// 6. 示例包真实合规（按规格规则在 node 侧复验一遍）
const example = JSON.parse(read('docs/examples/mobile-bundle.example.json'));
ok(example.format === 'copernicus-mobile-bundle' && example.version === 1, '示例包格式');
ok(/^[A-Za-z0-9_-]{1,64}$/.test(example.device.id), '示例 device.id 合规');
const seen = new Set();
for (const item of example.items) {
  ok(item.provider.startsWith('mobile_'), '示例 provider 前缀');
  ok(!seen.has(item.remote_id), '示例 remote_id 不重复'); seen.add(item.remote_id);
  ok(!Number.isNaN(Date.parse(item.updated_at)), '示例 updated_at 可解析');
  ok(['work', 'life'].includes(item.space), '示例 space 合规');
  ok(item.source_uri === '' || /^https?:\/\//.test(item.source_uri), '示例 source_uri 合规');
}

// 7. Rust 单元测试在模块内（cargo 不在本机时至少契约在位，报告如实标注未跑）
for (const t of ['parse_rejects_bad_format_provider_secret_and_file_uri',
  'import_is_idempotent_and_never_overwrites_conflict_or_stale',
  'export_round_trips_and_tombstone_carries_no_content']) {
  ok(rs.includes(`fn ${t}`), `Rust 单测 ${t}`);
}

// 8. 规格诚实边界
for (const k of ['还没有手机 App', '没有实时/后台同步', '不自动写成本体事实', '冲突待确认']) {
  ok(spec.includes(k), `规格含「${k}」`);
}

console.log(`test-mobile-sync: ${passed} checks passed`);
