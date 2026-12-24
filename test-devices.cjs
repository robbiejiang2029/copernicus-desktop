// 设备清单回归：设备卡片渲染、本机无移除按钮、远端移除接真实命令、状态徽标正确。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const start = html.indexOf('const CONNECTION_STATE_LABELS');
const end = html.indexOf('async function loadConnectionOverview(');
assert.ok(start > 0 && end > start, 'loadDevices 源码切片失败');
const code = html.slice(start, end);

const element = () => ({
  style: {}, children: [], textContent: '', className: '', onclick: null,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; }
});
const target = element();
const removed = [];
let confirmed = true;
const devices = [
  { id: 'local-1', name: 'Copernicus', platform: 'windows', arch: 'x86_64', is_local: true, capabilities: ['chat', 'file_index', 'cli_execution', 'connector_sync'], state: 'connected', recovery_action: null, last_seen_at: '2026-12-17T10:00:00+08:00', identity_lost: false, removed: false, detail_key: null },
  { id: 'remote-1', name: 'Intel Mac', platform: 'macos', arch: 'x86_64', is_local: false, capabilities: ['chat'], state: 'connected', recovery_action: 'open_results', last_seen_at: '2026-12-17T09:58:00+08:00', identity_lost: false, removed: false, detail_key: null },
  { id: 'remote-2', name: '移动设备', platform: 'ios', arch: 'arm64', is_local: false, capabilities: [], state: 'device_offline', recovery_action: 'bring_device_online', last_seen_at: '2026-12-17T08:00:00+08:00', identity_lost: false, removed: false, detail_key: null },
  { id: 'remote-3', name: '测试机', platform: 'macos', arch: 'x86_64', is_local: false, capabilities: [], state: 'disconnected', recovery_action: 'reconnect', last_seen_at: '2026-12-17T09:00:00+08:00', identity_lost: false, removed: true, detail_key: 'detail_device_removed' }
];
const context = vm.createContext({
  uiText: key => key,
  document: {
    getElementById: id => (id === 'device-list' ? target : undefined),
    createElement: element
  },
  async invoke(command, args) {
    if (command === 'cmd_list_devices') return devices;
    if (command === 'cmd_remove_device') { removed.push(args); return null; }
    throw new Error(command);
  },
  confirmInPage: async () => confirmed,
  showToast() {},
  loadDevices: null
});
vm.runInContext(code, context);

(async () => {
  await context.loadDevices();
  assert.equal(target.children.length, 4, '应渲染 4 张设备卡片');
  const [local, online, offline, removedCard] = target.children;

  // 本机：标注"本机"，能力列表与最后在线齐全，不渲染移除按钮。
  assert.match(local.children[1].textContent, /本机/);
  assert.match(local.children[1].textContent, /已连接/);
  assert.match(local.children[2].textContent, /可用能力：/);
  assert.match(local.children[2].textContent, /命令行执行/);
  assert.doesNotMatch(local.children[1].textContent, /windows|x86_64/);
  assert.match(local.children[1].textContent, /Windows/);
  assert.match(local.children[3].textContent, /最后在线：/);
  assert.equal(local.children.length, 4, '本机设备不应渲染移除按钮');

  // 在线远端：有移除按钮，点击走真实命令 cmd_remove_device 并刷新。
  assert.equal(online.children[4].children[0].textContent, '移除');
  await online.children[4].children[0].onclick();
  assert.equal(JSON.stringify(removed), JSON.stringify([{ id: 'remote-1' }]));

  // 用户取消确认时不调用移除命令。
  confirmed = false;
  await offline.children[3].children[0].onclick();
  assert.equal(removed.length, 1, '确认取消不应调用移除命令');
  confirmed = true;

  // 离线远端同样提供移除入口。
  assert.match(offline.children[1].textContent, /目标设备离线/);
  assert.equal(offline.children[3].children[0].textContent, '移除');

  // 已移除设备：状态徽标为已断开，detail 解释后果，不提供移除按钮。
  assert.match(removedCard.children[1].textContent, /已断开/);
  assert.match(removedCard.children[3].textContent, /设备已移除/);
  assert.equal(removedCard.children.length, 4, '已移除设备不应渲染移除按钮');

  console.log('test-devices: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
