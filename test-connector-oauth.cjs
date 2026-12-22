const fs = require('fs');
const assert = require('assert');
const crypto = require('crypto');
const oauth = require('./src/connector-oauth.js');
const presets = require('./src/connector-presets.js');
const {
  PROVIDERS, buildAuthorizeUrl, parseCallback, buildTokenExchangeRequest,
  createPkcePair, redactSecrets, connectionStatus, renderConnectorOAuthHtml,
  normalizeGmailMessage, normalizeCalendarEvent, normalizeDingtalkItem, normalizeWpsDocument,
  connectAction, authorizationPlan, createAuthorizationAttempt, advanceAuthorizationAttempt,
  parseTokenResponse, buildRefreshTokenRequest, buildRevokeRequest,
  parseOneLineCode, decideSyncMode, buildSyncRequest, parseSyncPage, mergeSyncItems,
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

  // --- 点选授权闸门：三件不齐不许给可点按钮、不画假步骤 ---
  for (const id of Object.keys(PROVIDERS)) {
    assert.strictEqual(connectAction(id, {}).enabled, false, id);
    assert.strictEqual(connectAction(id, { clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback' }).enabled,
      false, id + ' 回调承接未落地时仍不许开放连接');
    const plan = authorizationPlan(id, {});
    assert.strictEqual(plan.enabled, false);
    assert.deepStrictEqual(plan.steps, [], id + ' 未接通不画假步骤');
    assert(plan.blockers.length >= 2);
  }
  const readyCfg = { clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback', executionReady: true };
  assert.strictEqual(connectAction('gmail', readyCfg).enabled, true);
  assert(authorizationPlan('gmail', readyCfg).steps.every((st) => st.actor === 'user' || st.actor === 'system'));

  // --- 授权尝试状态机：过期/重复 code/未打开先回调全拒绝 ---
  assert.strictEqual(createAuthorizationAttempt('gmail', {}).status, 'not_connected');
  const created = createAuthorizationAttempt('gmail',
    { ...readyCfg, state: 'st-1', codeChallenge: 'ch-1', now: 1000 });
  assert(created.ok && created.attempt.status === 'prepared');
  assert.strictEqual(advanceAuthorizationAttempt(created.attempt,
    { type: 'callback', callbackUrl: 'http://127.0.0.1:8765/callback?code=x&state=st-1' }, 2000).ok,
    false, '未打开授权页的回调必须拒绝');
  const opened = advanceAuthorizationAttempt(created.attempt, { type: 'opened' }, 2000).attempt;
  const got = advanceAuthorizationAttempt(opened,
    { type: 'callback', callbackUrl: 'http://127.0.0.1:8765/callback?code=x&state=st-1' }, 3000);
  assert(got.ok && got.code === 'x' && got.attempt.status === 'code_received');
  assert.strictEqual(advanceAuthorizationAttempt(got.attempt, { type: 'exchanged' }, 4000).attempt.status, 'exchanged');
  assert.strictEqual(advanceAuthorizationAttempt(opened, { type: 'opened' }, 1000 + 11 * 60 * 1000).attempt.status,
    'expired', '超过 10 分钟的授权尝试必须过期');
  // 钉钉回调参数是 authCode
  assert.strictEqual(parseCallback('dingtalk',
    'https://example.com/cb?authCode=dc-1&state=s9', 's9').code, 'dc-1');

  // --- 增量授权：Google 追加 scope，非 Google 如实拒绝 ---
  const inc = buildAuthorizeUrl('google_calendar', {
    clientId: 'c', redirectUri: 'http://127.0.0.1:8765/callback', state: 's', codeChallenge: 'ch',
    additionalScopes: ['https://www.googleapis.com/auth/gmail.readonly'], includeGrantedScopes: true,
  });
  assert(inc.ok && inc.url.includes('include_granted_scopes=true'));
  assert.strictEqual(new URL(inc.url).searchParams.get('scope'),
    'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.readonly');
  assert.strictEqual(buildAuthorizeUrl('dingtalk', {
    clientId: 'c', redirectUri: 'https://example.com/cb', state: 's', additionalScopes: ['x'],
  }).ok, false);

  // --- token 响应只报元数据，原文永不回传 ---
  const tok = parseTokenResponse('gmail',
    { access_token: 'at-secret', refresh_token: 'rt-secret', expires_in: 3600, scope: 's' }, 0);
  assert(tok.ok && tok.hasRefreshToken && tok.expiresAt === 3600000);
  assert(!JSON.stringify(tok).includes('at-secret') && !JSON.stringify(tok).includes('rt-secret'));
  assert(parseTokenResponse('gmail', { access_token: 'a', expires_in: 10 }, 0).refreshWarning.includes('重新点选授权'));
  assert(parseTokenResponse('wps_docs', { error: 'invalid_grant', error_description: 'code expired' }).error.includes('code expired'));
  assert.strictEqual(parseTokenResponse('dingtalk', { accessToken: 'a', refreshToken: 'r', expireIn: 7200 }, 0).expiresAt, 7200000);

  // --- 刷新/撤销：钉钉 JSON、Google form、WPS/钉钉无撤销端点如实说 ---
  assert(buildRefreshTokenRequest('gmail', { clientId: 'c', refreshToken: 'r' }).request.body.includes('grant_type=refresh_token'));
  assert.strictEqual(JSON.parse(buildRefreshTokenRequest('dingtalk',
    { clientId: 'c', clientSecret: 's', refreshToken: 'r' }).request.body).grantType, 'refresh_token');
  assert(buildRefreshTokenRequest('gmail', { clientId: 'c' }).error.includes('重新点选授权'));
  assert(buildRevokeRequest('gmail', { token: 't' }).request.url.includes('/revoke'));
  const noRevoke = buildRevokeRequest('wps_docs', { token: 't' });
  assert(noRevoke.ok === false && noRevoke.unsupported === true && noRevoke.error.includes('后台解除授权'));

  // --- 一段码：两段/单令牌都拆，OAuth 家拒绝粘密钥，预览打码 ---
  const feishu = parseOneLineCode('feishu', 'cli_abc:secret-xyz');
  assert(feishu.ok && feishu.account === 'cli_abc' && feishu.secret === 'secret-xyz');
  assert(!feishu.preview.secret.includes('secret-xyz'));
  const todoist = parseOneLineCode('todoist', '  tok-123456  ');
  assert(todoist.ok && todoist.account === null && todoist.secret === 'tok-123456', '单令牌一段码必须能拆');
  assert(parseOneLineCode('linear', 'not-a-key').warning.includes('lin_api_'));
  assert.strictEqual(parseOneLineCode('linear', 'lin_api_abc').warning, null);
  assert.strictEqual(parseOneLineCode('feishu', 'only-one').ok, false);
  assert.strictEqual(parseOneLineCode('todoist', 'a:b').ok, false, '单令牌粘了两段不猜');
  assert(parseOneLineCode('todoist', 'https://todoist.com/app').error.includes('链接不是一段码'));
  for (const id of Object.keys(PROVIDERS)) {
    const r = parseOneLineCode(id, 'whatever:secret');
    assert.strictEqual(r.ok, false, id + ' OAuth 家不接受一段码');
    assert(r.error.includes('尚未接通'), id);
  }

  // --- 同步增量：游标模式/过期回全量/401 刷新/403 管理员/429 退避 ---
  assert.strictEqual(decideSyncMode('gmail', {}).mode, 'full');
  assert.strictEqual(decideSyncMode('gmail', { cursor: '123' }).mode, 'incremental');
  assert.strictEqual(decideSyncMode('gmail', { cursor: '123', httpStatus: 404 }).mode, 'full_resync');
  assert.strictEqual(decideSyncMode('google_calendar', { cursor: 't', httpStatus: 410 }).mode, 'full_resync');
  assert.strictEqual(decideSyncMode('gmail', { httpStatus: 401 }).mode, 'reauth_refresh');
  assert(decideSyncMode('dingtalk', { httpStatus: 403 }).reason.includes('管理员'));
  assert.strictEqual(decideSyncMode('gmail', { httpStatus: 429, retryAfterSec: 99999 }).retryAfterSec, 3600);
  const gSync = buildSyncRequest('gmail', { cursor: '123' });
  assert(gSync.request.url.endsWith('/history') && gSync.request.params.startHistoryId === '123');
  assert(buildSyncRequest('gmail', {}).request.url.endsWith('/messages'));
  assert.strictEqual(buildSyncRequest('google_calendar', { cursor: 'tok' }).request.params.syncToken, 'tok');
  const dingSync = buildSyncRequest('dingtalk', { cursor: '1' });
  assert.strictEqual(dingSync.request, null, '钉钉接口未核实不编造 URL');
  assert(dingSync.note.includes('不编造链接'));

  // --- 同步页解析 + 增量合并：墓碑删除、新版覆盖、无 id 跳过计数 ---
  const hist = parseSyncPage('gmail', { historyId: '200', history: [
    { messagesAdded: [{ message: { id: 'm2' } }], messagesDeleted: [{ message: { id: 'm1' } }] }] });
  assert.deepStrictEqual(hist.addedIds, ['m2']);
  assert.deepStrictEqual(hist.deletedIds, ['m1']);
  assert.strictEqual(hist.nextCursor, '200');
  const calPage = parseSyncPage('google_calendar', { nextSyncToken: 'sync-2', items: [
    { id: 'e1', summary: '评审', status: 'confirmed', start: { dateTime: '2026-12-23T10:00:00+08:00' } },
    { id: 'e2', summary: '取消的会', status: 'cancelled', start: { dateTime: '2026-12-23T12:00:00+08:00' } }] });
  assert.strictEqual(calPage.nextCursor, 'sync-2');
  assert.deepStrictEqual(calPage.tombstoneIds, ['e2']);
  const merged = mergeSyncItems(
    [{ source: 'google_calendar', sourceId: 'e1', title: '旧' },
     { source: 'google_calendar', sourceId: 'e2', title: '将被删' }],
    [...calPage.items, { source: 'google_calendar', sourceId: null, title: '无 id' }],
    calPage.tombstoneIds);
  assert.strictEqual(merged.updated, 1);
  assert.strictEqual(merged.removed, 1);
  assert.strictEqual(merged.skippedNoId, 1);
  assert.strictEqual(merged.items.find((i) => i.sourceId === 'e1').title, '评审');

  // --- 静态检查：index 一段码已接统一解析（单令牌不再毫无反应）---
  const indexHtml = fs.readFileSync('src/index.html', 'utf8');
  assert(indexHtml.includes('lib.parseOneLineCode(provider, raw)'), 'index 未接统一一段码解析');
  assert(indexHtml.includes("parseChannelPaste(event.target.value, provider)"), '一段码未传 provider');

  console.log('test-connector-oauth ok');
})().catch((e) => { console.error(e); process.exit(1); });
