// 检查更新终态欠账：安装路径防连点、门控层可见状态、已等待时长、
// 失败可重试、成功保持禁用等重启；检查按钮缺失不抛错。
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

const html = read('src/index.html');
ok('版本门控层有独立状态行', html.includes('id="version-gate-status"'));
ok('检查按钮缺失不抛错', html.includes('if (!el || !btn || btn.disabled) return;'));

const start = html.indexOf('async function installUpdateNow()');
const body = html.slice(start, html.indexOf('// ── 最小版本门控', start));
ok('安装防连点 inFlight 守卫', body.includes('updateInstallInFlight') &&
  body.includes('if (!pendingUpdateVersion || updateInstallInFlight) return;'));
ok('状态同时写设置页与门控层',
  body.includes("'update-status', 'version-gate-status'"));
ok('安装中禁用检查与门控安装按钮',
  body.includes("'btn-check-update', 'btn-version-gate-install'") &&
  body.includes('b.disabled = true'));
ok('下载慢显示已等待秒数', body.includes('已等待 {seconds} 秒') &&
  body.includes("replace('{seconds}'"));
ok('不设硬超时杀安装', !body.includes('Promise.race'));
ok('失败终态文案+恢复按钮可重试',
  body.includes("uiText('更新失败：')") && body.includes('b.disabled = false') &&
  body.includes('updateInstallInFlight = false'));
ok('成功终态文案且不复位 inFlight',
  body.includes("uiText('更新安装完成，应用即将重启。')") &&
  (body.match(/updateInstallInFlight = false/g) || []).length === 1);
ok('计时器必清理', body.includes('clearInterval(tick)'));

const langs = read('src/languages.js');
const key = '已等待 {seconds} 秒，下载较慢时请耐心等，不要重复点击';
const m = langs.match(new RegExp('"' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\]'));
ok('已等待文案七语言齐全且占位符逐列保留',
  !!m && (m[1].match(/","/g) || []).length === 6 &&
  (m[1].match(/\{seconds\}/g) || []).length === 7);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
