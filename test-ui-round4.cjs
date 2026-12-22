// 界面第四轮契约：dock 收全入口 / id 不碰撞 / 看板数据形状 / 语义色灰阶 / 设置折叠统一
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const css = read('src/design-system.css'), pref = read('src/preferences.js');

// 1) 全部 9 个悬浮入口（+手机同步口 ms-fab）进 dock（b8 此前屏外、b9r/op/b9 此前右侧重叠压内容）
for (const id of ['b5-fab','b6-fab','b7-fab','b8-fab','b9s-fab','b9-fab','b9r-fab','op-fab','ms-fab']) {
  assert(pref.includes(`'${id}'`), `dock collects ${id}`);
}
assert(pref.includes('dock.children.length >= 10'), 'dock mover waits for all 10 (incl cleaner)');
assert(css.includes('#fab-dock>button') && css.includes('flex-wrap:wrap'), 'dock unified + wraps narrow');

// 2) 沙箱与预算 id 不再碰撞（此前同为 b9-fab/b9-panel，任务沙箱永远挂不上）
const sandbox = read('src/block9-sandbox.js'), budget = read('src/block9-budget.js');
assert(sandbox.includes("b.id = 'b9s-fab'") && sandbox.includes("p.id = 'b9s-panel'"), 'sandbox own ids');
assert(!sandbox.includes("'b9-fab'") && !sandbox.includes("'b9-panel'"), 'sandbox no budget ids');
assert(budget.includes("button.id = 'b9-fab'"), 'budget keeps b9-fab');
assert(read('src/block9-sandbox.css').includes('#b9s-panel'), 'sandbox css follows ids');

// 3) 本体看板：cleaner candidates 是 {items} 不是数组（此前 cand not iterable 卡加载中）
const b5 = read('src/block5.js');
assert(b5.includes("cmd_list_cleaner_candidates'))?.items"), 'block5 unwraps items');

// 4) 黑白灰：语义色灰阶、状态点/风险标签无红绿黄
assert(css.includes('--danger:#111113') && css.includes('--ok:#111113'), 'semantic vars grayscale');
assert(css.includes('.tag-l3{background:#111113;color:#fff'), 'highest risk = black tag');
assert(css.includes('.dot-ok{background:#111113'), 'status dot black, not green');
const round4 = css.slice(css.indexOf('第四轮细节'));
assert(!/#(dc2626|059669|d97706|2563eb|b91c1c|b45309)/i.test(round4), 'no chromatic semantic colors in round4');

// 5) 设置折叠统一白卡 + 内层去卡中卡；窄屏侧栏全宽
assert(css.includes('#settings-body>details.panel-fold{'), 'settings folds are cards');
assert(css.includes('#settings-body>details.panel-fold .settings-section{'), 'no card-in-card');
assert(css.includes('@media(max-width:760px)') && css.includes('#panel-sidebar{width:auto!important'), 'narrow sidebar full width');
assert(css.includes('#library-stats{'), 'library stats in card');
console.log('ui-round4 ok');
