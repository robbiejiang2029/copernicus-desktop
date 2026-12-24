// 连接 Agent 回归：卡片渲染、三档切换接真实命令、撤权路径、full_access 诚实警示文案存在。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const start = html.indexOf('const CONNECTION_STATE_LABELS');
const mid = html.indexOf('const AGENT_TIER_LABELS');
const end = html.indexOf('async function loadConnectionOverview(');
assert.ok(start > 0 && mid > start && end > mid, 'loadAgents 源码切片失败');
// loadAgents 现用 taskLabel 把最近任务状态说成人话，真实函数一并抽入。
const taskLabelSrc = html.match(/function taskLabel\(s\) \{[\s\S]*?\n\}/)[0];
const code = taskLabelSrc + '\n' + html.slice(start, end);

const element = () => ({
  style: {}, children: [], textContent: '', className: '', onclick: null,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; }
});
const target = element();
const calls = [];
let confirmed = true;
let promptValue = null;
const agents = [
  { id: 'a1', name: '构建助手', role_key: 'agent_role_cli_adapter', state: 'connected', recovery_action: 'open_results', tier: 'workspace', work_dir: '/Users/me/Projects/demo', budget_used: 3, budget_calls: 10, latest_task: { id: 't1', title: '执行本机 CLI：git', status: 'completed', updated_at: '2026-12-17T10:00:00+08:00' }, health_note_key: 'detail_agent_version_probe_unimplemented', disabled: false },
  { id: 'a2', name: '未授权工具', role_key: 'agent_role_cli_adapter', state: 'awaiting_authorization', recovery_action: 'finish_authorization', tier: 'read_only', work_dir: null, budget_used: 0, budget_calls: null, latest_task: null, health_note_key: 'detail_agent_version_probe_unimplemented', disabled: false },
  { id: 'a3', name: '全权代理', role_key: 'agent_role_cli_adapter', state: 'connected', recovery_action: 'open_results', tier: 'full_access', work_dir: null, budget_used: 1, budget_calls: null, latest_task: null, health_note_key: 'detail_agent_version_probe_unimplemented', disabled: false },
  { id: 'a4', name: '已撤权', role_key: 'agent_role_cli_adapter', state: 'disconnected', recovery_action: 'reconnect', tier: 'read_only', work_dir: null, budget_used: 2, budget_calls: 2, latest_task: null, health_note_key: 'detail_agent_version_probe_unimplemented', disabled: true }
];
const context = vm.createContext({
  uiText: key => key,
  document: {
    getElementById: id => (id === 'agent-list' ? target : undefined),
    createElement: element
  },
  async invoke(command, args) {
    calls.push([command, args]);
    if (command === 'cmd_list_agent_objects') return agents;
    if (command === 'cmd_set_cli_adapter_tier' || command === 'cmd_revoke_cli_adapter') return null;
    throw new Error(command);
  },
  confirmInPage: async () => confirmed,
  askInPage: async () => promptValue,
  showToast() {},
  loadAgents: null
});
vm.runInContext(code, context);

