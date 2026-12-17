// 多智能体与群聊回归（产品定义第七章）：模板渲染、智能体卡片、群聊列表/详情、预算与诚实状态。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const start = html.indexOf('// ── 多智能体与群聊');
const end = html.indexOf('function finishExecution(');
assert.ok(start > 0 && end > start, '多智能体 JS 切片失败');
const code = html.slice(start, end);

const elementMap = new Map();
const el = id => {
  if (!elementMap.has(id)) {
    elementMap.set(id, {
      id, style: {}, children: [], innerHTML: '', textContent: '', value: '', hidden: false,
      dataset: {}, classList: { toggle() {} },
      append(...c) { this.children.push(...c); },
      replaceChildren() { this.children = []; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      scrollIntoView() {}, focus() {}, reset() {}
    });
  }
  return elementMap.get(id);
};

const agents = [
  { id: 'ag1', name: '研究', role_key: 'research', responsibility: '带来源的结论', provider: 'openai', model: '', space: 'work', permission_tier: 'read_only', budget_calls: 5, budget_used: 2, disabled: false },
  { id: 'ag2', name: '写作', role_key: 'writer', responsibility: '产出文稿', provider: 'local', model: '', space: 'work', permission_tier: 'workspace', budget_calls: null, budget_used: 0, disabled: false }
];

const calls = [];
const context = vm.createContext({
  uiText: key => key,
  document: {
    getElementById: el,
    createElement: tag => el('dyn-' + tag + Math.random()),
    querySelectorAll: () => []
  },
  async invoke(command, args) {
    calls.push([command, args]);
    if (command === 'cmd_list_smart_agents') return agents;
    if (command === 'cmd_list_providers') return { active: 'openai', profiles: [{ name: 'openai', model: 'gpt-4o-mini', has_key: true }] };
    if (command === 'cmd_list_group_chats') return [
      { id: 'c1', goal: '整理产品发布材料', status: 'active', round: 2, created_at: '2026-12-17T09:00:00+08:00' },
      { id: 'c2', goal: '一次就够长的目标名称会被截断展示', status: 'ended', round: 0, created_at: '2026-12-17T09:30:00+08:00' }
    ];
    if (command === 'cmd_get_group_chat') return {
      id: 'c1', goal: '整理产品发布材料', space: 'work', status: 'active', round: 2,
      members: [
        { agent_id: 'ag1', status: 'active', name: '研究', role_key: 'research', responsibility: '带来源的结论', provider: 'openai', model: '' },
        { agent_id: 'ag2', status: 'paused', name: '写作', role_key: 'writer', responsibility: '产出文稿', provider: 'local', model: '' }
      ],
      messages: [
        { id: 'm1', round: 1, sender: 'ag1', kind: 'statement', content: '材料在 docs/，来源为资料库', provider: 'openai', model: 'gpt-4o-mini', created_at: '' },
        { id: 'm2', round: 1, sender: 'moderator', kind: 'decision', content: '【决定】采用提纲 A', provider: 'openai', model: '', created_at: '' },
        { id: 'm3', round: 2, sender: 'ag2', kind: 'failed', content: '预算已用尽，本轮跳过发言', provider: 'local', model: '', created_at: '' }
      ],
      delivery: null
    };
    if (command === 'cmd_save_smart_agent' || command === 'cmd_delete_smart_agent' || command === 'cmd_start_group_chat' || command === 'cmd_set_group_member_status' || command === 'cmd_group_chat_round' || command === 'cmd_end_group_chat') return null;
    throw new Error('unexpected command: ' + command);
  },
  showToast() {},
  agentTemplateKey: 'custom',
  esc: s => String(s ?? ''),
  escAttr: s => String(s ?? '')
});
// AGENT_TEMPLATES 在切片内定义；workMode 由切片的 agentSpace() 读取（undefined → work）
context.workMode = 'work';
vm.runInContext(code, context);

(async () => {
  // 1) 模板渲染：7 个模板按钮
  context.renderAgentTemplates();
  const tplHtml = el('agent-templates').innerHTML;
  assert.equal((tplHtml.match(/data-template=/g) || []).length, 7, '应有 7 个模板按钮');
  assert.ok(tplHtml.includes('写作') && tplHtml.includes('资料整理') && tplHtml.includes('自定义'));

  // 2) 智能体列表：预算披露 + 编辑/删除按钮
  await context.loadSmartAgents();
  const listHtml = el('agent-list').innerHTML;
  assert.ok(listHtml.includes('研究') && listHtml.includes('带来源的结论'), '智能体卡片应含名称与职责');
  assert.ok(listHtml.includes('2 / 5'), '预算应披露 已用/上限');
  assert.ok(listHtml.includes('不限'), '无上限应显示不限');
  assert.ok(listHtml.includes('editSmartAgent') && listHtml.includes('deleteSmartAgent'));

  // 3) 群聊列表：轮次与诚实状态
  await context.renderGroupChatList();
  const chatListHtml = el('group-chat-list').innerHTML;
  assert.ok(chatListHtml.includes('第2') || chatListHtml.includes('第 2') || /第\s*2/.test(chatListHtml), '应显示轮次');
  assert.ok(chatListHtml.includes('进行中') && chatListHtml.includes('已结束'), '状态应如实显示');

  // 4) 群聊详情：成员徽章含暂停状态、消息 kind、失败发言与模型披露
  await context.openGroupChat('c1');
  const detail = el('group-chat-detail').innerHTML;
  assert.ok(detail.includes('整理产品发布材料'));
  assert.ok(detail.includes('已暂停'), '暂停成员应有标记');
  assert.ok(detail.includes('预算已用尽'), '失败发言应如实呈现');
  assert.ok(detail.includes('openai'), '云端发言应披露 provider');
  assert.ok(detail.includes('本机模型'), '本地发言应披露本机模型');
  assert.ok(detail.includes('推进一轮') && detail.includes('生成交付记录'), 'active 群聊应有推进与交付按钮');

  // 5) 推进一轮走真实命令并刷新
  await context.advanceGroupChat();
  assert.ok(calls.some(([cmd, a]) => cmd === 'cmd_group_chat_round' && a.chatId === 'c1'), '应调用 cmd_group_chat_round');

  // 6) 成员暂停/恢复走真实命令
  await context.setGroupMember('ag2', 'active');
  assert.ok(calls.some(([cmd, a]) => cmd === 'cmd_set_group_member_status' && a.agentId === 'ag2' && a.status === 'active'));

  console.log('multi-agent UI tests passed');
})().catch(e => { console.error(e); process.exit(1); });
