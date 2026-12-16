// 连接总览回归：状态徽标本地化、detail 透传、恢复按钮只接真实执行路径。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const start = html.indexOf('const CONNECTION_STATE_LABELS');
const end = html.indexOf('async function loadConnectorConfigs(');
assert.ok(start > 0 && end > start, 'loadConnectionOverview 源码切片失败');
const code = html.slice(start, end);

const element = () => ({
  style: {}, children: [], textContent: '', className: '', onclick: null,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; }
});
const target = element();
const invoked = [];
const editedConnectors = [];
const editedChannels = [];
const connectors = [
  { id: 'c1', name: '工作日历', kind: 'calendar_ics', path: '/x', space: 'work', enabled: true, status: 'ready', item_count: 2 },
  { id: 'c2', name: '旧邮箱', kind: 'email_eml', path: '/gone', space: 'work', enabled: true, status: 'ready', item_count: 0 }
];
const channels = [
  { id: 'k1', name: '公司飞书', provider: 'feishu', account_id: 'a', space: 'work', enabled: true, status: 'ready', has_secret: false }
];
const context = vm.createContext({
  uiText: key => key,
  document: {
    getElementById: id => (id === 'connection-overview' ? target : undefined),
    createElement: element
  },
  async invoke(command, args) {
    invoked.push({ command, args });
    switch (command) {
      case 'cmd_list_connection_objects':
        return [
          { id: 'c1', kind: 'application', preset_id: 'local_ics', name: '工作日历', space: 'work', enabled: true, state: 'connected', recovery_action: 'open_results', detail: null, detail_key: 'detail_connector_empty_folder' },
          { id: 'c2', kind: 'application', preset_id: 'local_eml', name: '旧邮箱', space: 'work', enabled: true, state: 'temporarily_failed', recovery_action: 'retry', detail: null },
          { id: 'k1', kind: 'application', preset_id: 'feishu', name: '公司飞书', space: 'work', enabled: true, state: 'awaiting_authorization', recovery_action: 'finish_authorization', detail: null },
          { id: 'k2', kind: 'application', preset_id: 'slack', name: '测试Slack', space: 'life', enabled: false, state: 'unsupported_platform', recovery_action: null, detail: null }
        ];
      case 'cmd_list_connector_configs': return connectors;
      case 'cmd_list_channel_configs': return channels;
      case 'cmd_test_connector_config': return null;
      case 'cmd_test_channel_config': return null;
      default: throw new Error(command);
    }
  },
  editConnectorConfig: config => editedConnectors.push(config.id),
  editChannelConfig: config => editedChannels.push(config.id),
  showToast() {},
  loadConnectorConfigs() {},
  loadChannelConfigs() {}
});
vm.runInContext(code, context);

(async () => {
  await context.loadConnectionOverview();

  // 四张卡片，无对象时才有空态文案。
  assert.equal(target.children.length, 4);

  const [connected, failed, waiting, unsupported] = target.children;

  // 已连接：状态为“已连接”，空文件夹说明经稳定 detail_key 本地化，不渲染按钮（open_results 无真实路径）。
  assert.match(connected.children[1].textContent, /已连接/);
  assert.match(connected.children[2].textContent, /detail_connector_empty_folder/);
  assert.equal(connected.children.length, 3, '已连接对象不应渲染恢复按钮');

  // 暂时失败：唯一动作是测试（真实命令路径）。
  assert.match(failed.children[1].textContent, /暂时失败/);
  assert.equal(failed.children[2].children[0].textContent, '测试');
  await failed.children[2].children[0].onclick();
  // vm 沙箱对象与主 realm 原型不同，deepStrictEqual 会误报，用 JSON 比较。
  assert.equal(JSON.stringify(invoked.filter(i => i.command === 'cmd_test_connector_config')), JSON.stringify([{ command: 'cmd_test_connector_config', args: { id: 'c2' } }]));

  // 等待授权：唯一动作是编辑（真实路径：填写密钥），不假装已连接。
  assert.match(waiting.children[1].textContent, /等待完成授权/);
  assert.equal(waiting.children[2].children[0].textContent, '编辑');
  await waiting.children[2].children[0].onclick();
  assert.deepEqual([...editedChannels], ['k1']);

  // 平台不支持：只有状态说明，无按钮。
  assert.match(unsupported.children[1].textContent, /当前平台不支持/);
  assert.equal(unsupported.children.length, 2, '不支持平台不应渲染恢复按钮');

  assert.deepEqual(editedConnectors, [], '本次没有连接器进入编辑路径');
  console.log('test-connection-overview: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
