const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const code = [
  html.slice(html.indexOf('let optimisticMessages'), html.indexOf('// ── Provider keys prefill')),
  html.slice(html.indexOf('async function sendChat('), html.indexOf("document.getElementById('chat-send').addEventListener"))
].join('\n');
const bubble = {};
const container = { appendChild() {} };
const input = { value: '工作资料' };
const pending = new Map();
const rendered = [];
const archive = { open: true };
const more = { hidden: true, disabled: false };
const archiveStatus = {};
const query = {value: ''};
const element = () => ({ style: {}, children: [], append(...items) { this.children.push(...items); }, replaceChildren() { this.children = []; } });
const results = element();
const archiveNodes = {'legacy-chat-archive':archive, 'legacy-chat-more':more, 'legacy-chat-status':archiveStatus, 'legacy-chat-results':results};
archiveNodes['legacy-chat-query'] = query;
const context = vm.createContext({
  uiText: key => key,
  ontologySpaceRefreshSeq: 0,
  activeExecution: null,
  lastEscapeAt: 0,
  document: {
    getElementById: id => id === 'chat-input' ? input : (archiveNodes[id] || container),
    createElement: () => ({ ...element(), querySelector: () => bubble }),
    addEventListener() {}
  },
  appendMessage: (...args) => { rendered.push(args); return {}; },
  setInterval: () => 0,
  clearInterval() {},
  showToast() {},
  esc: s => s,
  invoke: cmd => new Promise(resolve => pending.set(cmd, resolve))
});
vm.runInContext(code, context);
(async () => {
  const oldHistory = context.loadMessages();
  const oldReply = context.sendChat('chat-input', 'chat-messages');
  context.ontologySpaceRefreshSeq++;
  pending.get('cmd_get_messages')([{ role: 'user', content: '旧空间' }]);
  pending.get('cmd_chat')('旧空间回复');
  await Promise.all([oldHistory, oldReply]);
  assert.equal(rendered.length, 2); // Pre-switch user echo in both chat containers (PR #22 P2).
  assert.equal(bubble.innerHTML, undefined);
  const current = context.loadMessages();
  const ts = '2026-12-14T08:09:00Z';
  pending.get('cmd_get_messages')([{ role: 'user', content: '生活资料', ts }]);
  await current;
  // History plus the still-pending optimistic echo re-appended (PR #22 P2):
  // switching views must not wipe the just-submitted user text.
  assert.deepEqual(rendered.slice(2), [
    ['chat-messages', 'user', '生活资料', ts],
    ['chat-messages', 'user', '工作资料'],
    ['fs-chat-messages', 'user', '生活资料', ts],
    ['fs-chat-messages', 'user', '工作资料']
  ]);
  const outdated = context.toggleLegacyChatArchive(true);
  const outdatedResolve = pending.get('cmd_list_legacy_messages');
  archive.open = false;
  context.toggleLegacyChatArchive(false);
  outdatedResolve({ messages: [{ content: '迟到的归档' }], next_offset: null });
  await outdated;
  assert.equal(results.children.length, 0);
  archive.open = true;
  const reading = context.toggleLegacyChatArchive(true);
  pending.get('cmd_list_legacy_messages')({messages:[{role:'user',ts:'旧时间',content:'<b>原文</b>'}],next_offset:30});
  await reading;
  assert.equal(results.children[0].children[1].textContent, '<b>原文</b>');
  assert.equal(more.hidden, false);
  const oldPage = context.loadLegacyChatPage();
  const finishOld = pending.get('cmd_list_legacy_messages');
  query.value = '交付';
  const search = context.toggleLegacyChatArchive(true);
  pending.get('cmd_list_legacy_messages')({messages:[{role:'user',content:'交付时间'}],next_offset:null});
  await search;
  finishOld({messages:[{content:'旧搜索'}],next_offset:null});
  await oldPage;
  assert.equal(results.children.length, 1);
  assert.equal(results.children[0].children[1].textContent, '交付时间');
  context.toggleLegacyChatArchive(false);
  assert.equal(query.value, '');
  assert.equal(results.children.length, 0);
  console.log('Chat space UI regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
