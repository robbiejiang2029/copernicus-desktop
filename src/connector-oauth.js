// 连接器扩面骨架（2026-12-22，本地准备，未接通）：
// Gmail / Google 日历 / 钉钉 / 金山文档（WPS）的 OAuth 接入规格与纯函数骨架。
//
// 诚实边界（不要改口径）：
// - 四家目前都没有哥白尼自己的 OAuth 应用注册（无 client_id），也没有
//   回调承接、换 token、存凭证、拉数据的执行路径。所以状态一律
//   not_connected，界面文案写「尚未接通」，不画假步骤、不假装能连。
// - 本文件只做可离线验证的准备工作：授权链接怎么拼、回调怎么验、
//   换 token 的请求长什么样、拉回来的数据怎么归一。真正联网执行
//   必须等应用注册 + Rust 侧回调监听 + 系统凭证库落地后再接，
//   规格见 docs/连接器OAuth接入规格-2026-12-22.md。
// - client_secret / access_token / refresh_token / code 永不进日志、
//   不进前端持久化；redactSecrets 是给日志与报错兜底的。
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CopernicusConnectorOAuth = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // 每家的接入规格。redirectRule 决定回调地址校验口径：
  // - loopback：桌面应用走 http://127.0.0.1:<随机端口>/callback（Google 桌面型应用支持）
  // - https：必须在开放平台后台预先登记的 https 回调（钉钉 / WPS）
  const PROVIDERS = Object.freeze({
    gmail: Object.freeze({
      id: 'gmail',
      presetId: 'gmail',
      name: 'Gmail',
      status: 'not_connected',
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      revokeUrl: 'https://oauth2.googleapis.com/revoke',
      // 只读最小权限；不要申请 https://mail.google.com/ 全量权限。
      scopes: Object.freeze(['https://www.googleapis.com/auth/gmail.readonly']),
      scopeSeparator: ' ',
      pkce: true,
      redirectRule: 'loopback',
      extraAuthorizeParams: Object.freeze({ access_type: 'offline', prompt: 'consent' }),
      tokenExchange: 'form', // application/x-www-form-urlencoded
      blockers: Object.freeze([
        '哥白尼的 Google OAuth 桌面应用还没注册（无 client_id）',
        'Gmail 只读属于受限权限，面向公众发布前要过 Google 安全评估',
        '本机回调监听与凭证存系统凭证库还没落地',
      ]),
    }),
    google_calendar: Object.freeze({
      id: 'google_calendar',
      presetId: 'google_calendar',
      name: 'Google 日历',
      status: 'not_connected',
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      revokeUrl: 'https://oauth2.googleapis.com/revoke',
      scopes: Object.freeze(['https://www.googleapis.com/auth/calendar.readonly']),
      scopeSeparator: ' ',
      pkce: true,
      redirectRule: 'loopback',
      extraAuthorizeParams: Object.freeze({ access_type: 'offline', prompt: 'consent' }),
      tokenExchange: 'form',
      blockers: Object.freeze([
        '哥白尼的 Google OAuth 桌面应用还没注册（无 client_id，与 Gmail 共用一个应用）',
        '本机回调监听与凭证存系统凭证库还没落地',
      ]),
    }),
    dingtalk: Object.freeze({
      id: 'dingtalk',
      presetId: 'dingtalk',
      name: '钉钉',
      status: 'not_connected',
      authorizeUrl: 'https://login.dingtalk.com/oauth2/auth',
      // 钉钉换用户 token 是 JSON body，不是标准 form。
      tokenUrl: 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken',
      revokeUrl: null,
      scopes: Object.freeze(['openid']),
      scopeSeparator: ' ',
      pkce: false, // 钉钉登录授权不走 PKCE，靠 client_secret 在服务端换 token
      redirectRule: 'https',
      extraAuthorizeParams: Object.freeze({ prompt: 'consent' }),
      tokenExchange: 'json',
      blockers: Object.freeze([
        '哥白尼的钉钉开放平台应用还没创建（无 AppKey/AppSecret）',
        '审批/日程/消息是组织级权限，要企业管理员在钉钉后台开通，不是用户点一下就行',
        '回调地址要在钉钉后台预先登记，本机没有公网 https 回调',
      ]),
    }),
    wps_docs: Object.freeze({
      id: 'wps_docs',
      presetId: 'wps_docs',
      name: '金山文档（WPS）',
      status: 'not_connected',
      authorizeUrl: 'https://openapi.wps.cn/oauth2/auth',
      tokenUrl: 'https://openapi.wps.cn/oauth2/token',
      revokeUrl: null,
      // scope 必须先在 WPS 开发者后台权限管理里勾选开通，传未开通的会报错。
      // kso.user_base.read 只是拿当前用户信息；文档只读权限名以后台开通结果为准，
      // 这里不编造未核实的权限名，接通时按后台实际开通项填。
      scopes: Object.freeze(['kso.user_base.read']),
      scopeSeparator: ',',
      pkce: false,
      redirectRule: 'https',
      extraAuthorizeParams: Object.freeze({}),
      tokenExchange: 'form',
      blockers: Object.freeze([
        '哥白尼的 WPS 开放平台应用还没创建（无 APPID/APPKEY）',
        '文档只读权限要在 WPS 后台申请开通，权限名以开通结果为准',
        '回调地址要在 WPS 后台预先登记，本机没有公网 https 回调；换 token 官方要求在服务端做',
      ]),
    }),
  });

  function getProvider(id) {
    return PROVIDERS[id] || null;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"]/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    }[c]));
  }

  // 回调地址校验：拼错了就明确报错，不生成一个注定失败的授权链接。
  function validateRedirectUri(provider, redirectUri) {
    if (!provider) return '未知连接器';
    let url;
    try { url = new URL(String(redirectUri || '')); } catch (_) { return '回调地址不是合法链接'; }
    if (provider.redirectRule === 'loopback') {
      const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
      if (url.protocol !== 'http:' || !loopback) {
        return 'Google 桌面授权的回调必须是本机回环地址（http://127.0.0.1:端口/callback）';
      }
      return null;
    }
    if (url.protocol !== 'https:') {
      return provider.name + ' 的回调必须是开放平台后台登记过的 https 地址';
    }
    return null;
  }

  // 拼授权链接（纯函数，不联网）。缺 client_id 时直接说明还没注册应用，
  // 不拼一个假链接让用户点进去报错。
  function buildAuthorizeUrl(providerId, options) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const opts = options || {};
    const clientId = String(opts.clientId || '').trim();
    if (!clientId) {
      return {
        ok: false,
        status: 'not_connected',
        error: provider.name + ' 尚未接通：哥白尼的' + provider.name + '应用还没注册，暂时不能授权连接。',
      };
    }
    const redirectError = validateRedirectUri(provider, opts.redirectUri);
    if (redirectError) return { ok: false, error: redirectError };
    const state = String(opts.state || '').trim();
    if (!state) return { ok: false, error: '缺少 state（防伪造回调的随机串），不能发起授权' };
    if (provider.pkce && !String(opts.codeChallenge || '').trim()) {
      return { ok: false, error: provider.name + ' 授权需要 PKCE code_challenge' };
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: String(opts.redirectUri),
      response_type: 'code',
      scope: provider.scopes.join(provider.scopeSeparator),
      state,
    });
    for (const [k, v] of Object.entries(provider.extraAuthorizeParams)) params.set(k, v);
    if (provider.pkce) {
      params.set('code_challenge', String(opts.codeChallenge));
      params.set('code_challenge_method', 'S256');
    }
    return { ok: true, url: provider.authorizeUrl + '?' + params.toString(), provider: provider.id };
  }

  // 解析授权回调（纯函数）：code 一次性、state 必须原样对上，
  // 平台返回 error 时如实带回，不吞。
  function parseCallback(providerId, callbackUrl, expectedState) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    let url;
    try { url = new URL(String(callbackUrl || '')); } catch (_) { return { ok: false, error: '回调地址不是合法链接' }; }
    const q = url.searchParams;
    const platformError = q.get('error');
    if (platformError) {
      return { ok: false, error: provider.name + ' 授权未完成：' + platformError +
        (q.get('error_description') ? '（' + q.get('error_description') + '）' : '') };
    }
    if (!expectedState || q.get('state') !== expectedState) {
      return { ok: false, error: '回调 state 对不上，已拒绝（可能是伪造或过期回调）' };
    }
    const code = q.get('code');
    if (!code) return { ok: false, error: '回调里没有授权码 code' };
    return { ok: true, code, state: q.get('state') };
  }

  // 换 token 的请求规格（纯函数，只描述不发送）。
  // 真正发送必须在 Rust 侧做：client_secret 与 token 不进 WebView。
  function buildTokenExchangeRequest(providerId, options) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const opts = options || {};
    for (const key of ['clientId', 'code', 'redirectUri']) {
      if (!String(opts[key] || '').trim()) return { ok: false, error: '换 token 缺少 ' + key };
    }
    if (provider.pkce && !String(opts.codeVerifier || '').trim()) {
      return { ok: false, error: provider.name + ' 换 token 需要 PKCE code_verifier' };
    }
    if (provider.tokenExchange === 'json') {
      // 钉钉：JSON body，字段名是 clientId/clientSecret/code/grantType。
      if (!String(opts.clientSecret || '').trim()) return { ok: false, error: '钉钉换 token 需要 client_secret（只能在服务端持有）' };
      return {
        ok: true,
        request: {
          method: 'POST',
          url: provider.tokenUrl,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: opts.clientId,
            clientSecret: opts.clientSecret,
            code: opts.code,
            grantType: 'authorization_code',
          }),
        },
      };
    }
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: opts.clientId,
      code: opts.code,
      redirect_uri: opts.redirectUri,
    });
    if (opts.clientSecret) form.set('client_secret', opts.clientSecret);
    if (provider.pkce) form.set('code_verifier', opts.codeVerifier);
    return {
      ok: true,
      request: {
        method: 'POST',
        url: provider.tokenUrl,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
    };
  }

  // PKCE：verifier 是随机串，challenge = base64url(SHA-256(verifier))。
  // 用平台 crypto；拿不到就明确报错，不降级成 plain。
  async function createPkcePair(randomBytes, digest) {
    const bytes = typeof randomBytes === 'function'
      ? randomBytes(32)
      : (globalThis.crypto && globalThis.crypto.getRandomValues
        ? globalThis.crypto.getRandomValues(new Uint8Array(32)) : null);
    if (!bytes || bytes.length < 32) return { ok: false, error: '本机没有安全随机数来源，不能生成 PKCE' };
    const verifier = base64Url(bytes);
    let hash;
    if (typeof digest === 'function') hash = await digest(verifier);
    else if (globalThis.crypto && globalThis.crypto.subtle) {
      hash = new Uint8Array(await globalThis.crypto.subtle.digest(
        'SHA-256', new TextEncoder().encode(verifier)));
    } else return { ok: false, error: '本机没有 SHA-256 实现，不能生成 PKCE' };
    return { ok: true, codeVerifier: verifier, codeChallenge: base64Url(hash), method: 'S256' };
  }

  function base64Url(bytes) {
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    const base64 = typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function randomState(randomBytes) {
    const bytes = typeof randomBytes === 'function'
      ? randomBytes(16)
      : (globalThis.crypto && globalThis.crypto.getRandomValues
        ? globalThis.crypto.getRandomValues(new Uint8Array(16)) : null);
    if (!bytes) return null;
    return base64Url(bytes);
  }

  // 日志/报错兜底：把疑似密钥字段的值抹掉。
  function redactSecrets(value) {
    return String(value == null ? '' : value)
      .replace(/((?:client_secret|access_token|refresh_token|code_verifier|appsecret|appkey)\s*["'=:\s]+)[^"'\s,&}]+/gi, '$1[已隐藏]')
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, '$1[已隐藏]');
  }

  // 连接状态判定：没有真实凭证与真实同步回执，就永远是 not_connected。
  // configured 只代表填了 client_id，不等于连上了。
  function connectionStatus(providerId, config) {
    const provider = getProvider(providerId);
    if (!provider) return { status: 'unknown', label: '未知连接器' };
    const cfg = config || {};
    if (!String(cfg.clientId || '').trim()) {
      return {
        status: 'not_connected',
        label: '尚未接通',
        detail: provider.name + ' 还没接通：' + provider.blockers[0] + '。',
        blockers: provider.blockers.slice(),
      };
    }
    if (!cfg.hasCredential || !cfg.lastSyncAt) {
      return {
        status: 'not_connected',
        label: '尚未接通',
        detail: provider.name + ' 只填了应用信息，还没有完成授权和首次同步，不算连上。',
        blockers: provider.blockers.slice(),
      };
    }
    return { status: 'connected', label: '已连接', detail: '上次同步 ' + cfg.lastSyncAt, blockers: [] };
  }

  // 数据归一骨架：把各家返回整理成本体能吃的统一条目。
  // 只整理字段，不联网、不编造缺失字段（缺的留 null 并标 missing）。
  function normalizeGmailMessage(raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const headers = {};
    const list = m.payload && Array.isArray(m.payload.headers) ? m.payload.headers : [];
    for (const h of list) if (h && h.name) headers[String(h.name).toLowerCase()] = h.value || null;
    return {
      source: 'gmail',
      sourceId: m.id || null,
      threadId: m.threadId || null,
      subject: headers.subject || null,
      from: headers.from || null,
      date: headers.date || null,
      snippet: m.snippet || null,
      labels: Array.isArray(m.labelIds) ? m.labelIds.slice() : [],
      missing: ['id', 'subject'].filter((k) =>
        (k === 'id' ? !m.id : !headers.subject)),
    };
  }

  function normalizeCalendarEvent(raw) {
    const e = raw && typeof raw === 'object' ? raw : {};
    const start = e.start || {};
    const end = e.end || {};
    return {
      source: 'google_calendar',
      sourceId: e.id || null,
      title: e.summary || null,
      status: e.status || null, // confirmed / tentative / cancelled，如实保留
      startAt: start.dateTime || start.date || null,
      endAt: end.dateTime || end.date || null,
      timeZone: start.timeZone || end.timeZone || null,
      allDay: Boolean(start.date && !start.dateTime),
      location: e.location || null,
      missing: ['id', 'summary', 'start'].filter((k) =>
        (k === 'id' ? !e.id : k === 'summary' ? !e.summary : !(start.dateTime || start.date))),
    };
  }

  function normalizeDingtalkItem(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    return {
      source: 'dingtalk',
      sourceId: d.id || d.processInstanceId || null,
      title: d.title || null,
      kind: d.kind || null, // approval / calendar / message，由同步层标注，不猜
      status: d.status || null,
      createdAt: d.createTime || d.createdAt || null,
      missing: ['id', 'title'].filter((k) =>
        (k === 'id' ? !(d.id || d.processInstanceId) : !d.title)),
    };
  }

  function normalizeWpsDocument(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    return {
      source: 'wps_docs',
      sourceId: d.id || d.fileId || null,
      title: d.name || d.title || null,
      version: d.version == null ? null : d.version,
      modifiedAt: d.modifiedTime || d.mtime || null,
      link: d.link || d.url || null,
      missing: ['id', 'title'].filter((k) =>
        (k === 'id' ? !(d.id || d.fileId) : !(d.name || d.title))),
    };
  }

  const NORMALIZERS = {
    gmail: normalizeGmailMessage,
    google_calendar: normalizeCalendarEvent,
    dingtalk: normalizeDingtalkItem,
    wps_docs: normalizeWpsDocument,
  };

  // 诚实渲染：四家都标「尚未接通」并写清卡在哪，不给假的连接按钮流程。
  function renderConnectorOAuthHtml(configs) {
    const cfg = configs || {};
    const cards = Object.values(PROVIDERS).map((provider) => {
      const state = connectionStatus(provider.id, cfg[provider.id]);
      return '<section class="co-card co-' + state.status + '">' +
        '<div class="co-row"><strong>' + esc(provider.name) + '</strong>' +
        '<span class="co-status">' + esc(state.label) + '</span></div>' +
        '<p class="co-detail">' + esc(state.detail) + '</p>' +
        (state.blockers.length
          ? '<ul class="co-blockers">' + state.blockers.map((b) => '<li>' + esc(b) + '</li>').join('') + '</ul>'
          : '') +
        '</section>';
    }).join('');
    return '<div class="co-list">' + cards + '</div>' +
      '<p class="co-note">以上连接器都还没接通：授权规格和本地骨架已准备好，' +
      '等应用注册和回调承接落地后才会开放连接。现在点开也不会假装连上。</p>';
  }

  return {
    PROVIDERS,
    getProvider,
    validateRedirectUri,
    buildAuthorizeUrl,
    parseCallback,
    buildTokenExchangeRequest,
    createPkcePair,
    randomState,
    redactSecrets,
    connectionStatus,
    normalizeGmailMessage,
    normalizeCalendarEvent,
    normalizeDingtalkItem,
    normalizeWpsDocument,
    NORMALIZERS,
    renderConnectorOAuthHtml,
  };
});
