// Block9 远端设备最小版：配对码（生成/吊销）+ 已配对设备列表 + 吊销（移除）设备。
// 复用真实后端命令：cmd_create_pairing_code / cmd_revoke_pairing_code /
// cmd_get_pairing_status（block6_orca）与 cmd_list_devices / cmd_remove_device（daemon）。
// 诚实边界：配对码兑换、远端注册、心跳与传输通道尚未接通——生成配对码不等于
// 设备已连接；列表里没有远端设备就是还没有设备配对成功，不造假数据。
(function () {
  'use strict';
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // 设备状态 -> 用户能看懂的话。未知状态如实报未知，不猜在线。
  function stateLabel(device) {
    if (!device) return '状态未知';
    if (device.removed) return '已吊销（已移除）';
    if (device.identity_lost) return '身份丢失，需重新配对';
    if (device.is_local) return '本机 · 在线';
    if (device.state === 'connected') return '在线（按最近在线时间判断）';
    if (device.state === 'device_offline') return '离线';
    if (device.state === 'disconnected') return '已断开';
    return '状态未知（' + String(device.state || '无') + '）';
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
    if (isNaN(t)) return '有效期至 ' + expiresAt;
    var mins = Math.round((t - (nowMs == null ? Date.now() : nowMs)) / 60000);
    if (mins <= 0) return '配对码已过期，请重新生成。';
    return '约 ' + mins + ' 分钟后失效（' + new Date(t).toLocaleTimeString() + '）。';
  }

  // 配对区诚实文案：后端只到“生成/吊销配对码”为止。
  var PAIRING_HONESTY = '后端还没接通配对码兑换、远端注册和心跳通道：现在生成配对码只是预留入口，'
    + '不代表任何设备已经连上。手机端/远端上线并完成兑换后，设备才会出现在下面的列表里。';

  var api = { esc: esc, stateLabel: stateLabel, isRevocable: isRevocable,
    remoteDevices: remoteDevices, formatExpiry: formatExpiry, PAIRING_HONESTY: PAIRING_HONESTY };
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
      ? d.capabilities.join('、') : '未上报';
    return '<section class="b9r-card"><div class="b9r-row"><strong>' + esc(d.name || '未命名设备')
      + '</strong><span class="b9r-badge">' + esc(stateLabel(d)) + '</span></div>'
      + '<p class="b9r-muted">' + esc([d.platform, d.arch].filter(Boolean).join(' · ') || '平台未上报')
      + ' · 最后在线：' + esc(d.last_seen_at || '从未上报') + '<br>可用能力：' + esc(caps) + '</p>'
      + (isRevocable(d)
        ? '<div class="b9r-row"><span class="b9r-muted">吊销后这台设备不再被派发任务；'
          + '它本机上的数据不会被远程删除。</span>'
          + '<button data-revoke="' + esc(d.id) + '">吊销这台设备</button></div>'
        : '')
      + '</section>';
  }

  async function render() {
    var body = $('#b9r-body');
    if (!body) return;
    body.innerHTML = '<p class="b9r-muted">正在读取本机后端…</p>';
    var pair = null, devices = null, pairErr = '', devErr = '';
    try { pair = await invokeCmd('cmd_get_pairing_status'); } catch (e) { pairErr = String(e); }
    try { devices = await invokeCmd('cmd_list_devices'); } catch (e) { devErr = String(e); }
    var remotes = remoteDevices(devices);
    var localCount = (Array.isArray(devices) ? devices : []).filter(function (d) { return d && d.is_local; }).length;

    body.innerHTML =
      '<section class="b9r-card"><h3>设备配对码</h3>'
      + '<p class="b9r-warn">' + esc(PAIRING_HONESTY) + '</p>'
      + (pairErr
        ? '<p>配对状态读取失败：' + esc(pairErr) + '</p>'
        : '<p aria-live="polite">' + esc(lastNote || (pair && pair.note) || '状态未知') + '</p>'
          + (pair && pair.active && pair.expires_at
            ? '<p class="b9r-muted">' + esc(formatExpiry(pair.expires_at)) + '</p>' : ''))
      + '<div class="b9r-row"><button id="b9r-create">生成新配对码</button>'
      + (pair && pair.active ? '<button id="b9r-revoke-code">吊销当前配对码</button>' : '')
      + '<button id="b9r-refresh">刷新</button></div>'
      + '<p class="b9r-muted">配对码 10 分钟失效、同时只有一个有效；生成新的会自动吊销旧的。'
      + '不要把配对码发给不信任的人。</p></section>'
      + '<section class="b9r-card"><h3>已配对的远端设备</h3>'
      + (devErr
        ? '<p>设备列表读取失败：' + esc(devErr) + '</p>'
        : (remotes.length
          ? remotes.map(deviceCard).join('')
          : '<p>还没有远端设备配对成功。</p><p class="b9r-muted">这不是加载失败：'
            + '当前后端只登记了本机（' + localCount + ' 台），远端注册通道未接通前这里会一直为空，'
            + '不会拿示例设备冒充。</p>'))
      + '</section>';

    var create = $('#b9r-create');
    if (create) create.onclick = async function () {
      create.disabled = true; create.textContent = '生成中…';
      try {
        var s = await invokeCmd('cmd_create_pairing_code');
        lastNote = (s && s.note) || '配对码已生成。';
      } catch (e) { lastNote = '生成失败：' + e; }
      render();
    };
    var revokeCode = $('#b9r-revoke-code');
    if (revokeCode) revokeCode.onclick = async function () {
      if (revokeCode.dataset.confirm !== '1') {
        revokeCode.dataset.confirm = '1'; revokeCode.textContent = '确认吊销？再点一次'; return;
      }
      revokeCode.disabled = true;
      try {
        var s = await invokeCmd('cmd_revoke_pairing_code');
        lastNote = (s && s.note) || '配对码已吊销。';
      } catch (e) { lastNote = '吊销失败：' + e; }
      render();
    };
    var refresh = $('#b9r-refresh');
    if (refresh) refresh.onclick = function () { lastNote = ''; render(); };
    body.querySelectorAll('[data-revoke]').forEach(function (btn) {
      btn.onclick = async function () {
        if (btn.dataset.confirm !== '1') {
          btn.dataset.confirm = '1'; btn.textContent = '确认吊销？再点一次'; return;
        }
        btn.disabled = true; btn.textContent = '吊销中…';
        try {
          await invokeCmd('cmd_remove_device', { id: btn.dataset.revoke });
          lastNote = '设备已吊销（移除），不再向它派发任务。';
        } catch (e) { lastNote = '吊销失败：' + e; }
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
    p.innerHTML = '<div class="b9r-row"><h2>远端设备</h2>'
      + '<button id="b9r-close">关闭</button></div><div id="b9r-body">加载中…</div>';
    document.body.append(b, p);
    b.onclick = function () { p.hidden = false; render(); };
    p.querySelector('#b9r-close').onclick = function () { p.hidden = true; };
  }
  document.addEventListener('DOMContentLoaded', mount);
  if (document.readyState !== 'loading') mount();
})();
