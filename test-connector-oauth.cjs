const fs = require('fs');
const assert = require('assert');
const crypto = require('crypto');
const oauth = require('./src/connector-oauth.js');
const presets = require('./src/connector-presets.js');
const {
  PROVIDERS, buildAuthorizeUrl, parseCallback, buildTokenExchangeRequest,
  createPkcePair, redactSecrets, connectionStatus, renderConnectorOAuthHtml,
  normalizeGmailMessage, normalizeCalendarEvent, normalizeDingtalkItem, normalizeWpsDocument,
} = oauth;

// --- 四家齐全，状态一律未接通，预设仍是 planned（不许偷偷翻状态）---
assert.deepStrictEqual(Object.keys(PROVIDERS).sort(),
  ['dingtalk', 'gmail', 'google_calendar', 'wps_docs']);
for (const provider of Object.values(PROVIDERS)) {
  assert.strictEqual(provider.status, 'not_connected', provider.id);
  assert(provider.blockers.length >= 2, provider.id + ' 必须写清卡在哪');
  assert.strictEqual(presets.get(provider.presetId, 'zh-CN').status, 'planned',
    provider.id + ' 预设状态必须仍是 planned');
}
// 最小权限：Gmail 只读，不许全量邮箱权限
assert.deepStrictEqual(PROVIDERS.gmail.scopes, ['https://www.googleapis.com/auth/gmail.readonly']);
assert(!JSON.stringify(PROVIDERS).includes('https://mail.google.com/'));

// --- 没注册应用（无 client_id）：不拼假链接，如实说尚未接通 ---
for (const id of Object.keys(PROVIDERS)) {
  const r = buildAuthorizeUrl(id, { redirectUri: 'http://127.0.0.1:8765/callback', state: 's' });
  assert.strictEqual(r.ok, false, id);
  assert(r.error.includes('尚未接通'), id + ' 报错必须说清未接通：' + r.error);
}

