// test-version-gate.cjs —— 最小版本门控（Pachat ② 范式）防回潮
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const conf = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const gateRs = fs.readFileSync('src-tauri/src/version_gate.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// 1. Rust：模块与命令注册
ok(libRs.includes('pub mod version_gate;'), 'lib.rs 缺 version_gate 模块声明');
ok(libRs.includes('version_gate::cmd_get_version_gate'), 'lib.rs 未注册 cmd_get_version_gate');
ok(gateRs.includes('#[tauri::command]') && gateRs.includes('pub async fn cmd_get_version_gate'), '门控命令缺失');

// 2. Rust：纯函数 + fail-open 口径 + 审计
ok(gateRs.includes('pub fn parse_numeric_version') && gateRs.includes('pub fn compare_versions') &&
   gateRs.includes('pub fn is_below') && gateRs.includes('pub fn extract_manifest'), '版本比较纯函数缺失');
ok(gateRs.includes('fail-open') || gateRs.includes('fail_open') || gateRs.includes('不门控'),
   '缺少不可判定时放行的 fail-open 口径');
ok(gateRs.includes('version_gate_triggered'), '门控触发未写审计');
ok(gateRs.includes('no_proxy'), '清单拉取应 no_proxy 直连（与 updater 口径一致）');
ok(gateRs.includes('min_client_version'), 'latest.json 门控字段未读取');

// 3. 双源端点与 tauri.conf 一致（服务器直连优先 + GitHub 兜底）
for (const ep of conf.plugins.updater.endpoints) {
  ok(gateRs.includes(ep), '门控端点未对齐 updater 双源：' + ep);
}

// 4. 前端：覆盖层 + 启动接线 + 钉住（无关闭，宁可不让用）
ok(html.includes('id="version-gate-overlay"'), '缺版本门控覆盖层');
ok(html.includes('id="btn-version-gate-install"'), '门控层缺安装按钮');
ok(html.includes("invoke('cmd_get_version_gate')"), '前端未调用门控命令');
ok(/boot\(\)\s*\{[\s\S]*?initVersionGate\(\)/.test(html) || html.includes('initVersionGate();'),
   'boot 未接线 initVersionGate');
const gateBlock = html.slice(html.indexOf('id="version-gate-overlay"'), html.indexOf('<!-- Toast -->'));
ok(!/关闭|稍后|dismiss|later/i.test(gateBlock), '门控层不得提供关闭/稍后（钉住口径）');
ok(gateBlock.includes('aria-modal="true"'), '门控覆盖层应模态（钉住）');
ok(/installUpdateNow\(\)/.test(gateBlock), '门控层安装应走既有 cmd_install_update（修复路径不被拦截）');

// 5. 放行口径：检查失败/未声明不阻断
ok(/catch \(error\)/.test(html.slice(html.indexOf('async function initVersionGate'), html.indexOf('async function initVersionGate') + 1200)),
   'initVersionGate 缺放行 catch（检查失败不得阻断）');
ok(gateRs.includes('error: Option<String>'), '检查失败机器标签未如实披露');

// 6. 语言键 ×7（简中为键本体 + 7 语言值）
for (const key of ['此版本过低，需更新后才能继续使用', '当前版本 v', '，最低要求 v', '更新完成后应用会自动重启。']) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '语言键缺失：' + key);
  ok(m && m[1].split('","').length === 7, '语言键不足 7 语言：' + key);
}

console.log(`test-version-gate: ${passed}/${passed} 全过`);
