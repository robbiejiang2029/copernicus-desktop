// test-cloud-presets.cjs —— 0.7 云端预设目录（成熟范式：服务端发布 + 客户端白名单校验）防回潮
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const conf = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const cpRs = fs.readFileSync('src-tauri/src/cloud_presets.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');
const presetsJs = fs.readFileSync('src/connector-presets.js', 'utf8');

// 1. Rust：模块与命令注册
ok(libRs.includes('pub mod cloud_presets;'), 'lib.rs 缺 cloud_presets 模块声明');
ok(libRs.includes('cloud_presets::cmd_fetch_cloud_presets'), 'lib.rs 未注册 cmd_fetch_cloud_presets');
ok(cpRs.includes('#[tauri::command]') && cpRs.includes('pub async fn cmd_fetch_cloud_presets'), '云端目录命令缺失');

// 2. Rust：双源端点与 updater 同源（服务器直连优先 + GitHub 兜底）
ok(cpRs.includes('no_proxy'), '目录拉取应 no_proxy 直连（与 updater/门控口径一致）');
ok(cpRs.includes('Duration::from_secs(10)'), '缺 10 秒超时');
for (const ep of conf.plugins.updater.endpoints) {
  const host = new URL(ep).host;
  ok(cpRs.includes(host), '云端目录端点未对齐双源主机：' + host);
}
ok(cpRs.includes('copernicus.traceclaw.cn/presets/presets.json'), '缺服务器目录端点');
ok(cpRs.includes('releases/latest/download/presets.json'), '缺 GitHub 兜底目录端点');

// 3. Rust：客户端白名单校验（枚举 + id 格式 + 八语言结构）
for (const fnName of ['is_valid_preset_id', 'extract_i18n', 'validate_preset_entry', 'validate_catalog']) {
  ok(cpRs.includes('fn ' + fnName), '缺白名单校验纯函数：' + fnName);
}
ok(cpRs.includes('KNOWN_STATUSES') && cpRs.includes('KNOWN_CATEGORIES') && cpRs.includes('KNOWN_CONFIG_MODES'),
   '缺枚举白名单常量');
ok(cpRs.includes('LOCALES') && cpRs.includes('"zh-TW"') && cpRs.includes('"de"') && cpRs.includes('"es"'),
   '八语言校验清单不全');

// 4. 哲学⑪白名单上限：无本机执行路径的预设一律降级 planned
ok(cpRs.includes('LOCAL_EXECUTABLE_PRESETS'), '缺本机可执行预设白名单常量');
ok(/planned".to_string\(\)|"planned"/.test(cpRs), '缺降级 planned 逻辑');
ok(cpRs.includes('不画假入口') || cpRs.includes('不冒充可接'), '缺哲学⑪口径注明');
for (const id of ['local_ics', 'local_eml', 'feishu', 'wecom', 'slack', 'notion', 'todoist', 'linear']) {
  ok(cpRs.includes(`"${id}"`), '本机可执行白名单缺预设：' + id);
}

// 5. fail-open 口径 + 审计
ok(cpRs.includes('error: Option<String>'), '整体失败机器标签未如实披露');
ok(cpRs.includes('cloud_presets_refreshed'), '云端目录刷新未写审计');
ok(cpRs.includes('bad_format') && cpRs.includes('not_json') && cpRs.includes('unreachable'), '缺机器标签口径');

// 6. 前端：合并渲染 + 本地基线为准 + 静默放行
ok(html.includes("invoke('cmd_fetch_cloud_presets')"), '前端未调用云端目录命令');
ok(html.includes('cloudPresetExtras'), '前端缺云端条目合并变量');
ok(html.includes('if (localIds.has(cp.id)) continue;'), '本地基线不覆盖的口径丢失');
ok(html.includes('refreshCloudPresets();'), 'boot 未接线云端目录刷新');
const refreshBlock = html.slice(html.indexOf('async function refreshCloudPresets'), html.indexOf('function renderConnectorPresets'));
ok(refreshBlock.includes('catch (error)'), '前端缺静默 catch（云端不可用不得影响本地目录）');
ok(refreshBlock.includes('localIds'), '前端合并前未核对本地基线');

// 7. 前端：planned 卡不渲染配置按钮（守卫仍在，云端降级条目天然无假入口）
ok(/preset\.status === 'available' \|\| preset\.status === 'authentication_ready'/.test(html),
   'planned 卡配置按钮守卫丢失');

// 8. 语言键 ×7（简中为键本体 + 7 语言值）
for (const key of ['云端目录已同步，新增 ', ' 个预设']) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '语言键缺失：' + key);
  ok(m && m[1].split('","').length === 7, '语言键不足 7 语言：' + key);
}

// 9. 本地静态目录仍是基线（云端不替代本地文件）
ok(presetsJs.includes('CopernicusConnectorPresets') && presetsJs.includes('normalizeLocale'),
   '本地静态预设目录缺失或被改动');

console.log(`test-cloud-presets: ${passed}/${passed} 全过`);
