// Block9 远端设备最小版回归：复用真实配对/设备命令、状态诚实标注、不冒充已连。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const js = fs.readFileSync(`${__dirname}/src/block9-remote.js`, 'utf8');
const css = fs.readFileSync(`${__dirname}/src/block9-remote.css`, 'utf8');
const lib = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
const doc = fs.readFileSync(`${__dirname}/docs/远端设备最小版-评估与说明-2026-12-21.md`, 'utf8');

// 复用的每个命令都必须已在后端注册（不是前端编的命令名）。
for (const cmd of ['cmd_create_pairing_code', 'cmd_revoke_pairing_code',
  'cmd_get_pairing_status', 'cmd_list_devices', 'cmd_remove_device']) {
  assert.ok(js.includes(cmd), `前端应调用 ${cmd}`);
  assert.ok(lib.includes(cmd), `后端 lib.rs 应注册 ${cmd}`);
}

// 诚实标注：未接通就明说，不出现“已连接成功”类冒充文案。
for (const k of ['还没接通配对码兑换', '不代表任何设备已经连上', '还没有远端设备配对成功',
  '不会拿示例设备冒充', '确认吊销？再点一次', '本机上的数据不会被远程删除']) {
  assert.ok(js.includes(k), `缺诚实文案：${k}`);
}
const jsNoNegation = js.replace(/还没有(远端)?设备配对成功/g, '');
assert.ok(!/配对成功|已成功连接|连接成功/.test(jsNoNegation), '不得冒充配对/连接成功');
assert.ok(css.includes('#b9r-panel') && css.includes('#b9r-fab'), '缺面板/FAB 样式');
for (const k of ['兑换', '心跳', '未接通', 'cmd_remove_device']) {
  assert.ok(doc.includes(k), `docs 缺评估要点：${k}`);
}

// 纯函数行为（无 DOM 环境加载，只暴露 window.__block9Remote）。
const window = {};
vm.runInNewContext(js, { window });
const api = window.__block9Remote;
assert.ok(api, '应暴露 __block9Remote 纯函数');

assert.equal(api.stateLabel({ is_local: true, state: 'connected' }), '本机 · 在线');
assert.match(api.stateLabel({ state: 'connected' }), /在线/);
assert.equal(api.stateLabel({ state: 'device_offline' }), '离线');
assert.equal(api.stateLabel({ state: 'disconnected', removed: true }), '已吊销（已移除）');
assert.match(api.stateLabel({ state: 'connected', identity_lost: true }), /身份丢失/);
assert.match(api.stateLabel({ state: 'weird' }), /状态未知/);
assert.equal(api.stateLabel(null), '状态未知');

assert.equal(api.isRevocable({ is_local: false, removed: false }), true);
assert.equal(api.isRevocable({ is_local: true, removed: false }), false, '本机不可吊销');
assert.equal(api.isRevocable({ is_local: false, removed: true }), false, '已吊销不重复吊销');
assert.equal(api.isRevocable(null), false);

assert.equal(api.remoteDevices([
  { id: 'a', is_local: true }, { id: 'b', is_local: false }, null
]).map(d => d.id).join(','), 'b');
assert.equal(api.remoteDevices(null).length, 0);
assert.equal(api.remoteDevices('nope').length, 0);

const now = Date.parse('2026-12-21T16:30:00+08:00');
assert.match(api.formatExpiry('2026-12-21T16:40:00+08:00', now), /约 10 分钟后失效/);
assert.match(api.formatExpiry('2026-12-21T16:20:00+08:00', now), /已过期/);
assert.equal(api.formatExpiry(null, now), '');
assert.equal(api.esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
assert.match(api.PAIRING_HONESTY, /未|还没接通/);

console.log('test-block9-remote: all assertions passed');
