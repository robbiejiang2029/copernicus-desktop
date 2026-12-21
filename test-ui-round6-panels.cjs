// 界面六轮 G3/C2：dock 9 面板 + token 区文案全部走 T()/uiText，词典 7 语言齐全；
// 切语言时面板外壳重建、打开着的面板重渲染；对话页动态批准/拒绝/移除走 uiText。
const fs = require('fs'), assert = require('assert'), vm = require('vm');
const read = f => fs.readFileSync(f, 'utf8');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(read('src/languages.js') + ';this.translations = translations;', ctx);
const translations = ctx.translations;

const panels = ['block5', 'block6', 'block7', 'block8', 'block9-budget',
  'block9-remote', 'block9-sandbox', 'ontology-port', 'mobile-sync', 'token-meter'];
let checked = 0;
for (const name of panels) {
  const src = read(`src/${name}.js`);
  for (const m of src.matchAll(/(?:T|uiText)\('([^']*[一-鿿][^']*)'\)/g)) {
    const key = m[1];
    assert(translations[key], `${name}: missing translation for ${key}`);
    assert.strictEqual(translations[key].length, 7, `${name}: ${key} needs 7 languages`);
    checked++;
  }
  if (name !== 'token-meter') {
    assert(src.includes('languagechange-ui'), `${name}: re-renders on language change`);
    assert(src.includes('shell'), `${name}: shell rebuilds in current language`);
  }
}
assert(checked > 300, `panel keys checked: ${checked}`);

// 常量文案（渲染时 T(n)）：沙箱/远端未接通清单、档位、选择题、手机来源标签
for (const key of ['只读', '授权目录内', '完全访问', '常用 Agent 工具', '随手记', '通讯录',
  '网络传输未接通：局域网直连与云中继都还没接，消息出不了本机',
  '操作系统级沙箱未接通：Windows AppContainer / Job Object、macOS sandbox 都还没接，本地进程仍以你的账号权限运行']) {
  assert(translations[key] && translations[key].length === 7, `constant translated: ${key}`);
}

// C2：对话页动态按钮不再写死中文
const html = read('src/index.html');
assert(html.includes("✓ ${esc(uiText('批准'))}"), 'approve button i18n');
assert(html.includes("✕ ${esc(uiText('拒绝'))}"), 'reject button i18n');
assert(!html.includes('>移除</button>'), 'remove button i18n');
assert.strictEqual(translations['批准'][1], 'Approve', 'Approve capitalized');
assert.strictEqual(translations['拒绝'][1], 'Reject', 'Reject capitalized');
// L3/I1 快修：chips 大小写与「人物」错译
assert.strictEqual(translations['组织'][1], 'Organizations');
assert.strictEqual(translations['事件'][1], 'Events');
assert.strictEqual(translations['文档'][1], 'Documents');
assert.strictEqual(translations['人物'][2], '人', '人物 ja not キャラクター');
console.log(`test-ui-round6-panels ok (${checked} keys)`);
// 前导空格片段键：uiText 必须精确键优先，否则 trim 后查不到漏译（截图抓到）
assert(read('src/preferences.js').includes('translations[key]?.[column]'), 'uiText exact key first');
