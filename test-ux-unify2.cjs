// UX 统一第二轮契约：dock 随语言 / 设置页无 emoji 图标 / 问候语标点 / Today 引导区真实数据
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const translations = eval(read('src/languages.js') + ';translations');
const locales = ['zh-CN','zh-TW','en','ja','ko','de','fr','es'];
// 与 preferences.js uiText 相同的取词逻辑
const uiText = (key, lang) => {
  const column = locales.indexOf(lang) - 1;
  const value = translations[key.trim()]?.[column];
  return value ? key.replace(key.trim(), () => value) : key;
};

// 1) dock 三入口 + 快捷入口 + side panel 描述：zh 显示中文、en 显示英文、其余语言有译文（非中文残留）
const dockKeys = ['零配置开始 · 认识我','认识我 · 清理看板','审批箱 · 任务区','夜间沉淀 · 成长','快捷入口','对话、任务进度与待确认事项'];
for (const key of dockKeys) {
  assert(translations[key], `missing translation: ${key}`);
  assert.strictEqual(uiText(key, 'zh-CN'), key, `zh keeps Chinese: ${key}`);
  const en = uiText(key, 'en');
  assert(!/[\u4e00-\u9fff]/.test(en), `en must not contain Chinese: ${key} -> ${en}`);
  for (const lang of locales.slice(1)) {
    assert(translations[key][locales.indexOf(lang) - 1], `${key} missing ${lang}`);
  }
}
// dock 文案确实接入语言切换：preferences 集中本地化 + languagechange-ui 监听
const pref = read('src/preferences.js');
assert(pref.includes("'b6-fab': '审批箱 · 任务区'") && pref.includes("'b7-fab': '夜间沉淀 · 成长'") && pref.includes('uiText(key)'), 'dock keys via uiText');
assert(pref.includes('零配置开始 · 认识我') && pref.includes('认识我 · 清理看板'), 'b5 both variants');
assert((pref.match(/languagechange-ui/g) || []).length >= 2, 'dock relabels on language change');
assert(pref.includes("uiText('快捷入口')"), 'dock aria-label localized');

// 2) 设置页无 emoji 图标残留；打开方式三图标为统一线性 SVG（同 viewBox/线宽）
const html = read('src/index.html');
const settings = html.slice(html.indexOf('id="view-settings"'), html.indexOf('<aside id="execution-overlay"'));
const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
assert(!emoji.test(settings), 'settings view must have no emoji: ' + (settings.match(emoji) || [])[0]);
const shellIcons = [...settings.matchAll(/<div class="shell-icon">(.*?)<\/div>/g)].map(m => m[1]);
assert.strictEqual(shellIcons.length, 3, 'three shell icons');
for (const icon of shellIcons) {
  assert(icon.includes('<svg class="ui-icon" viewBox="0 0 24 24"'), 'inline svg icon');
  assert(icon.includes('stroke="currentColor" stroke-width="1.8"'), 'unified stroke');
}
assert(!html.includes('>⚙</button>'), 'topbar gear is svg, not emoji glyph');

// 3) 问候语标点：各语言问候 + 后缀之间有标点分隔，英文不再 "Good evening Where..."
const suffix = translations['，从哪里开始？'];
assert(suffix[1].startsWith(', '), 'en suffix starts with comma: ' + suffix[1]);
for (const [greetKey] of [['晚上好'],['早上好'],['下午好']]) {
  const en = uiText(greetKey, 'en') + uiText('，从哪里开始？', 'en');
  assert(/, where shall we start\?$/.test(en), 'en greeting punctuation: ' + en);
  const zh = uiText(greetKey, 'zh-CN') + uiText('，从哪里开始？', 'zh-CN');
  assert(zh.includes('，从哪里开始？'), 'zh greeting punctuation: ' + zh);
}

// 4) Today 引导区：容器存在、读真实命令、空状态诚实文案、无硬编码数字冒充
const today = read('src/today.js');
assert(html.includes('id="day-guide"'), 'guide container in index');
assert(today.includes('renderGuide'), 'guide rendered');
assert(today.includes("invoke('cmd_list_cleaner_candidates')"), 'cleaner real data');
assert(today.includes('cmd_get_pending_approvals') && today.includes('cmd_list_connector_configs'), 'approvals/connectors real data');
for (const key of ['从这里接着做','待你拍板','没有待拍板事项','连接邮箱和日历','还没有连接邮箱和日历','AI 智能清理 Agent 产生的垃圾','还没有扫描结果，先扫一遍看看','连接文件夹建本体']) {
  assert(translations[key], `guide string translated: ${key}`);
  assert(today.includes(`uiText('${key}')`), `guide string via uiText: ${key}`);
}
const css = read('src/design-system.css');
assert(css.includes('.guide-grid') && css.includes('.ui-icon'), 'guide + icon styles in design system');
console.log('ux-unify2 ok');
