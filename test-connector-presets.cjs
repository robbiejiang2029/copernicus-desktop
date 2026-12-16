const assert = require('node:assert/strict');
const catalog = require('./src/connector-presets.js');

const expectedLocales = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'fr', 'es'];
const expectedIds = [
  'local_ics', 'local_eml', 'feishu', 'wecom', 'personal_wechat',
  'google_workspace', 'gmail', 'google_calendar', 'slack', 'microsoft_365',
  'outlook', 'microsoft_teams', 'notion', 'zoom'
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

console.log('Localized connector preset catalog passed');
