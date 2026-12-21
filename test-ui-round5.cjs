// 界面第五轮契约：空状态下一步 / dock 五入口 i18n / 字号下限 / 对话空屏引导 / 窄屏顶栏均分
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const css = read('src/design-system.css'), html = read('src/index.html'), lang = read('src/languages.js');
const round5 = css.slice(css.indexOf('第五轮'));
assert(round5.length > 500, 'round5 css present');

// 1) 空状态：去「—」、虚线卡、13px muted（对比度）
assert(round5.includes('.empty-state::before{content:none}'), 'empty dash removed');
assert(round5.includes('border:1px dashed var(--border2)'), 'empty dashed card');
assert(!/#(dc2626|059669|d97706|2563eb)/i.test(round5), 'no chromatic colors in round5');

// 2) 空状态文案说人话+下一步，且走 uiText（此前审计/审批/关系/匹配是写死中文）
for (const s of ['还没有草稿。在对话里让管家', '还没有操作记录。管家替你做过的事',
  '没有等你确认的事。需要你拍板时', '还没有跨空间共享。生活和工作资料默认分开',
  '还没有排除过任何资料', '还没有整理出资料之间的关系', '没找到匹配的资料。换个说法再搜']) {
  assert(html.includes(`uiText('${s}`), `empty next-step: ${s}`);
  assert(lang.includes(`"${s}`), `translated: ${s}`);
}
assert(!html.includes("'<div class=\"empty-state\">暂无审计记录</div>'"), 'audit empty not hardcoded zh');
assert(!html.includes("'<div class=\"empty-state\">无待审批事项</div>'"), 'approval empty not hardcoded zh');

// 3) dock 五个入口补 i18n：uiText 标签 + 切语言刷新（此前英文界面仍显示中文）
const fabs = [['src/block8.js', '秘书发送'], ['src/block9-sandbox.js', '任务沙箱'],
  ['src/block9-budget.js', '预算计量'], ['src/block9-remote.js', '远端设备'],
  ['src/ontology-port.js', '本体导出 · 职业模板']];
for (const [f, label] of fabs) {
  const js = read(f);
  assert(js.includes(`uiText('${label}')`), `${f} fab i18n`);
  assert(js.includes("addEventListener('languagechange-ui'"), `${f} fab relabels on language change`);
  assert(lang.includes(`"${label}":`), `${label} in languages`);
}

// 4) 对话空屏引导：静态文案可翻译，有消息自动隐藏
assert(html.includes('id="chat-empty"') && html.includes('想让管家帮你做什么？'), 'chat empty guide');
assert(round5.includes('#panel-chat:has(#chat-messages .msg) #chat-empty{display:none}'), 'guide hides once chatting');
assert(lang.includes('"想让管家帮你做什么？"'), 'chat guide translated');

// 5) 字号下限 / 窄屏顶栏均分 / 空统计条不留白药丸 / 减少动态
assert(round5.includes('[style*="font-size:11px"]{font-size:12.5px!important}'), 'inline 11px floor');
assert(round5.includes('[style*="font-size:10px"]{font-size:12px!important}'), 'inline 10px floor');
assert(round5.includes('#topbar .mode-pill button{flex:1'), 'narrow topbar even thirds');
assert(round5.includes('#library-stats:empty{display:none}'), 'empty stats bar hidden');
assert(round5.includes('@media(prefers-reduced-motion:reduce)'), 'reduced motion');
assert(round5.includes('#fab-dock>button{min-height:36px}'), 'dock touch target');
console.log('ui-round5 ok');