(async () => {
  const lastCall = name => {
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i][0] === name) return calls[i][1];
    return null;
  };
  await context.loadAgents();
  assert.equal(target.children.length, 4, '应渲染 4 张 Agent 卡片');
  const [connected, awaiting, fullAccess, revoked] = target.children;

  // connected（workspace 档位）：状态徽标、档位、目录、预算、最近任务与健康说明齐全。
  assert.match(connected.children[0].textContent, /构建助手/);
  assert.match(connected.children[1].textContent, /已连接/);
  assert.match(connected.children[1].textContent, /授权目录内协作/);
  assert.match(connected.children[1].textContent, /\/Users\/me\/Projects\/demo/);
  assert.match(connected.children[2].textContent, /agent_role_cli_adapter/);
  assert.match(connected.children[3].textContent, /预算（执行次数）：3 \/ 10/);
  assert.match(connected.children[4].children[1].textContent, /设上限/, '预算设置入口应存在（Issue #4-5）');
  assert.match(connected.children[5].textContent, /最近任务：执行本机 CLI：git · 已完成/);
  assert.match(connected.children[6].textContent, /版本探测未实现/);

  // 撤权按钮只出现在 connected 卡片，点击走真实命令 cmd_revoke_cli_adapter 并刷新。
  const actions = connected.children[7];
  assert.equal(actions.children[0].textContent, '撤权');
  await actions.children[0].onclick();
  assert.equal(JSON.stringify(lastCall('cmd_revoke_cli_adapter')), JSON.stringify({ id: 'a1' }));

  // 档位切换：workspace → read_only 直接走 cmd_set_cli_adapter_tier（保留原目录）。
  assert.equal(actions.children[1].textContent, '只读');
  await actions.children[1].onclick();
  assert.equal(JSON.stringify(lastCall('cmd_set_cli_adapter_tier')), JSON.stringify({ id: 'a1', tier: 'read_only', workDir: '/Users/me/Projects/demo' }));

  // 完全访问档位切 workspace 且无目录时，先索要授权目录路径。
  promptValue = '/tmp/new-workspace';
  const fullActions = fullAccess.children[fullAccess.children.length - 1];
  assert.equal(fullActions.children[0].textContent, '撤权');
  const workspaceButton = fullActions.children.find(el => el.textContent === '授权目录内协作');
  assert.ok(workspaceButton, 'full_access 卡片应提供 workspace 档位切换入口');
  await workspaceButton.onclick();
  assert.equal(JSON.stringify(lastCall('cmd_set_cli_adapter_tier')), JSON.stringify({ id: 'a3', tier: 'workspace', workDir: '/tmp/new-workspace' }));

  // full_access 卡片必须包含诚实警示：本地进程无 OS 级沙箱隔离。
  const warning = fullAccess.children.find(el => el.textContent.includes('沙箱隔离'));
  assert.ok(warning, 'full_access 警示文案缺失');
  assert.match(warning.textContent, /没有操作系统级沙箱隔离/);
  assert.match(warning.textContent, /不提供任意磁盘与网络隔离/);
  assert.equal(warning.style.color, 'var(--danger)');

  // awaiting_authorization：不渲染撤权，档位切换提供 workspace（需先给目录）与 full_access。
  const awaitActions = awaiting.children[awaiting.children.length - 1];
  assert.ok(!awaitActions.children.some(el => el.textContent === '撤权'));
  promptValue = '/tmp/auth-dir';
  const authWorkspace = awaitActions.children.find(el => el.textContent === '授权目录内协作');
  await authWorkspace.onclick();
  assert.equal(JSON.stringify(lastCall('cmd_set_cli_adapter_tier')), JSON.stringify({ id: 'a2', tier: 'workspace', workDir: '/tmp/auth-dir' }));
  const tierCallCount = calls.filter(([command]) => command === 'cmd_set_cli_adapter_tier').length;

  // 用户取消输入路径时不调用切换命令。
  promptValue = '';
  await authWorkspace.onclick();
  assert.equal(
    calls.filter(([command]) => command === 'cmd_set_cli_adapter_tier').length,
    tierCallCount,
    '取消输入不应追加切换命令'
  );

  // disconnected（撤权）卡片：状态徽标为已断开，且不渲染任何动作按钮。
  assert.match(revoked.children[1].textContent, /已断开/);
  assert.ok(!revoked.children.some(el => el.children && el.children.length && el.className === 'row'), '撤权卡片不应有动作按钮');

  // 空态：傻瓜化指引 + "自动检测已装 Agent"按钮（）。
  agents.length = 0;
  await context.loadAgents();
  const emptyPanel = target.children[0];
  assert.match(emptyPanel.textContent, /尚未接入任何 Agent/);
  assert.ok(
    emptyPanel.children.some(el => el.textContent === '自动检测已装 Agent'),
    '空态应提供自动检测按钮'
  );

  console.log('test-agent-objects: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
