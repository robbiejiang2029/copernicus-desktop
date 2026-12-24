// 傻瓜化体验回归（/§4.4）：保存即自动测试、空态一键检测已装 Agent 并以只读档接入。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');

const slice = (startMarker, endMarker) => {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + 1);
  assert.ok(start > 0 && end > start, `源码切片失败：${startMarker}`);
  return html.slice(start, end);
};

const element = (id) => ({
  id, style: {}, children: [], textContent: '', className: '', value: '', checked: true,
  onclick: null,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; },
  scrollIntoView() {}, focus() {}
});
const elements = {};

(async () => {
  // ---------- 1) 连接器保存即自动测试 ----------
  {
    const code = slice(
      'async function testConnectorAndReport(config)',
      'async function loadConnectionOverview()'
    ) + slice(
      "document.getElementById('connector-editor').onsubmit",
      'function channelProviderLabel(provider)'
    );
    const target = element('connector-config-result');
    elements['connector-config-result'] = target; // 与桥共享同一对象
    const refreshed = [];
    const calls = [];
    let testShouldFail = false;
    const context = vm.createContext({
      uiText: key => key,
      document: {
        getElementById: id => {
          if (!elements[id]) elements[id] = element(id);
          return elements[id];
        }
      },
      async invoke(command, args) {
        calls.push([command, args]);
        if (command === 'cmd_save_connector_config') return { id: 'c9' };
        if (command === 'cmd_test_connector_config') {
          if (testShouldFail) throw new Error('路径不存在');
          return null;
        }
        throw new Error(command);
      },
      loadConnectorConfigs: () => refreshed.push('connectors'),
      loadConnectionOverview: () => refreshed.push('overview'),
      showToast() {},
      humanError: e => String(e && e.message || e)
    });
    vm.runInContext(code, context);

    // 成功路径：保存 → 自动测试 → 刷新连接器与总览。
    await context.document.getElementById('connector-editor').onsubmit({ preventDefault() {} });
    assert.equal(calls[0][0], 'cmd_save_connector_config');
    assert.equal(JSON.stringify(calls[1]), JSON.stringify(['cmd_test_connector_config', { id: 'c9' }]));
    assert.equal(target.textContent, '已保存并自动测试通过');
    assert.deepEqual(refreshed, ['connectors', 'overview'], '保存后应同时刷新连接器与连接总览');

    // 失败路径：保存成功但测试失败时，失败原因直接展示，不让用户自己排查。
    calls.length = 0; refreshed.length = 0; testShouldFail = true;
    await context.document.getElementById('connector-editor').onsubmit({ preventDefault() {} });
    assert.equal(calls[0][0], 'cmd_save_connector_config');
    assert.equal(calls[1][0], 'cmd_test_connector_config');
    assert.match(target.textContent, /已保存，但自动测试失败：/);
    assert.match(target.textContent, /路径不存在/);
    assert.deepEqual(refreshed, ['connectors', 'overview'], '测试失败也应刷新真实状态');
  }

  // ---------- 2) 通道保存即自动测试认证 ----------
  {
    const code = slice(
      "document.getElementById('channel-editor').onsubmit",
      "window.addEventListener('languagechange-ui'"
    );
    const target = element('channel-result');
    elements['channel-result'] = target; // 与桥共享同一对象
    const refreshed = [];
    const calls = [];
    const context = vm.createContext({
      uiText: key => key,
      document: {
        getElementById: id => {
          if (!elements[id]) elements[id] = element(id);
          return elements[id];
        }
      },
      async invoke(command, args) {
        calls.push([command, args]);
        if (command === 'cmd_save_channel_config') return { id: 'k1' };
        if (command === 'cmd_test_channel_config') return { permission_note: null, session_count: null };
        throw new Error(command);
      },
      loadChannelConfigs: () => refreshed.push('channels'),
      loadConnectionOverview: () => refreshed.push('overview'),
      showToast() {},
      humanError: e => String(e && e.message || e)
    });
    vm.runInContext(code, context);

    await context.document.getElementById('channel-editor').onsubmit({ preventDefault() {} });
    assert.equal(JSON.stringify(calls[1]), JSON.stringify(['cmd_test_channel_config', { id: 'k1' }]));
    assert.equal(target.textContent, '已保存并自动测试认证通过');
    assert.deepEqual(refreshed, ['channels', 'overview']);
  }

  // ---------- 3) Agent 空态一键检测与只读接入 ----------
  {
    const code = slice('async function loadAgents()', 'async function loadConnectionOverview(');
    const target = element('agent-list');
    const calls = [];
    const registered = [];
    const agents = [];
    const report = {
      agents: [{ name: 'Codex', executable: 'C:/tools/codex.exe' }],
      default_workspace: 'C:/Users/me'
    };
    const context = vm.createContext({
      uiText: key => key,
      document: {
        getElementById: id => (id === 'agent-list' ? target : undefined),
        createElement: element
      },
      async invoke(command, args) {
        calls.push([command, args]);
        if (command === 'cmd_list_agent_objects') return agents;
        if (command === 'cmd_detect_installed_agents') return report;
        if (command === 'cmd_register_cli_adapter') { registered.push(args); return { id: 'a9' }; }
        throw new Error(command);
      },
      confirmInPage: async () => true,
      askInPage: async () => null,
      showToast() {},
      humanError: e => String(e && e.message || e)
    });
    vm.runInContext(code, context);

    // 空态：指引文案 + 自动检测按钮（桩元素不拼接子节点文本，直接检查子节点）。
    await context.loadAgents();
    const emptyPanel = target.children[0];
    assert.match(emptyPanel.textContent, /尚未接入任何 Agent/);
    const detectBtn = emptyPanel.children.find(el => el.textContent === '自动检测已装 Agent');
    assert.ok(detectBtn, '空态应提供自动检测按钮');

    // 点击检测：渲染发现卡片（只读档说明）+ 一键接入按钮。
    await detectBtn.onclick();
    const found = target.children[0];
    assert.match(found.children[0].textContent, /发现Codex/);
    assert.equal(found.children[1].textContent, 'C:/tools/codex.exe');
    assert.match(found.children[2].textContent, /只读档/);
    const addBtn = found.children[3].children[0];
    assert.equal(addBtn.textContent, '一键接入（只读档）');

    // 一键接入：走真实注册命令，参数为只读最小配置（空参数白名单 + 系统默认目录）。
    await addBtn.onclick();
    assert.equal(registered.length, 1);
    assert.equal(JSON.stringify(registered[0]), JSON.stringify({ name: 'Codex', executable: 'C:/tools/codex.exe', allowedArgs: [], workspace: 'C:/Users/me' }));
    assert.equal(calls[calls.length - 1][0], 'cmd_list_agent_objects', '接入后应刷新 Agent 清单');
  }

  console.log('test-ux-autotest: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
