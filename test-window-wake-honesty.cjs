// 窗口唤回欠账审计（P1-C 干净复验前置）：ensure_main_window 的
// unminimize/show/set_focus 失败原全被 .ok() 吞掉、重建失败只 eprintln
// （Windows GUI 无控制台等于没记）、配置缺失静默返回、关窗 hide 失败
// 还谎报 hidden to tray。用户点托盘/二次启动毫无反应时 window.log
// 无一行可查，无法区分唤回失败与外部重装顶掉。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const lib = read('src-tauri/src/lib.rs');
const daemon = read('src-tauri/src/daemon.rs');

ok(lib.includes('pub(crate) fn log_window_event'), 'log_window_event shared with daemon');
ok(lib.includes('copernicus-window.log'), 'window log file is the evidence channel');

// 关窗：hide 成功才报 hidden to tray，失败如实记
const close = lib.slice(lib.indexOf('CloseRequested'), lib.indexOf('.setup('));
ok(close.includes('match window.hide()') && close.includes('hide failed'),
   'close-to-tray logs hide failure instead of claiming hidden');
ok(!close.includes('window.hide().ok()'), 'hide result no longer swallowed');

// 唤回：每步失败留痕，show 后核实真可见
const ensure = daemon.slice(daemon.indexOf('pub fn ensure_main_window'),
                            daemon.indexOf('fn show_main'));
ok(ensure.includes('main window unminimize failed') &&
   ensure.includes('main window show failed') &&
   ensure.includes('main window set_focus failed'),
   'wake steps log failures, not .ok() swallowed');
ok(!/w\.(unminimize|show|set_focus)\(\)\.ok\(\)/.test(ensure),
   'no swallowed wake results left in ensure_main_window');
ok(ensure.includes('is_visible()') && ensure.includes('visible verified') &&
   ensure.includes('still not visible'),
   'wake verified visible; show-ok-but-invisible is logged, not assumed success');

// 重建：缺失/配置缺失/重建失败全进 window.log，不只 eprintln
ok(ensure.includes('main window missing, recreating from config'),
   'missing window recreation logged');
ok(ensure.includes('main window config missing, cannot recreate'),
   'missing config logged instead of silent return');
ok(ensure.includes('main window recreate failed') &&
   ensure.includes('recreated main window show failed'),
   'recreate and its show failures logged to window.log');
ok(!ensure.includes('eprintln!'), 'no eprintln-only diagnostics left in ensure path');

// 单实例/托盘回调回主线程失败也留痕
const activate = daemon.slice(daemon.indexOf('pub fn activate_shell'),
                              daemon.indexOf('pub fn toggle_spotlight'));
ok(activate.includes('run_on_main_thread failed'),
   'activate_shell main-thread dispatch failure logged before fallback');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
