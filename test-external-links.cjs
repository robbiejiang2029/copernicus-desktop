// test-external-links.cjs —— 外链授权四段式防回潮（Paseo 范式落地）
// ① 分类放行（web 直开/其他协议授权）②协议级持久化清单+默认取消复选框
// ③提示排队+同 URL 去重 ④generation guard（重置世代号+过期写入丢弃）
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const linksRs = fs.readFileSync('src-tauri/src/external_links.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// 1. Rust：模块声明 + 四条命令注册 generate_handler
ok(libRs.includes('pub mod external_links;'), 'external_links 模块未声明');
for (const cmd of [
  'external_links::cmd_open_external_link',
  'external_links::cmd_list_external_link_protocols',
  'external_links::cmd_revoke_external_link_protocol',
  'external_links::cmd_reset_external_link_protocols',
]) ok(libRs.includes(cmd), '命令未注册 generate_handler：' + cmd);

// 2. Rust：fail-closed 校验（哲学⑥：系统负责边界）
ok(linksRs.includes('pub const MAX_URL_LEN: usize = 2048;'), 'URL 长度上限应为 2048（Paseo/Pachat 口径）');
ok(linksRs.includes('is_control()'), '未拒绝控制字符');
ok(linksRs.includes('c.is_whitespace()'), '未拒绝空格');
ok(linksRs.includes('DENIED_PROTOCOLS: &[&str] = &["javascript", "data", "vbscript", "file", "blob", "about"]'),
   '可执行/本地资源类协议应一律拒绝');
ok(linksRs.includes('网页链接内嵌账号凭证，已拒绝打开'), 'http(s) 应拒绝内嵌 user:pass@ 凭证');
ok(linksRs.includes('不是受支持的链接格式'), '应拒绝无协议分隔的裸文本');
ok(linksRs.includes('check_allow_generation'), 'generation guard 函数缺失');
ok(/generation_mismatch_drops_stale_write/.test(linksRs), 'generation guard 缺单测（过期写入丢弃）');
ok(linksRs.includes('redact_key_value_pairs'), '审计 URL 未过脱敏（密钥不得入日志）');

// 3. Rust：审计事件齐全（全部动作写审计）
for (const event of [
  'external_link_opened',
  'external_link_opened_once_authorized',
  'external_link_auth_prompted',
  'external_link_protocol_allowed',
  'external_link_protocol_revoked',
  'external_link_protocols_reset',
]) ok(linksRs.includes(`"${event}"`), '审计事件缺失：' + event);

// 4. Rust：generation guard 触发点——重置时世代号 +1，过期授权被拒
ok(/read_generation\(db\) \+ 1/.test(linksRs), '重置清单未递增世代号');
ok(linksRs.includes('外链授权记录刚被更新'), '过期授权应如实告知原因');

// 5. 前端：渲染只 linkify `协议://` 形式，data-url 走 encodeURIComponent，绝无裸 href
ok(html.includes('function messageContentHtml'), '消息渲染缺 messageContentHtml');
ok(/\$\{esc\(content\)\}<\/div><div class="msg-ts">/.test(html) === false,
   'appendMessage 仍在直接 esc 渲染（未走外链 linkify）');
ok(html.includes('data-url="${encodeURIComponent(url)}"'), 'data-url 未走 encodeURIComponent（属性注入风险）');
ok(html.includes('href="#" class="ext-link"'), '外链应渲染为受控锚点（href="#"），不得写入真实 URL');
ok(!/href="\$\{url\}|href='http|href="http/.test(html), '前端出现裸 URL href');
ok(/a\.ext-link/.test(html), '缺 .ext-link 点击代理');

// 6. 前端：四段式的 ②③④——默认取消复选框、同 URL 去重、确认时捕获世代号
ok(html.includes("checkbox.type = 'checkbox'") && !/external-link-always[\s\S]{0,80}\.checked\s*=\s*true/.test(html),
   '"始终允许"复选框必须默认不勾选');
ok(html.includes('externalLinkPromptUrl === url'), '缺同 URL 确认框去重（防风暴）');
ok(html.includes("invoke('cmd_list_external_link_protocols')"), '确认框未在弹出/确认时捕获允许清单世代号');
ok(html.includes("mode: alwaysAllow ? 'always' : 'once'"), '确认后未按勾选区分 once/always 模式');
ok(html.includes('openExternalLink(decodeURIComponent(link.dataset.url))'), '点击未走统一入口 openExternalLink');

// 7. 前端：打开外链只有一条命令路径，不直接用 shell 插件
ok(html.includes("invoke('cmd_open_external_link'"), '前端未走 cmd_open_external_link');
ok(!/__TAURI__\.shell|tauri_plugin_shell/.test(html), '前端不得直接调用 shell 插件打开外链');

// 8. 前端：设置页管理面（查看/逐项撤回/重置）
ok(html.includes('id="external-link-section"'), '设置页缺外链授权区块');
ok(html.includes("invoke('cmd_revoke_external_link_protocol'"), '缺逐项撤回');
ok(html.includes("invoke('cmd_reset_external_link_protocols'"), '缺重置全部');
ok(html.includes('function loadExternalLinkProtocols'), '缺允许清单加载函数');
ok(html.includes('loadExternalLinkProtocols(),'), '外链授权未挂入 loadAll');

// 9. 语言键 ×7（繁中/英/日/韩/德/法/西）
const keys = ['外链授权', '外链打开失败：', '确认打开外部链接', '始终允许该协议的链接（可随时在设置中撤回）', '打开一次', '撤回', '尚未记住任何外部协议'];
for (const key of keys) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '语言键缺失：' + key);
  if (m) ok(m[1].split('","').length === 7, '语言键不足 7 语言：' + key);
}

console.log(`test-external-links.cjs: ${passed} assertions passed`);
