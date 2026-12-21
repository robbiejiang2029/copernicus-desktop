const assert = require('node:assert/strict');
const fs = require('node:fs');
const catalog = require('./src/connector-presets.js');

const expectedLocales = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'fr', 'es'];
const expectedIds = [
  'local_ics', 'local_eml', 'feishu', 'wecom', 'personal_wechat',
  'google_workspace', 'gmail', 'google_calendar', 'slack', 'microsoft_365',
  'outlook', 'microsoft_teams', 'notion', 'zoom',
  'figma', 'todoist', 'linear', 'dropbox',
  'dingtalk', 'tencent_docs', 'wps_docs', 'tencent_meeting',
  'ticktick', 'netease_mail', 'qq_mail'
];

assert.deepEqual(catalog.localeCodes, expectedLocales);
assert.deepEqual(catalog.presets.map(item => item.id), expectedIds);
assert.equal(new Set(expectedIds).size, expectedIds.length);

for (const preset of catalog.presets) {
  assert.ok(preset.category);
  assert.ok(['available', 'authentication_ready', 'planned', 'limited'].includes(preset.status));
  assert.ok(['local_folder', 'app_credentials', 'oauth', 'user_controlled'].includes(preset.configMode));
  for (const locale of expectedLocales) {
    assert.equal(typeof preset.name[locale], 'string', `${preset.id} name ${locale}`);
    assert.ok(preset.name[locale].trim(), `${preset.id} name ${locale} is empty`);
    assert.equal(typeof preset.description[locale], 'string', `${preset.id} description ${locale}`);
    assert.ok(preset.description[locale].trim(), `${preset.id} description ${locale} is empty`);
    const localized = catalog.get(preset.id, locale);
    assert.equal(localized.name, preset.name[locale]);
    assert.equal(localized.description, preset.description[locale]);
  }
}

assert.equal(catalog.get('missing', 'en'), null);
assert.equal(catalog.normalizeLocale('en-US'), 'en');
assert.equal(catalog.normalizeLocale('unknown'), 'zh-CN');
assert.equal(catalog.get('personal_wechat', 'en').status, 'limited');
assert.equal(catalog.get('local_ics', 'de').status, 'available');

// 国产生态扩展防回潮（2026-12-18，国内主流生态公开目录清单）：
// ① 七个国产预设全部在目录中，分类归属 china_collaboration；
// ② 本版无执行路径，全部 planned（如实「正在接入」，不冒充可接——哲学⑪）；
// ③ 前端只对 available/authentication_ready 渲染「配置」按钮——planned 卡不画假入口，
//    说明卡步骤区按 PRESET_CREDENTIAL_STEPS 匹配不到即隐藏（防回潮：新增 planned 预设
//    不得悄悄获得执行路径）。
const chinaIds = ['dingtalk', 'tencent_docs', 'wps_docs', 'tencent_meeting', 'ticktick', 'netease_mail', 'qq_mail'];
for (const id of chinaIds) {
  const preset = catalog.presets.find(item => item.id === id);
  assert.ok(preset, `国产预设 ${id} 必须在目录中`);
  assert.equal(preset.status, 'planned', `${id} 本版无执行路径，必须保持 planned`);
  assert.equal(preset.status, ['todoist','linear'].includes(id) ? 'authentication_ready' : 'planned', `${id} 状态须与真实执行路径一致`);
  for (const locale of expectedLocales) {
    assert.ok(preset.name[locale] && preset.name[locale].trim(), `${id} name ${locale} 非空`);
    assert.ok(preset.description[locale] && preset.description[locale].trim(), `${id} description ${locale} 非空`);
  }
}

// 全球生态扩展第二批防回潮（2026-12-18，全球主流生态的公开目录清单）：
// ① 四个全球预设（Figma/Todoist/Linear/Dropbox）全部在目录中，分类归属正确；
// ② 本版无执行路径，全部 planned（如实「正在接入」，不冒充可接——哲学⑪）；
// ③ 八语言文案齐全（通用 for 循环已覆盖，此处再断言分类归属防漂移）。
const globalBatch2 = [
  ['figma', 'global_collaboration'],
  ['todoist', 'global_productivity'],
  ['linear', 'global_collaboration'],
  ['dropbox', 'global_documents']
];
for (const [id, category] of globalBatch2) {
  const preset = catalog.presets.find(item => item.id === id);
  assert.ok(preset, `全球预设 ${id} 必须在目录中`);
  assert.equal(preset.category, category, `${id} category`);
  // 第四块：Todoist/Linear 已真接入，其余仍 planned 不冒充
  assert.equal(preset.status, ['todoist','linear'].includes(id) ? 'authentication_ready' : 'planned', `${id} 状态须与真实执行路径一致`);
  for (const locale of expectedLocales) {
    assert.ok(preset.name[locale] && preset.name[locale].trim(), `${id} name ${locale} 非空`);
    assert.ok(preset.description[locale] && preset.description[locale].trim(), `${id} description ${locale} 非空`);
  }
}

const html = fs.readFileSync('src/index.html', 'utf8');
assert.ok(
  html.includes("preset.status === 'available' || preset.status === 'authentication_ready'"),
  '预设「配置」按钮仅对可用/可配认证状态渲染（planned 不画假入口）'
);
assert.ok(
  html.includes("PRESET_CREDENTIAL_STEPS[preset.configMode === 'local_folder' ? 'local_folder' : preset.id]"),
  '说明卡步骤按预设匹配，未登记的 planned 预设不显示伪造步骤'
);

console.log('Localized connector preset catalog passed');
