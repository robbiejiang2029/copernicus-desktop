// 基础能力授权清单回归：状态徽标、detail 本地化、动作只接真实路径。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const start = html.indexOf('const CONNECTION_STATE_LABELS');
const end = html.indexOf('async function loadConnectionOverview(');
assert.ok(start > 0 && end > start, 'loadPermissionCapabilities 源码切片失败');
const code = html.slice(start, end);

const element = () => ({
  style: {}, children: [], textContent: '', className: '', onclick: null,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; }
});
const target = element();
const grants = [];
const context = vm.createContext({
  uiText: key => key,
  document: {
    getElementById: id => (id === 'permission-capabilities' ? target : undefined),
    createElement: element
  },
  async invoke(command, args) {
    assert.equal(command, 'cmd_set_permission_grant');
    grants.push(args);
    return null;
  },
  loadPermissionCapabilities: null
});
vm.runInContext(code, context);

(async () => {
  const capabilities = [
    { capability_id: 'local.desktop', kind: 'folder', title_key: '桌面文件夹', purpose_key: 'purpose_desktop', scope_key: 'scope_folder', state: 'connected', recovery_action: 'open_results', detail_key: 'detail_permission_granted' },
    { capability_id: 'local.documents', kind: 'folder', title_key: '文档文件夹', purpose_key: 'purpose_documents', scope_key: 'scope_folder', state: 'connectable', recovery_action: 'connect', detail_key: null },
    { capability_id: 'local.downloads', kind: 'folder', title_key: '下载文件夹', purpose_key: 'purpose_downloads', scope_key: 'scope_folder', state: 'disconnected', recovery_action: 'reconnect', detail_key: 'detail_permission_revoked' },
    { capability_id: 'capture.screen', kind: 'capture', title_key: '屏幕捕获', purpose_key: 'purpose_screen', scope_key: 'scope_screen', state: 'unsupported_platform', recovery_action: null, detail_key: 'detail_permission_not_grantable' }
  ];
  context.invoke = async (command, args) => {
    assert.equal(command, 'cmd_set_permission_grant');
    grants.push(args);
    return null;
  };
  context.cmdList = async () => capabilities;
  // loadPermissionCapabilities 内部直接 invoke('cmd_list_permission_capabilities')，用包装拦截。
  const realInvoke = context.invoke;
  context.invoke = async (command, args) => command === 'cmd_list_permission_capabilities' ? capabilities : realInvoke(command, args);

  await context.loadPermissionCapabilities();
  assert.equal(target.children.length, 4, '应渲染 4 张能力卡片');
  const [connected, undecided, revoked, screen] = target.children;

  // 已连接：标题、目的、范围、状态齐全，detail 本地化透传，唯一动作是撤销。
  assert.equal(connected.children[0].textContent, '桌面文件夹');
  assert.match(connected.children[1].textContent, /purpose_desktop/);
  assert.match(connected.children[1].textContent, /已连接/);
  assert.match(connected.children[2].textContent, /已授权。撤销后立即失去对应能力/);
  assert.equal(connected.children[3].children.length, 1);
  assert.equal(connected.children[3].children[0].textContent, '撤销');
  await connected.children[3].children[0].onclick();
  // vm 沙箱对象与主 realm 原型不同，用 JSON 比较避免误报。
  assert.equal(JSON.stringify(grants.at(-1)), JSON.stringify({ capabilityId: 'local.desktop', decision: 'revoked' }));

  // 未决定：默认不授权，无 detail，动作是授权+跳过（动作区在 children[2]）。
  assert.match(undecided.children[1].textContent, /可连接/);
  assert.equal(undecided.children.length, 3);
  assert.equal(undecided.children[2].children.length, 2);
  assert.equal(undecided.children[2].children[0].textContent, '授权');
  await undecided.children[2].children[0].onclick();
  assert.equal(grants.at(-1).capabilityId, 'local.documents');
  assert.equal(grants.at(-1).decision, 'granted');
  assert.equal(grants.length, 2);

  // 已撤销：说明原因，可重新授权。
  assert.match(revoked.children[2].textContent, /已撤销。对应能力立即停用/);
  assert.equal(revoked.children[3].children[0].textContent, '授权');

  // 屏幕捕获：规划能力，只有状态说明，不渲染任何授权按钮。
  assert.match(screen.children[1].textContent, /当前平台不支持/);
  assert.match(screen.children[2].textContent, /当前版本没有此能力/);
  assert.equal(screen.children.length, 3, '不可授权能力不应渲染按钮');

  console.log('test-permission-capabilities: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
