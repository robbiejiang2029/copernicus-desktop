// 日常对话模块（src/core-chat.js）纯逻辑 + 后端命令契约测试。
// 只测不依赖 DOM 的部分；挂载交互靠实机截图验收，不在这里假装测过。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const chat = require('./src/core-chat.js');
const src = fs.readFileSync(path.join(__dirname, 'src/core-chat.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'src/core-chat.css'), 'utf8');
const libRs = fs.readFileSync(path.join(__dirname, 'src-tauri/src/lib.rs'), 'utf8');

let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('ok -', name); }

// ── 模式人话 ──────────────────────────────────────────────────────────
ok('聊天/派活说明说清区别', () => {
  assert.match(chat.modeInfo('chat').desc, /不会真动你的文件/);
  assert.match(chat.modeInfo('chat').desc, /派活/);
  assert.match(chat.modeInfo('dispatch').desc, /真干活/);
  assert.match(chat.modeInfo('dispatch').desc, /先来问你/);
  assert.equal(chat.modeInfo('dispatch').sendLabel, '派活');
  assert.equal(chat.modeInfo('不存在的模式').key, 'chat');
});

// ── 历史归一 ──────────────────────────────────────────────────────────
ok('历史只认 user/assistant，脏数据丢弃', () => {
  assert.deepEqual(chat.normalizeMessages(null), []);
  assert.deepEqual(chat.normalizeMessages('x'), []);
  assert.deepEqual(
    chat.normalizeMessages([
      { role: 'user', content: '你好', ts: '2026-12-24T01:00:00Z' },
      { role: 'system', content: '内部提示', ts: '' },
      { role: 'assistant', content: '  ', ts: '' },
      { role: 'assistant', content: 42 },
      null,
      { role: 'assistant', content: '在的' },
    ]),
    [
      { role: 'user', content: '你好', ts: '2026-12-24T01:00:00Z' },
      { role: 'assistant', content: '在的', ts: '' },
    ]);
});

// ── 防虚报 ────────────────────────────────────────────────────────────
ok('声称已做事被识别', () => {
  for (const s of ['已创建 report.txt', '文件已保存到桌面', '已经删掉了', '清理完成，共释放 1GB', '已记住你周五开会']) {
    assert.equal(chat.detectClaim(s).claim, true, s);
  }
  assert.ok(chat.detectClaim('已创建 x').matched.includes('已创建'));
});
ok('正常回复/已纠正/任务结果不误报', () => {
  assert.equal(chat.detectClaim('你好，今天想做什么？').claim, false);
  assert.equal(chat.detectClaim('').claim, false);
  assert.equal(chat.detectClaim(null).claim, false);
  assert.equal(chat.detectClaim('已创建 x\n\n（说明：普通对话没有真正执行文件或发送操作，以上说法不代表已完成；需要真执行请用派活入口。）').claim, false);
  assert.equal(chat.detectClaim('【任务结果】已创建 report.txt').claim, false);
});
ok('核对提示说清不代表真做、要派活', () => {
  assert.match(chat.CLAIM_WARNING, /不代表真的做了/);
  assert.match(chat.CLAIM_WARNING, /派活/);
});

// ── 错误分类 ──────────────────────────────────────────────────────────
ok('无模型/停止/忙/重试失效/超时分类', () => {
  assert.equal(chat.classifyError('还没连接 AI 模型：本机 AI 没有在运行。先在设置里连接云模型，或安装并打开本机 AI，再派活。').kind, 'no-model');
  assert.equal(chat.classifyError('已停止当前任务').kind, 'stopped');
  assert.equal(chat.classifyError('助手正在处理上一项任务，请先暂停或停止。').kind, 'busy');
  assert.equal(chat.classifyError('只能重试最近一条失败的消息').kind, 'retry-invalid');
  assert.equal(chat.classifyError('模型超过 4 分钟无响应，已停止等待。可以重试，或在设置里换一个模型。').kind, 'timeout');
  assert.equal(chat.classifyError('模型暂不可用：connection refused').kind, 'model-down');
  assert.match(chat.classifyError('已停止当前任务').text, /没有发出去/);
});
ok('技术报错不上屏，后端人话原样保留', () => {
  const tech = chat.classifyError('Error: panic at src/daemon.rs:123:4');
  assert.equal(tech.kind, 'generic');
  assert.doesNotMatch(tech.text, /panic|daemon\.rs/);
  assert.equal(chat.classifyError('该对话已清空').text, '该对话已清空');
  assert.equal(chat.classifyError(new Error('还没连接 AI 模型')).kind, 'no-model');
});

// ── 等待进度 ──────────────────────────────────────────────────────────
ok('等待文案随秒数推进且给停止出路', () => {
  assert.match(chat.waitStage(0), /正在理解/);
  assert.match(chat.waitStage(5), /已等 5 秒/);
  assert.match(chat.waitStage(20), /还在想/);
  assert.match(chat.waitStage(45), /已等 45 秒/);
  assert.match(chat.waitStage(45), /停止/);
  assert.match(chat.dispatchWaitStage(0), /派下去/);
  assert.match(chat.dispatchWaitStage(9), /已等 9 秒/);
});

// ── 模型状态 ──────────────────────────────────────────────────────────
ok('cmd_get_state 判断连没连模型', () => {
  assert.deepEqual(chat.modelStateFromState(null), { known: false, connected: false, label: '' });
  assert.equal(chat.modelStateFromState({ local_model_ok: true, cloud_provider: 'local' }).connected, true);
  assert.equal(chat.modelStateFromState({ local_model_ok: false, cloud_provider: 'deepseek' }).connected, true);
  assert.equal(chat.modelStateFromState({ local_model_ok: false, cloud_provider: 'local' }).connected, false);
  assert.equal(chat.modelStateFromState({ local_model_ok: false, cloud_provider: '' }).known, true);
});

// ── 快捷入口 ──────────────────────────────────────────────────────────
ok('快捷入口六件齐全，导航型（邮件/日程/群聊）不依赖模型', () => {
  assert.deepEqual(chat.QUICK_ACTIONS.map(q => q.label),
    ['今天怎么样', '帮我清理', '记住这件事', '帮我写邮件', '排日程', '发起群聊']);
  assert.equal(chat.QUICK_ACTIONS[0].needsModel, false);
  assert.equal(chat.QUICK_ACTIONS[1].needsModel, false);
  assert.equal(chat.QUICK_ACTIONS[2].needsModel, true);
  assert.deepEqual(chat.QUICK_ACTIONS.filter(q => q.nav).map(q => q.id), ['email', 'schedule', 'group']);
  assert.equal(chat.QUICK_ACTIONS[3].needsModel, false);
  assert.equal(chat.QUICK_ACTIONS[4].needsModel, false);
  assert.equal(chat.QUICK_ACTIONS[5].needsModel, false);
});
ok('记住这件事：空输入填话头，有内容直接发，不重复加前缀', () => {
  assert.deepEqual(chat.rememberPlan(''), { action: 'prefill', text: '记住这件事：' });
  assert.deepEqual(chat.rememberPlan('  '), { action: 'prefill', text: '记住这件事：' });
  assert.deepEqual(chat.rememberPlan('周五下午开会'), { action: 'send', text: '记住这件事：周五下午开会' });
  assert.deepEqual(chat.rememberPlan('记住这件事：周五开会'), { action: 'send', text: '记住这件事：周五开会' });
});
ok('今天怎么样只报真数字', () => {
  const s = chat.summarizeMorning({
    summary: '早上好', pending_approvals: 2, running_tasks: 1,
    recent_tasks: [{ title: '整理下载', status: 'running' }, { title: '写周报', status: 'completed' }],
  });
  assert.match(s, /2 件事等你拍板/);
  assert.match(s, /1 个任务正在做/);
  assert.match(s, /整理下载（正在做）/);
  assert.match(chat.summarizeMorning({ summary: '', pending_approvals: 0, running_tasks: 0, recent_tasks: [] }),
    /没有等你拍板的事/);
  assert.match(chat.summarizeMorning(null), /没查到/);
});
ok('帮我清理只扫描不删，说清', () => {
  const s = chat.summarizeCleanerScan({ candidates: 12, total_bytes: 3 * 1024 ** 3, skipped_links: 2 });
  assert.match(s, /12 个可清理的候选/);
  assert.match(s, /3\.0 GB/);
  assert.match(s, /没有删任何东西/);
  assert.match(chat.summarizeCleanerScan({ candidates: 0, total_bytes: 0 }), /没发现/);
  assert.match(chat.summarizeCleanerScan(null), /没拿到结果/);
});

// ── 输入与发送门 ──────────────────────────────────────────────────────
ok('回车发送、Shift 换行、输入法组字不误发', () => {
  assert.equal(chat.shouldSendOnKey({ key: 'Enter', shiftKey: false, isComposing: false }), true);
  assert.equal(chat.shouldSendOnKey({ key: 'Enter', shiftKey: true, isComposing: false }), false);
  assert.equal(chat.shouldSendOnKey({ key: 'Enter', shiftKey: false, isComposing: true }), false);
  assert.equal(chat.shouldSendOnKey({ key: 'a' }), false);
  assert.equal(chat.shouldSendOnKey(null), false);
});
ok('忙/空/无模型时不能发，状态未知不拦', () => {
  const okModel = { known: true, connected: true };
  assert.equal(chat.canSend({ busy: false, text: '你好', model: okModel }), true);
  assert.equal(chat.canSend({ busy: true, text: '你好', model: okModel }), false);
  assert.equal(chat.canSend({ busy: false, text: '  ', model: okModel }), false);
  assert.equal(chat.canSend({ busy: false, text: '你好', model: { known: true, connected: false } }), false);
  assert.equal(chat.canSend({ busy: false, text: '你好', model: { known: false, connected: false } }), true);
});

// ── 格式化 ────────────────────────────────────────────────────────────
ok('时间与容量格式化', () => {
  assert.equal(chat.formatClock(''), '');
  assert.equal(chat.formatClock('不是时间'), '');
  assert.match(chat.formatClock(new Date().toISOString()), /^\d{2}:\d{2}$/);
  assert.equal(chat.formatBytes(0), '0 B');
  assert.equal(chat.formatBytes(512), '512 B');
  assert.equal(chat.formatBytes(1536), '1.5 KB');
  assert.equal(chat.formatBytes(5 * 1024 ** 2), '5.0 MB');
});

// ── 后端命令契约：用到的命令都真实注册，参数名照签名 ──────────────────
ok('只用真实后端命令且已在 lib.rs 注册', () => {
  const used = [...new Set([...src.matchAll(/invoke\('(cmd_[a-z_]+)'/g)].map(m => m[1]))].sort();
  assert.deepEqual(used, [
    'cmd_chat', 'cmd_cleaner_scan', 'cmd_clear_chat', 'cmd_get_messages',
    'cmd_get_morning_report', 'cmd_get_state', 'cmd_stop_current_chat',
    'cmd_stop_task', 'cmd_submit_intent',
  ]);
  for (const cmd of used) assert.ok(libRs.includes(cmd), `${cmd} 未在 lib.rs 注册`);
});
ok('命令参数名与 Rust 签名一致', () => {
  assert.match(src, /invoke\('cmd_chat', \{ message: text, retry: !!isRetry \}\)/);
  assert.match(src, /invoke\('cmd_submit_intent', \{ input: text \}\)/);
  assert.match(src, /invoke\('cmd_stop_task', \{ id: String\(taskId\) \}\)/);
  assert.match(src, /invoke\('cmd_get_messages'\)/);
  assert.match(src, /invoke\('cmd_stop_current_chat'\)/);
});
ok('挂载接口与防虚报/无模型文案在源码中', () => {
  assert.match(src, /window\.CopernicusChat|CopernicusChat = api/);
  assert.match(src, /mount: mount/);
  assert.match(src, /先连上一个 AI，才能聊天和派活/);
  assert.match(src, /不提前报完成/);
  assert.match(src, /没有删任何东西/);
  // 用户内容只走 textContent，不拼 innerHTML（防注入）
  assert.doesNotMatch(src, /\.innerHTML\s*=/);
});
ok('CSS 黑白灰、无彩色强调', () => {
  assert.doesNotMatch(css, /#(?!111113|fff|f5f5f6|f0f0f1|e3e3e6|d2d2d7|3f3f46|6e6e76|a1a1aa)[0-9a-fA-F]{3,6}\b/);
  assert.match(css, /\.cc-root/);
  assert.match(css, /@media \(max-width: 560px\)/);
});

console.log(`\ncore-chat: ${passed} 组全部通过`);
