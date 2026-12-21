// 界面六轮 G1/I4：dock 遮挡与窄屏——实测高度变量 + 单行横滚
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const css = read('src/design-system.css'), pref = read('src/preferences.js');
const r6 = css.slice(css.indexOf('第六轮'));
assert(r6.length > 300, 'round6 css present');

// 实测高度：ResizeObserver + resize + 语言切换都重测，写 --dock-h
assert(pref.includes("setProperty('--dock-h'"), 'measure writes --dock-h');
assert(pref.includes('new ResizeObserver(measure).observe(dock)'), 'ResizeObserver on dock');
assert(pref.includes("window.addEventListener('resize', measure)"), 'remeasure on resize');
assert(pref.includes('languagechange-ui'), 'remeasure on language change');

// 各滚动区与对话输入行按实测留白（此前对话页无留白、写死 124/148 不够）
for (const sel of ['.day-content,#settings-body,.library-body{padding-bottom:calc(var(--dock-h)',
  '#panel-sidebar{padding-bottom:calc(var(--dock-h)',
  '#chat-input-row{padding-bottom:calc(var(--dock-h)']) {
  assert(r6.includes(sel), 'dock-aware padding: ' + sel);
}
// 窄屏 dock 单行横滚，不再两行压内容；按钮不缩
assert(r6.includes('@media(max-width:900px)'), 'narrow breakpoint');
assert(r6.includes('#fab-dock{flex-wrap:nowrap;justify-content:flex-start;overflow-x:auto'), 'dock single-row scroll');
assert(r6.includes('#fab-dock>button{flex:none}'), 'dock buttons do not shrink');
console.log('test-ui-round6-dock ok');
