// test-deep-links.cjs —— 深链回调偏执校验防回潮（Pachat 0.1.11 范式前置落地）
// ① token 格式白名单 ②结构严格（无凭证/port、host 恰为 auth、无 path、code/state 各一）
// ③三分类 auth/website/ignored ④静默忽略只记 reason（零打扰）⑤token 值不出模块
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const deepRs = fs.readFileSync('src-tauri/src/deep_links.rs', 'utf8');
const linksRs = fs.readFileSync('src-tauri/src/external_links.rs', 'utf8');

// 1. Rust：模块声明 + 命令注册 generate_handler
ok(libRs.includes('pub mod deep_links;'), 'deep_links 模块未声明');
ok(libRs.includes('deep_links::cmd_handle_deep_link'), 'cmd_handle_deep_link 未注册 generate_handler');

// 2. 偏执校验五要素之①——token 格式白名单
ok(deepRs.includes('pub const MAX_URL_LEN: usize = 2048;'), '总长上限应为 2048（Pachat 口径）');
ok(deepRs.includes('pub const STATE_MIN: usize = 43;'), 'state 下限应为 43（base64url Pachat 原口径）');
ok(deepRs.includes('pub const STATE_MAX: usize = 128;'), 'state 上限应为 128');
ok(/fn is_strict_state_token/.test(deepRs), 'state 严格白名单函数缺失');
ok(/fn is_provider_code/.test(deepRs), 'code 保守白名单函数缺失');
ok(deepRs.includes("b'_' || b == b'-'"), 'state 白名单未限定 base64url 字符集');
ok(/state_boundary_lengths_pass/.test(deepRs), 'state 边界长度（43/128）缺单测');
ok(/code_boundary_and_charset_pass/.test(deepRs), 'code 边界（16/1024）缺单测');

// 3. ②结构严格：凭证/port/host/path/fragment/重复参数/缺参数逐项拒绝
for (const reason of ['credentials', 'port', 'host', 'path', 'fragment',
                      'duplicate_code', 'duplicate_state', 'missing_code', 'missing_state']) {
  ok(deepRs.includes(`"${reason}"`), '结构校验原因缺失：' + reason);
}
ok(/structure_violations_are_silently_ignored/.test(deepRs), '结构违规逐项单测缺失');
ok(deepRs.includes('pub const AUTH_HOST: &str = "auth";'), 'auth host 常量缺失（host 恰为 auth）');
ok(deepRs.includes('pub const DEEP_LINK_SCHEME: &str = "copernicus-connector";'), '回调 scheme 常量缺失');

// 4. ③三分类
ok(/pub enum DeepLinkClass/.test(deepRs), '三分类枚举缺失');
ok(deepRs.includes('DeepLinkClass::Auth'), 'Auth 分类缺失');
ok(deepRs.includes('DeepLinkClass::Website'), 'Website 分类缺失');
ok(deepRs.includes('DeepLinkClass::Ignored'), 'Ignored 分类缺失');
ok(/valid_auth_callback_classifies_as_auth/.test(deepRs), '合法回调缺正向单测');
ok(/web_urls_classify_as_website/.test(deepRs), 'website 分类缺单测');
ok(/malformed_input_is_silently_ignored_with_reason/.test(deepRs), '畸形输入缺静默忽略单测');

// 5. ④静默口径：reason 是机器标签；本模块不新增用户可见文案、不弹窗
ok(/reasons_are_machine_tags_not_user_facing_prose/.test(deepRs), 'reason 机器标签单测缺失');
ok(!deepRs.includes('dialog'), '深链校验不得弹窗（静默口径）');

// 6. ⑤诚实边界：token 值不出模块（审计只记长度），URL 过脱敏
ok(deepRs.includes('state_len='), '审计未只记 state 长度（token 本体不得入日志）');
ok(deepRs.includes('code_len='), '审计未只记 code 长度');
ok(deepRs.includes('note=exchange_pending'), '诚实边界标注缺失（交换链路未接入）');
ok(!/format!\("state=\{\}|code=\{\}/.test(deepRs), 'token 值疑似直接进审计');
ok(deepRs.includes('redact_key_value_pairs'), 'URL 未过脱敏（connection::redact_key_value_pairs）');

// 7. 全部动作写审计：三分类事件齐全
for (const event of ['deep_link_auth_received', 'deep_link_website_seen', 'deep_link_ignored']) {
  ok(deepRs.includes(`"${event}"`), '审计事件缺失：' + event);
}
ok(deepRs.includes('write_audit'), '未走 daemon::write_audit');

// 8. 网页类分流到既有外链唯一打开路径，不重复造 shell open
ok(!deepRs.includes('open_in_os'), 'website 类不得在本模块直接打开（应交 cmd_open_external_link）');
ok(linksRs.includes('cmd_open_external_link'), '外链唯一打开路径应在 external_links');
ok(!deepRs.includes('std::process::Command'), '深链模块不得自行 spawn 进程打开链接');

// 9. 与既有外链 fail-closed 口径一致：控制字符/空格拒绝
ok(deepRs.includes('is_control()'), '未拒绝控制字符');
ok(deepRs.includes('c.is_whitespace()'), '未拒绝空格');

console.log(`test-deep-links: ${passed} checks passed`);
