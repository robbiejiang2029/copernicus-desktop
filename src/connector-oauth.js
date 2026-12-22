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
      callbackCodeParam: 'code',
      syncCursorKind: 'gmail_history_id',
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
      callbackCodeParam: 'code',
      syncCursorKind: 'calendar_sync_token',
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
      callbackCodeParam: 'authCode', // 钉钉登录回调带 authCode，不是 code
      syncCursorKind: 'modified_at_ms',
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
      callbackCodeParam: 'code',
      syncCursorKind: 'modified_at',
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
    // 增量授权（Google）：已连 Gmail 再连日历时追加 scope 并带
    // include_granted_scopes，不重复要已给过的权限。非 Google 家不支持，
    // 传了就如实报错，不静默忽略。
    const extraScopes = Array.isArray(opts.additionalScopes) ? opts.additionalScopes.filter(Boolean) : [];
    if ((extraScopes.length || opts.includeGrantedScopes) && provider.redirectRule !== 'loopback') {
      return { ok: false, error: provider.name + ' 不支持增量授权追加 scope' };
    }
    const scopes = [...new Set([...provider.scopes, ...extraScopes])];
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: String(opts.redirectUri),
      response_type: 'code',
      scope: scopes.join(provider.scopeSeparator),
      state,
    });
    if (opts.includeGrantedScopes) params.set('include_granted_scopes', 'true');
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
    const code = q.get(provider.callbackCodeParam || 'code') || q.get('code');
    if (!code) return { ok: false, error: '回调里没有授权码 ' + (provider.callbackCodeParam || 'code') };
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

  // ── 点选授权：连接动作闸门 ──────────────────────────────────────
  // 只有「应用已注册 + 回调地址合法 + Rust 侧回调承接/凭证库已落地
  // (executionReady)」三件齐了才允许界面给可点的连接按钮；缺任何一件
  // 一律 disabled 并写清原因，杜绝假按钮、假链接。
  function connectAction(providerId, config) {
    const provider = getProvider(providerId);
    if (!provider) return { enabled: false, label: '未知连接器', reason: '未知连接器：' + providerId };
    const cfg = config || {};
    if (!String(cfg.clientId || '').trim()) {
      return { enabled: false, label: '尚未接通', reason: provider.blockers[0] + '。' };
    }
    const redirectError = validateRedirectUri(provider, cfg.redirectUri);
    if (redirectError) return { enabled: false, label: '尚未接通', reason: redirectError };
    if (cfg.executionReady !== true) {
      return {
        enabled: false, label: '尚未接通',
        reason: provider.name + ' 的本机回调承接与凭证保存还没落地，现在开放连接只会让授权半途失败。',
      };
    }
    return { enabled: true, label: '连接', reason: null };
  }

  // 点选授权的用户步骤：未接通时不画假步骤（哲学⑪），只给卡点；
  // 真能连时用户全程只点选确认，不手输任何参数（哲学⑧⑭）。
  function authorizationPlan(providerId, config) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const action = connectAction(providerId, config);
    if (!action.enabled) {
      return {
        ok: true, provider: provider.id, enabled: false, steps: [],
        blockers: provider.blockers.slice(), reason: action.reason,
      };
    }
    return {
      ok: true, provider: provider.id, enabled: true, blockers: [],
      steps: [
        { actor: 'user', label: '点「连接」' },
        { actor: 'system', label: '系统浏览器打开' + provider.name + '官方授权页' },
        { actor: 'user', label: '在授权页点确认（只读权限）' },
        { actor: 'system', label: '自动回到哥白尼并完成首次同步，不用复制任何密钥' },
      ],
    };
  }

  // ── OAuth 尝试生命周期（纯状态机，Rust 侧执行时照此推进）──────────
  // prepared → awaiting_callback → code_received → exchanged
  // 任一步可 → failed / expired / cancelled；code 一次性，用过即拒。
  const ATTEMPT_TTL_MS = 10 * 60 * 1000; // 与 WPS code 10 分钟有效期对齐取保守值
  function createAuthorizationAttempt(providerId, options) {
    const opts = options || {};
    const action = connectAction(providerId, opts);
    if (!action.enabled) {
      return { ok: false, status: 'not_connected', error: action.reason, blockers: (getProvider(providerId) || {}).blockers || [] };
    }
    const built = buildAuthorizeUrl(providerId, opts);
    if (!built.ok) return { ok: false, status: 'not_connected', error: built.error };
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    return {
      ok: true,
      attempt: {
        provider: providerId, status: 'prepared', authorizeUrl: built.url,
        state: String(opts.state), createdAt: now, expiresAt: now + ATTEMPT_TTL_MS,
        codeUsed: false,
      },
    };
  }

  function advanceAuthorizationAttempt(attempt, event, now) {
    if (!attempt || typeof attempt !== 'object') return { ok: false, error: '没有进行中的授权' };
    const at = Number.isFinite(now) ? now : Date.now();
    const ev = event || {};
    if (['exchanged', 'failed', 'expired', 'cancelled'].includes(attempt.status)) {
      return { ok: false, error: '这次授权已经结束（' + attempt.status + '），请重新点连接' };
    }
    if (at > attempt.expiresAt && ev.type !== 'cancel') {
      return { ok: true, attempt: { ...attempt, status: 'expired' } };
    }
    switch (ev.type) {
      case 'opened':
        if (attempt.status !== 'prepared') return { ok: false, error: '授权页已经打开过了' };
        return { ok: true, attempt: { ...attempt, status: 'awaiting_callback' } };
      case 'callback': {
        if (attempt.status !== 'awaiting_callback') return { ok: false, error: '还没打开授权页就收到回调，已拒绝' };
        if (attempt.codeUsed) return { ok: false, error: '授权码已经用过一次，不能重复使用' };
        const parsed = parseCallback(attempt.provider, ev.callbackUrl, attempt.state);
        if (!parsed.ok) return { ok: true, attempt: { ...attempt, status: 'failed', error: parsed.error } };
        return { ok: true, code: parsed.code, attempt: { ...attempt, status: 'code_received', codeUsed: true } };
      }
      case 'exchanged':
        if (attempt.status !== 'code_received') return { ok: false, error: '还没收到授权码，不能标记换 token 成功' };
        return { ok: true, attempt: { ...attempt, status: 'exchanged' } };
      case 'fail':
        return { ok: true, attempt: { ...attempt, status: 'failed', error: redactSecrets(ev.error || '授权失败') } };
      case 'cancel':
        return { ok: true, attempt: { ...attempt, status: 'cancelled' } };
      default:
        return { ok: false, error: '未知授权事件：' + String(ev.type || '') };
    }
  }

  // ── token 响应 / 刷新 / 撤销（只描述与归一元数据，不回传 token 值）──
  // token 本体只许在 Rust 侧与系统凭证库流转；这里连解析结果都不带
  // access/refresh token 原文，只报有没有、何时过期。
  function parseTokenResponse(providerId, raw, now) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const body = raw && typeof raw === 'object' ? raw : {};
    const platformError = body.error || body.code;
    if (platformError && !(body.access_token || body.accessToken)) {
      return { ok: false, error: provider.name + ' 换 token 失败：' +
        redactSecrets(body.error_description || body.message || String(platformError)) };
    }
    const hasAccessToken = Boolean(body.access_token || body.accessToken);
    if (!hasAccessToken) return { ok: false, error: provider.name + ' 换 token 响应里没有 access token' };
    const expiresIn = Number(body.expires_in != null ? body.expires_in : body.expireIn);
    const at = Number.isFinite(now) ? now : Date.now();
    return {
      ok: true,
      tokenType: body.token_type || 'Bearer',
      hasAccessToken: true,
      hasRefreshToken: Boolean(body.refresh_token || body.refreshToken),
      // Google 只在首次 consent 时给 refresh token；没有就如实警告，
      // 不能假装能长期自动续期。
      refreshWarning: (body.refresh_token || body.refreshToken) ? null
        : '这次没拿到 refresh token，access token 过期后需要重新点选授权。',
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? at + expiresIn * 1000 : null,
      scope: body.scope || null,
    };
  }

  function buildRefreshTokenRequest(providerId, options) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const opts = options || {};
    if (!String(opts.clientId || '').trim()) return { ok: false, error: '刷新 token 缺少 clientId' };
    if (!String(opts.refreshToken || '').trim()) {
      return { ok: false, error: provider.name + ' 没有 refresh token，不能自动续期，需要重新点选授权' };
    }
    if (provider.tokenExchange === 'json') {
      if (!String(opts.clientSecret || '').trim()) return { ok: false, error: '钉钉刷新 token 需要 client_secret（只能在服务端持有）' };
      return { ok: true, request: {
        method: 'POST', url: provider.tokenUrl,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: opts.clientId, clientSecret: opts.clientSecret,
          refreshToken: opts.refreshToken, grantType: 'refresh_token' }),
      } };
    }
    const form = new URLSearchParams({
      grant_type: 'refresh_token', client_id: opts.clientId, refresh_token: opts.refreshToken,
    });
    if (opts.clientSecret) form.set('client_secret', opts.clientSecret);
    return { ok: true, request: {
      method: 'POST', url: provider.tokenUrl,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(),
    } };
  }

  function buildRevokeRequest(providerId, options) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    if (!provider.revokeUrl) {
      // 不编造撤销端点：如实说要去平台后台解绑。
      return { ok: false, unsupported: true,
        error: provider.name + ' 没有公开的 token 撤销端点；断开连接时本机会删凭证，平台侧请到' + provider.name + '后台解除授权。' };
    }
    const token = String((options || {}).token || '').trim();
    if (!token) return { ok: false, error: '撤销授权缺少 token' };
    return { ok: true, request: {
      method: 'POST', url: provider.revokeUrl,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    } };
  }

  // ── 一段码 ────────────────────────────────────────────────────────
  // 已真接入的凭证型连接器：一段码粘贴自动拆分（哲学⑧，只粘贴不手输）。
  // OAuth 四家不接受一段码——点选授权才是路径，粘密钥进来如实拒绝，
  // 不给「粘了就能连」的假象。预览一律打码，secret 原文只回给填表方。
  const ONE_LINE_CODE_SPECS = Object.freeze({
    feishu: Object.freeze({ segments: 2, accountLabel: 'App ID', secretLabel: 'App Secret' }),
    wecom: Object.freeze({ segments: 2, accountLabel: '企业 ID', secretLabel: 'Secret' }),
    slack: Object.freeze({ segments: 1, secretLabel: 'Bot Token', prefixHint: 'xoxb-' }),
    notion: Object.freeze({ segments: 1, secretLabel: 'Integration Secret', prefixHint: 'ntn_' }),
    todoist: Object.freeze({ segments: 1, secretLabel: 'API 令牌' }),
    linear: Object.freeze({ segments: 1, secretLabel: 'Personal API Key', prefixHint: 'lin_api_' }),
  });

  function maskSecret(value) {
    const v = String(value || '');
    if (!v) return '';
    return v.length <= 4 ? '••••' : v.slice(0, 2) + '••••' + v.slice(-2);
  }

  function parseOneLineCode(presetId, raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return { ok: false, error: '还没粘贴一段码' };
    if (PROVIDERS[presetId]) {
      return { ok: false, status: 'not_connected',
        error: PROVIDERS[presetId].name + ' 走点选授权，不用粘贴密钥；而且它尚未接通：' + PROVIDERS[presetId].blockers[0] + '。' };
    }
    const spec = ONE_LINE_CODE_SPECS[presetId];
    if (!spec) return { ok: false, error: '这个连接器不支持一段码粘贴' };
    if (/^https?:\/\//i.test(text)) {
      return { ok: false, error: '粘贴的是链接不是一段码：请复制控制台里的' + spec.secretLabel + '本身' };
    }
    const segments = text.split(/[:：;；,，\s|]+/).map((s) => s.trim()).filter(Boolean);
    if (segments.length !== spec.segments) {
      return { ok: false, error: spec.segments === 2
        ? '一段码应是「' + spec.accountLabel + ':' + spec.secretLabel + '」两段，拆不出恰好两段时不猜'
        : '一段码应只粘贴' + spec.secretLabel + '本身一段' };
    }
    const account = spec.segments === 2 ? segments[0] : null;
    const secret = spec.segments === 2 ? segments[1] : segments[0];
    return {
      ok: true, account, secret,
      preview: { account: account ? maskSecret(account) : null, secret: maskSecret(secret) },
      // 前缀对不上只提醒不拒绝：平台改前缀时不该把真凭证挡在门外，
      // 真伪由保存后的自动测试判定。
      warning: spec.prefixHint && !secret.startsWith(spec.prefixHint)
        ? '这段码不像 ' + spec.prefixHint + ' 开头的' + spec.secretLabel + '，请核对；保存后会自动测试。'
        : null,
    };
  }

  // ── 同步增量 ──────────────────────────────────────────────────────
  // 游标语义按各家官方机制：Gmail historyId、Google 日历 syncToken、
  // 钉钉/WPS 修改时间。游标过期（Gmail 404 / 日历 410）回全量，
  // 401 先刷新、403 是权限/管理员问题不重试、429/5xx 退避。
  function decideSyncMode(providerId, state) {
    const provider = getProvider(providerId);
    if (!provider) return { mode: 'unknown', error: '未知连接器：' + providerId };
    const s = state || {};
    const status = Number(s.httpStatus) || 0;
    if (status === 401) return { mode: 'reauth_refresh', reason: '凭证过期，先用 refresh token 续期，续不上再请用户重新点选授权' };
    if (status === 403) return { mode: 'blocked_permission', reason: providerId === 'dingtalk'
      ? '组织级权限未开通，需要企业管理员在钉钉后台开通，重试没用'
      : '权限不足（scope 未开通或未授权），重试没用，需要重新授权或开通权限' };
    if ((providerId === 'gmail' && status === 404) || (providerId === 'google_calendar' && status === 410)) {
      return { mode: 'full_resync', reason: '增量游标已过期，回全量同步并重建游标' };
    }
    if (status === 429 || status >= 500) {
      const retryAfter = Number(s.retryAfterSec);
      return { mode: 'retry_backoff', reason: '平台限流或暂时故障，退避后重试',
        retryAfterSec: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) : 60 };
    }
    if (status >= 400) return { mode: 'failed', reason: '同步请求失败（HTTP ' + status + '），如实展示不假装成功' };
    return String(s.cursor || '').trim()
      ? { mode: 'incremental', cursorKind: provider.syncCursorKind }
      : { mode: 'full', cursorKind: provider.syncCursorKind, reason: '还没有游标，先全量同步' };
  }

  // 同步请求规格（只描述不发送；Authorization 头由 Rust 侧注入）。
  // 钉钉/WPS 的数据接口路径未核实，不编造 URL：endpoint 留 null 并说明。
  function buildSyncRequest(providerId, options) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const opts = options || {};
    const cursor = String(opts.cursor || '').trim();
    const pageToken = String(opts.pageToken || '').trim();
    if (providerId === 'gmail') {
      return { ok: true, mode: cursor ? 'incremental' : 'full', cursorKind: provider.syncCursorKind,
        request: cursor
          ? { method: 'GET', url: 'https://gmail.googleapis.com/gmail/v1/users/me/history',
              params: { startHistoryId: cursor, ...(pageToken ? { pageToken } : {}) } }
          : { method: 'GET', url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages',
              params: { maxResults: '100', ...(pageToken ? { pageToken } : {}) } } };
    }
    if (providerId === 'google_calendar') {
      return { ok: true, mode: cursor ? 'incremental' : 'full', cursorKind: provider.syncCursorKind,
        request: { method: 'GET',
          url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
          params: { ...(cursor ? { syncToken: cursor } : {}), ...(pageToken ? { pageToken } : {}) } } };
    }
    return { ok: true, mode: cursor ? 'incremental' : 'full', cursorKind: provider.syncCursorKind,
      request: null,
      note: provider.name + ' 的数据接口路径要等应用创建、权限开通后按官方文档核实，现在不编造链接；游标先按修改时间准备。' };
  }

  // 解析一页同步响应：条目归一 + 下一页/新游标 + 删除墓碑。
  function parseSyncPage(providerId, raw) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: '未知连接器：' + providerId };
    const body = raw && typeof raw === 'object' ? raw : {};
    if (providerId === 'gmail' && Array.isArray(body.history)) {
      const added = []; const deletedIds = [];
      for (const h of body.history) {
        for (const a of h.messagesAdded || []) if (a.message && a.message.id) added.push(a.message.id);
        for (const d of h.messagesDeleted || []) if (d.message && d.message.id) deletedIds.push(d.message.id);
      }
      return { ok: true, mode: 'incremental', addedIds: added, deletedIds,
        nextCursor: body.historyId != null ? String(body.historyId) : null,
        nextPageToken: body.nextPageToken || null };
    }
    if (providerId === 'gmail') {
      return { ok: true, mode: 'full',
        addedIds: (Array.isArray(body.messages) ? body.messages : []).map((m) => m.id).filter(Boolean),
        deletedIds: [], nextCursor: null, nextPageToken: body.nextPageToken || null };
    }
    const list = Array.isArray(body.items) ? body.items : [];
    const items = list.map((item) => NORMALIZERS[providerId](item));
    const tombstoneIds = items
      .filter((i) => i.status === 'cancelled' && i.sourceId).map((i) => i.sourceId);
    let nextCursor = body.nextSyncToken || null;
    if (!nextCursor && (providerId === 'dingtalk' || providerId === 'wps_docs')) {
      const stamps = items.map((i) => i.createdAt || i.modifiedAt).filter(Boolean).sort();
      nextCursor = stamps.length ? String(stamps[stamps.length - 1]) : null;
    }
    return { ok: true, items, tombstoneIds,
      nextCursor, nextPageToken: body.nextPageToken || null };
  }

  // 增量合并：同 source+sourceId 以新版为准，墓碑删除，
  // 没 id 的条目不猜身份、计数跳过。
  function mergeSyncItems(existing, incoming, tombstoneIds) {
    const byKey = new Map();
    let skippedNoId = 0;
    for (const item of existing || []) {
      if (!item || !item.sourceId) { skippedNoId += 1; continue; }
      byKey.set(item.source + ':' + item.sourceId, item);
    }
    const tombstones = new Set(tombstoneIds || []);
    let added = 0; let updated = 0;
    for (const item of incoming || []) {
      if (!item || !item.sourceId) { skippedNoId += 1; continue; }
      if (tombstones.has(item.sourceId)) continue; // 已取消/删除的不先更新再删
      const key = item.source + ':' + item.sourceId;
      if (byKey.has(key)) updated += 1; else added += 1;
      byKey.set(key, item);
    }
    let removed = 0;
    for (const id of tombstones) {
      for (const key of [...byKey.keys()]) {
        if (key.endsWith(':' + id)) { byKey.delete(key); removed += 1; }
      }
    }
    return { items: [...byKey.values()], added, updated, removed, skippedNoId };
  }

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
    connectAction,
    authorizationPlan,
    createAuthorizationAttempt,
    advanceAuthorizationAttempt,
    parseTokenResponse,
    buildRefreshTokenRequest,
    buildRevokeRequest,
    ONE_LINE_CODE_SPECS,
    parseOneLineCode,
    maskSecret,
    decideSyncMode,
    buildSyncRequest,
    parseSyncPage,
    mergeSyncItems,
    renderConnectorOAuthHtml,
  };
});