// --- Gmail 授权链接：PKCE + offline + 只读 scope + 回环回调 ---
const gmail = buildAuthorizeUrl('gmail', {
  clientId: 'test-client', redirectUri: 'http://127.0.0.1:8765/callback',
  state: 'state-1', codeChallenge: 'challenge-1',
});
assert(gmail.ok, gmail.error);
const gUrl = new URL(gmail.url);
assert.strictEqual(gUrl.origin + gUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
assert.strictEqual(gUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
assert.strictEqual(gUrl.searchParams.get('code_challenge_method'), 'S256');
assert.strictEqual(gUrl.searchParams.get('access_type'), 'offline');
assert.strictEqual(gUrl.searchParams.get('state'), 'state-1');
// Google 回调不许公网 https 冒充桌面回环；缺 PKCE/state 明确报错
assert.strictEqual(buildAuthorizeUrl('gmail', {
  clientId: 'c', redirectUri: 'https://example.com/cb', state: 's', codeChallenge: 'x',
}).ok, false);
assert(buildAuthorizeUrl('gmail', {
  clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback', state: 's',
}).error.includes('PKCE'));
assert(buildAuthorizeUrl('gmail', {
  clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback', codeChallenge: 'x',
}).error.includes('state'));

// --- 钉钉 / WPS：https 回调强制，scope 分隔符各按各家 ---
const ding = buildAuthorizeUrl('dingtalk', {
  clientId: 'ding-app', redirectUri: 'https://example.com/dingtalk/callback', state: 's2',
});
assert(ding.ok && ding.url.startsWith('https://login.dingtalk.com/oauth2/auth?'), ding.error);
assert.strictEqual(new URL(ding.url).searchParams.get('scope'), 'openid');
assert.strictEqual(buildAuthorizeUrl('dingtalk', {
  clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback', state: 's',
}).ok, false, '钉钉回调必须是登记过的 https');
const wps = buildAuthorizeUrl('wps_docs', {
  clientId: 'AK-test', redirectUri: 'https://example.com/wps/callback', state: 's3',
});
assert(wps.ok && wps.url.startsWith('https://openapi.wps.cn/oauth2/auth?'), wps.error);
assert.strictEqual(new URL(wps.url).searchParams.get('scope'), 'kso.user_base.read');

// --- 回调解析：state 对不上拒绝，平台 error 如实带回 ---
assert.deepStrictEqual(
  parseCallback('gmail', 'http://127.0.0.1:8765/callback?code=abc&state=s1', 's1'),
  { ok: true, code: 'abc', state: 's1' });
assert(parseCallback('gmail', 'http://127.0.0.1:8765/callback?code=abc&state=evil', 's1')
  .error.includes('state'));
assert(parseCallback('gmail', 'http://127.0.0.1:8765/callback?error=access_denied&state=s1', 's1')
  .error.includes('access_denied'));
assert(parseCallback('gmail', 'http://127.0.0.1:8765/callback?state=s1', 's1').ok === false);

// --- 换 token 请求规格：Google/WPS form，钉钉 JSON；只描述不发送 ---
const gToken = buildTokenExchangeRequest('gmail', {
  clientId: 'c', code: 'abc', redirectUri: 'http://127.0.0.1:8765/callback', codeVerifier: 'v1',
});
assert(gToken.ok);
assert.strictEqual(gToken.request.url, 'https://oauth2.googleapis.com/token');
assert(gToken.request.body.includes('grant_type=authorization_code'));
assert(gToken.request.body.includes('code_verifier=v1'));
assert(buildTokenExchangeRequest('gmail', {
  clientId: 'c', code: 'abc', redirectUri: 'http://127.0.0.1:8765/callback',
}).error.includes('code_verifier'));
const dToken = buildTokenExchangeRequest('dingtalk', {
  clientId: 'c', clientSecret: 'secret-x', code: 'abc', redirectUri: 'https://example.com/cb',
});
assert(dToken.ok);
assert.strictEqual(dToken.request.headers['Content-Type'], 'application/json');
assert.strictEqual(JSON.parse(dToken.request.body).grantType, 'authorization_code');
assert.strictEqual(buildTokenExchangeRequest('dingtalk', {
  clientId: 'c', code: 'abc', redirectUri: 'https://example.com/cb',
}).ok, false, '钉钉没 secret 不能换 token');

// --- PKCE 真算：challenge 必须是 verifier 的 SHA-256 base64url ---
(async () => {
  const pair = await createPkcePair(
    (n) => crypto.randomBytes(n),
    async (verifier) => new Uint8Array(crypto.createHash('sha256').update(verifier).digest()));
  assert(pair.ok);
  const expected = crypto.createHash('sha256').update(pair.codeVerifier).digest('base64url');
  assert.strictEqual(pair.codeChallenge, expected);
  assert.strictEqual(pair.method, 'S256');

  // --- 密钥脱敏 ---
  const redacted = redactSecrets('client_secret=abc123 access_token: xyz Bearer tok-1 code_verifier=v');
  assert(!redacted.includes('abc123') && !redacted.includes('xyz') && !redacted.includes('tok-1'));

  // --- 连接状态：填了 client_id 也不算连上 ---
  assert.strictEqual(connectionStatus('gmail', null).status, 'not_connected');
  assert.strictEqual(connectionStatus('gmail', { clientId: 'c' }).status, 'not_connected');
  assert.strictEqual(connectionStatus('gmail',
    { clientId: 'c', hasCredential: true, lastSyncAt: '2026-12-22' }).status, 'connected');

  // --- 数据归一：缺字段标 missing，不编造 ---
  const mail = normalizeGmailMessage({
    id: 'm1', threadId: 't1', snippet: 'hi', labelIds: ['INBOX'],
    payload: { headers: [{ name: 'Subject', value: '周报' }, { name: 'From', value: 'a@example.com' }] },
  });
  assert.strictEqual(mail.subject, '周报');
  assert.deepStrictEqual(mail.missing, []);
  assert(normalizeGmailMessage({}).missing.includes('subject'));
  const event = normalizeCalendarEvent({
    id: 'e1', summary: '评审', status: 'cancelled',
    start: { dateTime: '2026-12-23T10:00:00+08:00', timeZone: 'Asia/Shanghai' },
    end: { dateTime: '2026-12-23T11:00:00+08:00' },
  });
  assert.strictEqual(event.status, 'cancelled', '取消状态如实保留');
  assert.strictEqual(event.allDay, false);
  assert.strictEqual(normalizeCalendarEvent({ start: { date: '2026-12-23' } }).allDay, true);
  assert.strictEqual(normalizeDingtalkItem({ processInstanceId: 'p1', title: '请假审批' }).sourceId, 'p1');
  assert.strictEqual(normalizeWpsDocument({ fileId: 'f1', name: '预算表', version: 3 }).version, 3);

  // --- 渲染：四家都标尚未接通，没有假连接按钮 ---
  const html = renderConnectorOAuthHtml();
  for (const name of ['Gmail', 'Google 日历', '钉钉', '金山文档（WPS）']) {
    assert(html.includes(name), '渲染缺 ' + name);
  }
  assert.strictEqual((html.match(/尚未接通/g) || []).length >= 4, true);
  assert(!html.includes('<button'), '未接通不许给假连接按钮');
  assert(!html.includes('已连接'), '不许冒充已连接');

  // --- 静态检查：规格文档与骨架文件齐全，加载器已挂 ---
  assert(fs.existsSync('docs/连接器OAuth接入规格-2026-12-22.md'), '缺接入规格文档');
  const prefs = fs.readFileSync('src/preferences.js', 'utf8');
  assert(prefs.includes("'connector-oauth'") && prefs.includes("'token-meter'"), '加载器未挂');
  console.log('test-connector-oauth ok');
})().catch((e) => { console.error(e); process.exit(1); });
