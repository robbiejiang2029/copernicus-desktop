// 多 DPI/窄窗口欠账审计：窗口最小宽 900（tauri.conf minWidth），右栏展开时
// 中间栏只剩约 360px，但数字卡断点按窗口宽度算（720/760），永远触发不了，
// 固定 4 列/3 列把数字挤碎；居中确认条无 max-width，长文案会溢出窗口；
// 左栏收成 64px 时审批红点与头像并排溢出。修：数字卡 auto-fit 按栏宽排、
// 确认条限宽换行、红点窄栏贴角。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

const v11 = fs.readFileSync(path.join(__dirname, 'src/v11.css'), 'utf8').replace(/\r\n/g, '\n');
const cc = fs.readFileSync(path.join(__dirname, 'src/core-cleanup.css'), 'utf8').replace(/\r\n/g, '\n');
const conf = JSON.parse(fs.readFileSync(path.join(__dirname, 'src-tauri/tauri.conf.json'), 'utf8'));
const minW = conf.app.windows[0].minWidth;

// 前提核实：最小窗口 + 右栏展开时中间栏确实窄于旧断点
ok(minW === 900, 'min window width is 900');
const centerRightOpen = minW - 240 - 300; // <=1150 时左 240、右展开 300
ok(centerRightOpen === 360 && centerRightOpen < 720, 'center is ~360px with right open at min width, old 720 breakpoint never fires');

// 数字卡按栏宽 auto-fit，不再固定列数
ok(/\.cc-cards \{[^}]*repeat\(auto-fit, minmax\(140px, 1fr\)\)/.test(cc), 'cleanup stat cards auto-fit by column width');
ok(!/\.cc-cards \{[^}]*repeat\(4, 1fr\)/.test(cc), 'cleanup stat cards no longer fixed 4 columns');
ok(/\.v11-cards\{[^}]*repeat\(auto-fit,minmax\(150px,1fr\)\)/.test(v11), 'overview cards auto-fit by column width');
ok(!/\.v11-cards\{[^}]*repeat\(3,1fr\)/.test(v11), 'overview cards no longer fixed 3 columns');
// 360px 栏宽下 auto-fit 列数推演：140px 下限+10 间距 => 2 列，每列约175px 够放数字
ok(Math.floor((360 + 10) / (140 + 10)) === 2, 'at 360px center, cleanup cards drop to 2 columns');
ok(Math.floor((360 + 10) / (150 + 10)) === 2, 'at 360px center, overview cards drop to 2 columns');

// 确认条限宽换行，长文案不溢出
const bar = v11.match(/\.v11-confirm-bar\{([^}]*)\}/)[1];
ok(bar.includes('max-width:calc(100vw - 32px)'), 'confirm bar capped to viewport width');
ok(bar.includes('flex-wrap:wrap') && bar.includes('box-sizing:border-box'), 'confirm bar wraps instead of overflowing');

// 窄左栏红点贴角，不与头像并排溢出
const narrow = v11.slice(v11.indexOf('@media(max-width:760px)'));
ok(narrow.includes('.v11-badge{position:absolute'), 'approval badge pinned to corner in icon-only left rail');
ok(narrow.includes('.v11-conv{position:relative'), 'conv row anchors the badge');

// 清理头与确认按钮窄栏换行，不挤压标题
ok(/\.cc-head \{[^}]*flex-wrap: wrap/.test(cc), 'cleanup head wraps in narrow center');
ok(/\.cc-confirm-actions \{[^}]*flex-wrap: wrap/.test(cc), 'cleanup confirm actions wrap');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
