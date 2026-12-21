// Block9 远端设备最小版：配对码（生成/吊销）+ 已配对设备列表 + 吊销（移除）设备。
// 复用真实后端命令：cmd_create_pairing_code / cmd_revoke_pairing_code /
// cmd_get_pairing_status（block6_orca）与 cmd_list_devices / cmd_remove_device（daemon）。
// 诚实边界：配对码兑换、远端注册、心跳与传输通道尚未接通——生成配对码不等于
// 设备已连接；列表里没有远端设备就是还没有设备配对成功，不造假数据。
// 2026-12-22 增量（传输通道最小版·协议层）：信封格式/类型白名单/序号防重放/
// 过期与大小上限/能力白名单/心跳新鲜度 + 本机回环自检队列。网络传输（局域网
// 直连、云中继、TLS、设备令牌签发与校验）仍未接通，canSend 恒为 false，不冒充。
(function () {
  'use strict';
  var T = function (s) { return typeof uiText === 'function' ? uiText(s) : s; };
  var HE = function (e) { return typeof humanError === 'function' ? humanError(e) : String(e); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // 设备状态 -> 用户能看懂的话。未知状态如实报未知，不猜在线。
  function stateLabel(device) {
    if (!device) return T('状态未知');
    if (device.removed) return T('已吊销（已移除）');
    if (device.identity_lost) return T('身份丢失，需重新配对');
    if (device.is_local) return T('本机 · 在线');
    if (device.state === 'connected') return T('在线（按最近在线时间判断）');
    if (device.state === 'device_offline') return T('离线');
    if (device.state === 'disconnected') return T('已断开');
    return T('状态未知（{state}）').replace('{state}', String(device.state || T('无')));
  }

  // 只有远端、未吊销的设备能吊销；本机不能移除自己。
  function isRevocable(device) {
    return !!(device && !device.is_local && !device.removed);
  }

  function remoteDevices(devices) {
    return (Array.isArray(devices) ? devices : []).filter(function (d) { return d && !d.is_local; });
  }

  function formatExpiry(expiresAt, nowMs) {
    if (!expiresAt) return '';
    var t = Date.parse(expiresAt);
    if (isNaN(t)) return T('有效期至 {time}').replace('{time}', expiresAt);
    var mins = Math.round((t - (nowMs == null ? Date.now() : nowMs)) / 60000);
    if (mins <= 0) return T('配对码已过期，请重新生成。');
    return T('约 {n} 分钟后失效（{time}）。').replace('{n}', mins).replace('{time}', new Date(t).toLocaleTimeString());
  }

  // 配对区诚实文案：后端只到“生成/吊销配对码”为止。
  var PAIRING_HONESTY = '后端还没接通配对码兑换、远端注册和心跳通道：现在生成配对码只是预留入口，不代表任何设备已经连上。手机端/远端上线并完成兑换后，设备才会出现在下面的列表里。';


  // ── 传输通道最小版（协议层，网络未接通） ──────────────────────────────
  var CHANNEL = {
    protocol: 'copernicus-remote/1',
    transport: 'not_wired', // lan / cloud_relay 都还没接；回环只是本机自检
    wired: false,
    canSend: false,
    maxPayloadBytes: 65536,
    messageTtlMs: 5 * 60 * 1000,
    heartbeatWindowMs: 15 * 60 * 1000, // 与后端 DEVICE_ONLINE_WINDOW 同口径
    clockSkewMs: 60 * 1000
  };
  // 消息类型白名单：不在表内的类型一律拒绝，不给远端开任意命令口。
  var MESSAGE_TYPES = ['heartbeat', 'pairing_redeem', 'task_dispatch',
    'task_result', 'approval_decision'];
  // 能力白名单：与后端 LOCAL_DEVICE_CAPABILITIES 同口径，未知能力丢弃并报告。
  var CAPABILITIES = ['chat', 'file_index', 'cli_execution', 'connector_sync'];
  var CHANNEL_NOT_WIRED = [
    '网络传输未接通：局域网直连与云中继都还没接，消息出不了本机',
    '配对码兑换未接通：远端还不能凭码注册，协议层只做格式校验',
    '设备令牌未接通：还没签发/校验逐设备令牌，吊销目前只是本机停派发',
    '加密传输未接通：TLS / 端到端加密还没接，接通前不传本体数据'
  ];

  // 配对码格式校验（只验格式，不兑换）：后端现行 8 位十六进制大写码。
  // 注意：约 32 bit 熵偏弱，开放兑换前必须加长或改一次性令牌 + 限流（见 docs）。
  function normalizePairingCode(input) {
    var code = String(input == null ? '' : input).replace(/[\s-]/g, '').toUpperCase();
    if (!/^[0-9A-F]{8}$/.test(code)) {
      return { ok: false, code: '', reason: T('配对码格式不对：应为 8 位十六进制字符') };
    }
    return { ok: true, code: code, reason: '' };
  }

  function sanitizeCapabilities(list) {
    var accepted = [], rejected = [];
    (Array.isArray(list) ? list : []).forEach(function (c) {
      if (CAPABILITIES.indexOf(c) >= 0) {
        if (accepted.indexOf(c) < 0) accepted.push(c);
      } else if (rejected.indexOf(String(c)) < 0) rejected.push(String(c));
    });
    return { accepted: accepted, rejected: rejected };
  }

  function payloadBytes(payload) {
    var text;
    try { text = JSON.stringify(payload == null ? null : payload); }
    catch (e) { return -1; }
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return text.length;
  }

  // 组信封：类型/设备/序号/大小任一不合格就拒绝组包（fail-closed）。
  function buildEnvelope(input) {
    input = input || {};
    var now = input.nowMs == null ? Date.now() : input.nowMs;
    if (MESSAGE_TYPES.indexOf(input.type) < 0) {
      return { ok: false, reason: T('消息类型不在白名单：{type}').replace('{type}', String(input.type || T('空'))) };
    }
    if (!input.deviceId || typeof input.deviceId !== 'string') {
      return { ok: false, reason: T('缺设备 id') };
    }
    if (!Number.isInteger(input.seq) || input.seq < 1) {
      return { ok: false, reason: T('序号必须是正整数') };
    }
    var bytes = payloadBytes(input.payload);
    if (bytes < 0) return { ok: false, reason: T('载荷不能序列化') };
    if (bytes > CHANNEL.maxPayloadBytes) {
      return { ok: false, reason: T('载荷超过上限 {n} 字节').replace('{n}', CHANNEL.maxPayloadBytes) };
    }
    var ttl = input.ttlMs == null ? CHANNEL.messageTtlMs : input.ttlMs;
    if (!(ttl > 0) || ttl > CHANNEL.messageTtlMs) {
      return { ok: false, reason: T('有效期必须在 0 到 {n} 毫秒之间').replace('{n}', CHANNEL.messageTtlMs) };
    }
    return { ok: true, envelope: {
      protocol: CHANNEL.protocol,
      message_id: input.messageId || ('msg-' + input.deviceId + '-' + input.seq),
      type: input.type,
      device_id: input.deviceId,
      seq: input.seq,
      issued_at: new Date(now).toISOString(),
      expires_at: new Date(now + ttl).toISOString(),
      payload: input.payload == null ? null : input.payload
    } };
  }

  // 验信封：协议/类型/设备/序号防重放/过期/时钟偏移/大小，任一不过就拒绝。
  // lastSeqByDevice 是调用方保存的每设备已收最大序号；本函数不落盘、不联网。
  function verifyEnvelope(env, opts) {
    opts = opts || {};
    var now = opts.nowMs == null ? Date.now() : opts.nowMs;
    if (!env || typeof env !== 'object') return { ok: false, reason: T('信封为空') };
    if (env.protocol !== CHANNEL.protocol) return { ok: false, reason: T('协议版本不认识') };
    if (MESSAGE_TYPES.indexOf(env.type) < 0) return { ok: false, reason: T('消息类型不在白名单') };
    if (!env.device_id || typeof env.device_id !== 'string') return { ok: false, reason: T('缺设备 id') };
    if (opts.expectedDeviceId && env.device_id !== opts.expectedDeviceId) {
      return { ok: false, reason: T('设备 id 与预期不符') };
    }
    if (!env.message_id) return { ok: false, reason: T('缺 message_id') };
    if (!Number.isInteger(env.seq) || env.seq < 1) return { ok: false, reason: T('序号必须是正整数') };
    var last = (opts.lastSeqByDevice || {})[env.device_id] || 0;
    if (env.seq <= last) return { ok: false, reason: T('序号已见过，疑似重放') };
    var issued = Date.parse(env.issued_at), expires = Date.parse(env.expires_at);
    if (isNaN(issued) || isNaN(expires)) return { ok: false, reason: T('时间戳无法解析') };
    if (issued - now > CHANNEL.clockSkewMs) return { ok: false, reason: T('发出时间在未来太远') };
    if (expires <= now) return { ok: false, reason: T('消息已过期') };
    if (expires - issued > CHANNEL.messageTtlMs) return { ok: false, reason: T('有效期过长') };
    var bytes = payloadBytes(env.payload);
    if (bytes < 0 || bytes > CHANNEL.maxPayloadBytes) return { ok: false, reason: T('载荷过大或不能序列化') };
    return { ok: true, reason: '' };
  }

  // 心跳新鲜度：与后端 15 分钟在线窗口同口径；已吊销/身份丢失一律不算新鲜。
  function heartbeatFreshness(device, nowMs) {
    var now = nowMs == null ? Date.now() : nowMs;
    if (!device || device.removed || device.identity_lost) {
      return { fresh: false, ageMs: null, label: T('不可用（已吊销/身份丢失/无设备）') };
    }
    if (device.is_local) return { fresh: true, ageMs: 0, label: T('本机在线') };
    var t = Date.parse(device.last_seen_at || '');
    if (isNaN(t)) return { fresh: false, ageMs: null, label: T('从未上报心跳') };
    var age = now - t;
    var fresh = age >= -CHANNEL.clockSkewMs && age <= CHANNEL.heartbeatWindowMs;
    return { fresh: fresh, ageMs: age,
      label: fresh ? T('心跳新鲜（15 分钟窗口内）') : T('心跳已过期（超过 15 分钟）') };
  }

  // 通道状态：协议层就绪、网络未接通。canSend 恒 false，界面不得据此派活。
  function channelStatus(devices, nowMs) {
    var remotes = remoteDevices(devices);
    var online = remotes.filter(function (d) {
      return heartbeatFreshness(d, nowMs).fresh;
    }).length;
    return {
      protocol: CHANNEL.protocol, transport: CHANNEL.transport,
      wired: false, canSend: false,
      remoteCount: remotes.length, onlineRemoteCount: online,
      messageTypes: MESSAGE_TYPES.slice(),
      maxPayloadBytes: CHANNEL.maxPayloadBytes,
      notWired: CHANNEL_NOT_WIRED.slice(),
      reason: T('协议层已备，网络传输还没接通：现在不能向远端设备发消息')
    };
  }

  // 本机回环队列：只供协议自检（组包→验包→防重放），不出本机、不是网络通道。
  function createLoopbackChannel() {
    var queue = [], lastSeqByDevice = {};
    return {
      kind: 'loopback_only_not_network',
      send: function (env, nowMs) {
        var v = verifyEnvelope(env, { nowMs: nowMs, lastSeqByDevice: lastSeqByDevice });
        if (!v.ok) return v;
        lastSeqByDevice[env.device_id] = env.seq;
        queue.push(env);
        return { ok: true, queued: queue.length };
      },
      drain: function () { var out = queue; queue = []; return out; },
      size: function () { return queue.length; }
    };
  }

  var api = { esc: esc, stateLabel: stateLabel, isRevocable: isRevocable,
    remoteDevices: remoteDevices, formatExpiry: formatExpiry, PAIRING_HONESTY: PAIRING_HONESTY,
    CHANNEL: CHANNEL, MESSAGE_TYPES: MESSAGE_TYPES, CAPABILITIES: CAPABILITIES,
    CHANNEL_NOT_WIRED: CHANNEL_NOT_WIRED, normalizePairingCode: normalizePairingCode,
    sanitizeCapabilities: sanitizeCapabilities, buildEnvelope: buildEnvelope,
    verifyEnvelope: verifyEnvelope, heartbeatFreshness: heartbeatFreshness,
    channelStatus: channelStatus, createLoopbackChannel: createLoopbackChannel };
  if (typeof window !== 'undefined') window.__block9Remote = api;
  if (typeof document === 'undefined') return;

  var $ = function (s) { return document.querySelector(s); };
  function invokeCmd(cmd, args) {
    if (typeof invoke !== 'function') return Promise.reject(new Error('本机后端未就绪'));
    return invoke(cmd, args);
  }

  var lastNote = '';

  function deviceCard(d) {
    var caps = Array.isArray(d.capabilities) && d.capabilities.length
      ? d.capabilities.join('、') : T('未上报');
    return '<section class="b9r-card"><div class="b9r-row"><strong>' + esc(d.name || T('未命名设备'))
      + '</strong><span class="b9r-badge">' + esc(stateLabel(d)) + '</span></div>'
      + '<p class="b9r-muted">' + esc([d.platform, d.arch].filter(Boolean).join(' · ') || T('平台未上报'))
      + esc(T(' · 最后在线：')) + esc(d.last_seen_at || T('从未上报')) + '<br>' + esc(T('可用能力：')) + esc(caps) + '</p>'
      + (isRevocable(d)
        ? '<div class="b9r-row"><span class="b9r-muted">' + T('吊销后这台设备不再被派发任务；它本机上的数据不会被远程删除。') + '</span>'
          + '<button data-revoke="' + esc(d.id) + '">' + T('吊销这台设备') + '</button></div>'
        : '')
      + '</section>';
  }


  // 传输通道卡：只展示真实状态，不提供“发送”按钮冒充已接通。
  function channelCard(devices) {
    var st = channelStatus(devices);
    return '<section class="b9r-card"><h3>' + T('传输通道（最小版 · 协议层）') + '</h3>'
      + '<p class="b9r-warn">' + esc(st.reason) + '。</p>'
      + '<p class="b9r-muted">' + esc(T('协议 {p} · 传输 {t} · 可发送：否 · 远端设备 {n} 台（心跳新鲜 {m} 台）')
          .replace('{p}', st.protocol).replace('{t}', st.transport)
          .replace('{n}', st.remoteCount).replace('{m}', st.onlineRemoteCount)) + '<br>'
      + esc(T('允许的消息类型：{types}；单条载荷上限 {bytes} 字节；序号防重放、5 分钟过期。本机回环队列只供协议自检，不出本机，不是网络通道。')
          .replace('{types}', st.messageTypes.join('、')).replace('{bytes}', st.maxPayloadBytes)) + '</p>'
      + '<ul class="b9r-list">' + st.notWired.map(function (n) {
          return '<li>' + esc(T(n)) + '</li>'; }).join('') + '</ul></section>';
  }

  async function render() {
    var body = $('#b9r-body');
    if (!body) return;
    body.innerHTML = '<p class="b9r-muted">' + T('正在读取本机后端…') + '</p>';
    var pair = null, devices = null, pairErr = '', devErr = '';
    try { pair = await invokeCmd('cmd_get_pairing_status'); } catch (e) { pairErr = String(e); }
    try { devices = await invokeCmd('cmd_list_devices'); } catch (e) { devErr = String(e); }
    var remotes = remoteDevices(devices);
    var localCount = (Array.isArray(devices) ? devices : []).filter(function (d) { return d && d.is_local; }).length;

    body.innerHTML =
      '<section class="b9r-card"><h3>' + T('设备配对码') + '</h3>'
      + '<p class="b9r-warn">' + esc(T(PAIRING_HONESTY)) + '</p>'
      + (pairErr
        ? '<p>' + esc(T('配对状态读取失败：') + HE(pairErr)) + '</p>'
        : '<p aria-live="polite">' + esc(lastNote || (pair && pair.note) || T('状态未知')) + '</p>'
          + (pair && pair.active && pair.expires_at
            ? '<p class="b9r-muted">' + esc(formatExpiry(pair.expires_at)) + '</p>' : ''))
      + '<div class="b9r-row"><button id="b9r-create">' + T('生成新配对码') + '</button>'
      + (pair && pair.active ? '<button id="b9r-revoke-code">' + T('吊销当前配对码') + '</button>' : '')
      + '<button id="b9r-refresh">' + T('刷新') + '</button></div>'
      + '<p class="b9r-muted">' + T('配对码 10 分钟失效、同时只有一个有效；生成新的会自动吊销旧的。不要把配对码发给不信任的人。') + '</p></section>'
      + '<section class="b9r-card"><h3>' + T('已配对的远端设备') + '</h3>'
      + (devErr
        ? '<p>' + esc(T('设备列表读取失败：') + HE(devErr)) + '</p>'
        : (remotes.length
          ? remotes.map(deviceCard).join('')
          : '<p>' + T('还没有远端设备配对成功。') + '</p><p class="b9r-muted">'
            + esc(T('这不是加载失败：当前后端只登记了本机（{n} 台），远端注册通道未接通前这里会一直为空，不会拿示例设备冒充。').replace('{n}', localCount)) + '</p>'))
      + '</section>'
      + channelCard(devices);

    var create = $('#b9r-create');
    if (create) create.onclick = async function () {
      create.disabled = true; create.textContent = T('生成中…');
      try {
        var s = await invokeCmd('cmd_create_pairing_code');
        lastNote = (s && s.note) || T('配对码已生成。');
      } catch (e) { lastNote = T('生成失败：') + HE(e); }
      render();
    };
    var revokeCode = $('#b9r-revoke-code');
    if (revokeCode) revokeCode.onclick = async function () {
      if (revokeCode.dataset.confirm !== '1') {
        revokeCode.dataset.confirm = '1'; revokeCode.textContent = T('确认吊销？再点一次'); return;
      }
      revokeCode.disabled = true;
      try {
        var s = await invokeCmd('cmd_revoke_pairing_code');
        lastNote = (s && s.note) || T('配对码已吊销。');
      } catch (e) { lastNote = T('吊销失败：') + HE(e); }
      render();
    };
    var refresh = $('#b9r-refresh');
    if (refresh) refresh.onclick = function () { lastNote = ''; render(); };
    body.querySelectorAll('[data-revoke]').forEach(function (btn) {
      btn.onclick = async function () {
        if (btn.dataset.confirm !== '1') {
          btn.dataset.confirm = '1'; btn.textContent = T('确认吊销？再点一次'); return;
        }
        btn.disabled = true; btn.textContent = T('吊销中…');
        try {
          await invokeCmd('cmd_remove_device', { id: btn.dataset.revoke });
          lastNote = T('设备已吊销（移除），不再向它派发任务。');
        } catch (e) { lastNote = T('吊销失败：') + HE(e); }
        render();
      };
    });
  }

  function mount() {
    if ($('#b9r-fab')) return;
    var b = document.createElement('button');
    b.id = 'b9r-fab'; var fabLabel = function () { b.textContent = typeof uiText === 'function' ? uiText('远端设备') : '远端设备'; }; fabLabel(); window.addEventListener('languagechange-ui', fabLabel);
    var p = document.createElement('div');
    p.id = 'b9r-panel'; p.hidden = true;
    var shell = function () {
      p.innerHTML = '<div class="b9r-row"><h2>' + T('远端设备') + '</h2>'
        + '<button id="b9r-close">' + T('关闭') + '</button></div><div id="b9r-body">' + T('加载中…') + '</div>';
      p.querySelector('#b9r-close').onclick = function () { p.hidden = true; };
    };
    shell();
    document.body.append(b, p);
    b.onclick = function () { p.hidden = false; render(); };
    window.addEventListener('languagechange-ui', function () { shell(); if (!p.hidden) render(); });
  }
  document.addEventListener('DOMContentLoaded', mount);
  if (document.readyState !== 'loading') mount();
})();
