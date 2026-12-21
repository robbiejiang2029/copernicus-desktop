// test-ollama-cli.cjs —— Ollama 命令行版一键安装回归（免客户端）
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const installRs = fs.readFileSync('src-tauri/src/ollama_install.rs', 'utf8');
const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const routerRs = fs.readFileSync('src-tauri/src/router.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// 1. Rust：命令与安全边界
ok(libRs.includes('pub mod ollama_install;'), '模块未挂载');
ok(libRs.includes('ollama_install::cmd_install_ollama_cli'), '命令未注册');
ok(installRs.includes('https://github.com/ollama/ollama/releases/'), '默认下载源应为官方 GitHub Release');
ok(installRs.includes('!url.starts_with("https://")'), '非 https 下载地址应拒绝');
ok(installRs.includes('name.contains("..")'), 'zip-slip 防护缺失（路径逃逸条目应跳过）');
ok(installRs.includes('entry_path.is_absolute()'), 'zip-slip 防护缺失（绝对路径条目应跳过）');
ok(installRs.includes('--version'), '安装后未校验可执行');
ok(installRs.includes('ollama-install-progress'), '进度事件缺失');
ok(installRs.includes('当前系统暂不支持命令行自动安装'), 'Linux 平台应如实拒绝而非假成功');
ok(installRs.includes('brew install ollama'), 'macOS 应走 brew 命令行安装（免客户端）');
ok(installRs.includes('本机未找到 Homebrew 也未安装 Ollama'), '无 Homebrew 且无 Ollama 时应如实告知路径');
ok(installRs.includes('ollama_candidates_any()'), 'brew 缺失时应先检测已有 Ollama');
ok(routerRs.includes('pub(crate) fn ollama_candidates_any'), '候选检测辅助函数缺失');
ok(html.includes('/Mac|iPhone|iPad/'), '确认框未按平台区分文案');
ok(html.includes('正在通过 Homebrew 安装 Ollama'), '前端缺 brew 安装进度显示');
ok(installRs.includes('installed_not_running'), '拉起未就绪应如实返回状态');
ok(installRs.includes('当前系统暂不支持命令行自动安装'), '非 Windows 平台应如实拒绝而非假成功');
ok(routerRs.includes('crate::ollama_install::managed_ollama_exe()'), 'wake 候选路径未接托管安装产物');
ok(routerRs.includes('pub(crate) fn start_installed_ollama'), '拉起函数未开放给安装模块');

// 2. 前端：确认框 + 进度 + 失败如实展示 + 自动接入
ok(html.includes("invoke('cmd_install_ollama_cli'"), '前端未接安装命令');
ok(html.includes('onclick="installOllamaCli()"'), '设置页缺一键安装按钮');
ok(html.includes('来自官方 GitHub Release，安装在本机应用数据目录'), '确认框未如实告知来源与目录');
ok(html.includes("listen('ollama-install-progress'"), '前端未监听安装进度');
ok(html.includes("uiText('安装失败：') + humanError(error)"), '安装失败未如实展示（人话）');
ok(html.includes('autoWakeLocalModel(false)'), '装好后未自动接入');
ok(html.includes('id="ollama-install-status"'), '缺安装状态展示区');
ok(html.includes('id="btn-ollama-cli-install"'), '缺安装按钮 id');

// 3. 语言键 ×7（含确认框全文）
const keys = [
  '一键安装命令行版（免客户端）',
  '正在下载命令行版 Ollama…',
  '正在解压安装…',
  '安装完成，正在拉起本机 AI 服务…',
  '命令行版 Ollama 已装好',
  '本机 AI 已装好，正在自动接入…',
  '安装失败：',
  '将下载并安装命令行版 Ollama（免客户端）：约 1.7GB，来自官方 GitHub Release，安装在本机应用数据目录，不写注册表、不影响其他软件。继续？',
  '正在通过 Homebrew 安装 Ollama（可能需要几分钟）…',
  '将运行 brew install ollama 安装命令行版 Ollama（免客户端，需已安装 Homebrew）。安装后 Copernicus 自动接入。继续？',
];
for (const key of keys) {
  const m = langs.match(new RegExp('  "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\],'));
  ok(m, '语言键缺失：' + key);
  ok(m[1].split('","').length === 7, '语言键不足 7 语言：' + key);
}

console.log(`test-ollama-cli: ${passed}/${passed} 全过`);
