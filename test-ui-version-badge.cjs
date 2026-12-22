// 顶栏正中版本号徽标（2026-12-22 robbie：界面中间加版本号）防回潮
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const pref = read('src/preferences.js'), css = read('src/design-system.css');
const updater = read('src-tauri/src/updater.rs'), lib = read('src-tauri/src/lib.rs');
const conf = JSON.parse(read('src-tauri/tauri.conf.json'));

// 后端：版本读打包元数据，命令已注册
assert(updater.includes('pub fn cmd_get_app_version'), 'cmd_get_app_version missing');
assert(updater.includes('app.package_info().version.to_string()'), 'version must come from package metadata');
assert(lib.includes('updater::cmd_get_app_version'), 'command not registered in lib.rs');

// 前端：徽标挂顶栏、调后端命令、读不到不显示、不写死版本号
assert(pref.includes("badge.id = 'app-version'"), 'badge element missing');
assert(pref.includes("invoke('cmd_get_app_version')"), 'badge must invoke backend version');
assert(pref.includes('badge.hidden = true') && pref.includes('badge.hidden = false'),
  'badge stays hidden until real version arrives');
assert(!/'v\d+\.\d+\.\d+'/.test(pref), 'frontend must not hardcode a version string');
assert(pref.includes("uiText('当前版本 v')"), 'aria/title must follow UI language');
assert(pref.includes("addEventListener('languagechange-ui', () => { label(); applyAbout(); })"),
  'relabel + about version re-applied on language change (round8)');

// 样式：顶栏正中绝对居中、纯展示不挡点击
const badgeCss = css.slice(css.indexOf('#app-version{'));
assert(badgeCss.includes('position:absolute;left:50%'), 'badge centered in topbar');
assert(badgeCss.includes('transform:translate(-50%,-50%)'), 'badge centered both axes');
assert(badgeCss.includes('pointer-events:none'), 'badge must not block clicks');
assert(css.includes('#app-version[hidden]{display:none}'), 'hidden state respected');

// 版本事实源仍是 tauri.conf.json（当前对外 0.6.1，未合并验收前不冒充 1.0.0）
assert(/^\d+\.\d+\.\d+$/.test(conf.version), 'tauri.conf version shape');
console.log('test-ui-version-badge ok, conf version =', conf.version);
