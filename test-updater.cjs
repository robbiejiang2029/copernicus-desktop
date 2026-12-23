// test-updater.cjs —— 热更新接线回归（Tauri Updater）
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const conf = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const updaterRs = fs.readFileSync('src-tauri/src/updater.rs', 'utf8');
const cargoToml = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');
const wfDesktop = fs.readFileSync('.github/workflows/build-desktop.yml', 'utf8');

// 1. 配置：端点双源（服务器直连优先 + GitHub 兜底） + 公钥 + 产物签名
const cargoVer = cargoToml.match(/^version = "([\d.]+)"$/m)?.[1];
ok(conf.version === cargoVer, `tauri.conf.json 版本与 Cargo.toml 一致（${cargoVer}）`);
ok(conf.bundle.createUpdaterArtifacts === true, '缺少 createUpdaterArtifacts');
ok(conf.plugins.updater.endpoints.length === 2 &&
   conf.plugins.updater.endpoints[0] === 'https://copernicus.traceclaw.cn/updates/latest.json' &&
   conf.plugins.updater.endpoints[1].startsWith('https://github.com/robbiejiang2029/copernicus-desktop/releases/'),
   '更新端点应为双源：服务器直连优先 + GitHub 兜底');
ok(/^[A-Za-z0-9+/=\s]+$/.test(conf.plugins.updater.pubkey) && conf.plugins.updater.pubkey.length > 100,
   'updater 公钥缺失或格式异常');

// 2. Rust：插件注册 + 两个命令 + 诚实失败披露
ok(libRs.includes('tauri_plugin_updater::Builder::new().build()'), 'updater 插件未注册');
ok(libRs.includes('updater::cmd_check_update') && libRs.includes('updater::cmd_install_update'), 'updater 命令未注册');
ok(updaterRs.includes('error: Some(') , '检查失败未如实写入 error 字段');
ok(updaterRs.includes('没有可安装的更新'), '无可安装更新应如实拒绝');

// 3. Cargo 依赖
ok(cargoToml.includes('tauri-plugin-updater = "2"'), 'Cargo.toml 缺 updater 依赖');

// 4. 前端：检查/安装两段式 + 失败原因展示
ok(html.includes("invoke('cmd_check_update')") && html.includes("invoke('cmd_install_update')"), '前端未接 updater 命令');
ok(html.includes('检查更新失败：') && html.includes('更新失败：'), '更新失败未如实展示');
ok(html.includes('id="btn-check-update"'), '关于页缺检查更新按钮');
ok(html.includes('Copernicus 1.0.0'), '关于页版本号未更新');

// 5. 语言键 ×7
for (const key of ['所用资料：', '正在检查更新…', '检查更新失败：', '下载并安装']) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '语言键缺失：' + key);
  ok(m[1].split('","').length === 7, '语言键不足 7 语言：' + key);
}

// 6. CI：签名环境变量 + latest.json 生成
ok(wfDesktop.includes('TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}'), 'CI 未注入签名密钥');
ok(wfDesktop.includes('latest.json'), 'CI release 缺 latest.json 生成');
ok(wfDesktop.includes('copernicus.traceclaw.cn/updates') && wfDesktop.includes('COPERNICUS_DEPLOY_KEY'),
   'CI 缺服务器分发推送（服务器清单/部署密钥）');
ok(wfDesktop.includes('continue-on-error: true'), '服务器推送失败应降级不阻塞 release');
ok(fs.readFileSync('.github/workflows/build-intel-mac.yml', 'utf8').includes('TAURI_SIGNING_PRIVATE_KEY'),
   'intel-mac 分支工作流未注入签名密钥');

// 7. 群聊所用资料披露
const multiRs = fs.readFileSync('src-tauri/src/multi_agent.rs', 'utf8');
ok(multiRs.includes('pub fn build_materials') && multiRs.includes('pub fn parse_cited_materials'),
   '资料检索纯函数缺失');
ok(multiRs.includes('search_with_vector(&db, &vec, &space)'), '成员发言未接语义检索');
ok(multiRs.includes('sources TEXT NOT NULL DEFAULT \'[]\''), '消息表缺 sources 列');
ok(multiRs.includes('&s.sources'), '发言写回未带 sources');
ok(html.includes('uiText(\'所用资料：\')'), '前端未渲染所用资料');

// 8. 更新放量策略（app-update-pacing/rollout 成熟范式，第九章范式库）
const rolloutRs = fs.readFileSync('src-tauri/src/update_rollout.rs', 'utf8');
ok(rolloutRs.includes('pub fn fnv1a64') && rolloutRs.includes('pub fn rollout_bucket'),
   '放量分桶纯函数缺失（须稳定哈希而非默认哈希）');
ok(rolloutRs.includes('pub fn extract_rollout_percent'), '清单放量字段提取缺失');
ok(rolloutRs.includes('pub fn get_or_create_install_id'), '稳定安装 ID 读写缺失');
ok(rolloutRs.includes('(0..=100).contains(p)'), '放量比例须限定 0–100，越界视为未声明');
ok(rolloutRs.includes('pub fn rollout_allows(bucket: u32, percent: u32) -> bool {\n    bucket < percent\n}') ||
   /pub fn rollout_allows\(bucket: u32, percent: u32\) -> bool \{\s*bucket < percent\s*\}/.test(rolloutRs),
   '放量判定语义必须是 bucket < percent');
// updater.rs 接入：放量拦截不冒充"已是最新"，安装路径不被放量拦截（修复路径纪律）
ok(updaterRs.includes('rollout_deferred'), '检查结果缺放量态字段');
ok(updaterRs.includes('update_rollout_deferred'), '放量拦截未写审计');
ok(updaterRs.includes('crate::update_rollout::rollout_allows'), '检查命令未接放量判定');
ok(!updaterRs.split('pub async fn cmd_install_update')[1].includes('rollout_allows'),
   'cmd_install_update 不得做放量拦截（门控修复路径不受放量影响）');
ok(updaterRs.includes('fail-open'), '放量口径未注明 fail-open');
// 前端：放量态独立展示，不落入"已是最新"分支（不画假结论）
const rolloutBranch = html.match(/if \(r\.rollout_deferred != null\) \{[\s\S]*?\n    \}/);
ok(rolloutBranch, '前端缺放量态分支');
ok(rolloutBranch && !rolloutBranch[0].includes('已是最新'), '放量态不得冒充"已是最新"');
ok(html.includes('，分批放量中（本机批次 '), '前端放量文案缺失');
// 语言键 ×7
for (const key of ['，分批放量中（本机批次 ', '/100，放量 ', '%，尚未轮到本机，稍后可再次检查）']) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '放量语言键缺失：' + key);
  ok(m[1].split('","').length === 7, '放量语言键不足 7 语言：' + key);
}

console.log(`test-updater: ${passed}/${passed} 全过`);
