// 托盘/更新退出欠账审计：防静默消失的 ExitRequested 拦截只放行托盘「退出」，
// 更新安装（Windows 退出跑安装器 / Mac 替换后重启）没放行会被唤回窗口占住
// exe 装不上；托盘创建/菜单失败全静默，第五轮图标时有时无无日志可定性。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const lib = read('src-tauri/src/lib.rs');
const upd = read('src-tauri/src/updater.rs');

// 前提：拦截确实存在且只认 EXPLICIT_QUIT
ok(lib.includes('RunEvent::ExitRequested') && lib.includes('api.prevent_exit()'), 'exit interception exists');
ok(lib.includes('pub(crate) fn allow_explicit_quit()'), 'allow_explicit_quit exposed to updater');
ok(lib.includes('pub(crate) fn clear_explicit_quit()'), 'clear_explicit_quit exposed for failure rollback');

// 更新安装：先放行、失败收回、成功重启（不假报即将重启）
const install = upd.slice(upd.indexOf('cmd_install_update'));
ok(install.indexOf('crate::allow_explicit_quit()') > -1 &&
   install.indexOf('crate::allow_explicit_quit()') < install.indexOf('download_and_install'),
   'update install allows explicit quit before download_and_install');
ok(/if let Err\(e\) = installed \{[^}]*crate::clear_explicit_quit\(\)/.test(install),
   'failed install clears quit allowance, silent-exit guard restored');
ok(install.includes('app.restart()'), 'successful install restarts instead of running old version');
ok(!install.includes('Ok(())'), 'install no longer returns Ok without restarting');

// 托盘失败留痕，不再静默
ok(lib.includes('tray icon missing'), 'missing tray icon logged to window.log');
ok(lib.includes('tray set_menu failed') && lib.includes('tray menu build failed') &&
   lib.includes('tray menu item failed'), 'tray menu failures logged, not swallowed');
ok(lib.includes('set_tooltip(Some("Copernicus"))'), 'tray tooltip set so icon is identifiable');
ok(lib.includes('hidden to tray') && lib.includes('window.label()'),
   'close-to-tray logged with window label for disappearance forensics');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
