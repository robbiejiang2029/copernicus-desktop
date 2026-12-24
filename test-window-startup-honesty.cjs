// 窗口启动/托盘/快捷键欠账审计（P1-C 干净复验前置续）：首次启动
// show/set_focus、托盘 set_visible/set_tooltip、看门狗回主线程派发、
// 全局快捷键注册、spotlight 切换的失败原全被 .ok()/eprintln 吞掉
// （Windows GUI 无控制台），进程在窗口不见时 window.log 无一行可查，
// 无法与外部静默重装顶掉区分。现失败一律进 copernicus-window.log。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const lib = read('src-tauri/src/lib.rs');
const daemon = read('src-tauri/src/daemon.rs');

// 首次启动：show 失败留痕、核实真可见、窗口缺失走重建不静默无窗口
const setup = lib.slice(lib.indexOf('.setup('), lib.indexOf('.invoke_handler('));
ok(setup.includes('initial main window show failed') &&
   setup.includes('initial main window set_focus failed'),
   'initial show/set_focus failures logged, not .ok() swallowed');
ok(setup.includes('initial main window shown (visible verified)') &&
   setup.includes('initial main window show returned but still not visible'),
   'initial window verified visible; invisible-after-show logged');
ok(setup.includes('initial main window missing after setup, recreating') &&
   setup.includes('daemon::ensure_main_window(&handle)'),
   'missing initial window recreates instead of windowless process');
ok(!setup.includes('w.show().ok()') && !setup.includes('w.set_focus().ok()'),
   'no swallowed initial show results left in setup');

// 托盘：图标时有时无要有据（第五轮未测成）
ok(setup.includes('tray set_visible failed') &&
   setup.includes('tray set_tooltip failed'),
   'tray visibility/tooltip failures logged');
ok(!setup.includes('tray.set_visible(true).ok()'),
   'tray set_visible result no longer swallowed');

// 看门狗：回主线程派发失败留痕，不假装已重建
ok(setup.includes('window watchdog run_on_main_thread failed'),
   'watchdog dispatch failure logged');

// 全局快捷键：注册失败进 window.log，不只 eprintln
ok(setup.includes('global shortcut Alt+Shift+Space unavailable'),
   'shortcut registration failure logged to window.log');
ok(!setup.includes('eprintln!("Alt+Shift+Space'),
   'shortcut failure no longer eprintln-only');

// spotlight：切换每步失败留痕，缺失明说后才回主窗口
const spot = daemon.slice(daemon.indexOf('pub fn toggle_spotlight'),
                          daemon.indexOf('pub fn ensure_main_window'));
ok(spot.includes('spotlight hide failed') && spot.includes('spotlight show failed') &&
   spot.includes('spotlight center failed') && spot.includes('spotlight set_focus failed'),
   'spotlight toggle steps log failures');
ok(spot.includes('spotlight is_visible failed') &&
   !spot.includes('unwrap_or(false)'),
   'spotlight visibility read failure logged, not assumed hidden');
ok(spot.includes('spotlight window missing, showing main instead'),
   'missing spotlight logged before main-window fallback');
ok(!/w\.(hide|center|show|set_focus)\(\)\.ok\(\)/.test(spot),
   'no swallowed spotlight results left');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
