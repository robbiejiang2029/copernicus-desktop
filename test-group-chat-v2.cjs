// 第七章深化批次回归：人工接管发言 / 成员移出与拉回 / 决定派生任务 / 用户确认事实进本体。
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const ma = fs.readFileSync(`${__dirname}/src-tauri/src/multi_agent.rs`, 'utf8');
const lib = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');

// ① 后端：四个新命令存在并注册
for (const cmd of ['cmd_post_group_user_message', 'cmd_remove_group_member', 'cmd_add_group_member', 'cmd_confirm_group_facts']) {
  assert.match(ma, new RegExp(`pub async fn ${cmd}\\(`), `缺少命令 ${cmd}`);
  assert.ok(lib.includes(`multi_agent::${cmd}`), `${cmd} 未注册到 lib.rs`);
}

// ② 人工接管：发言进记录 + L0 审计；结束群聊不能再发言
assert.match(ma, /fn post_user_message\(/, '缺少人工接管实现');
assert.match(ma, /'group_chat_user_takeover'/, '人工接管缺少审计');
assert.match(ma, /群聊已结束，不能再发言/, '结束群聊发言守卫缺失');
assert.match(ma, /群聊已结束，不能添加成员/, '结束群聊加人守卫缺失');

// ③ 成员移出/拉回：审计 + 同空间未停用校验 + 移出后发言保留
assert.match(ma, /fn remove_member\(/, '缺少移出成员实现');
assert.match(ma, /'group_chat_member_removed'/, '移出缺少审计');
assert.match(ma, /'group_chat_member_added'/, '拉回缺少审计');
assert.match(ma, /INSERT INTO group_chat_members\(chat_id,agent_id,status\) VALUES\(\?1,\?2,'active'\)/, '缺少成员拉回 upsert');
assert.match(ma, /智能体不存在或已停用/, '添加成员资格校验缺失');
assert.match(ma, /status='removed' WHERE chat_id=\?1 AND agent_id=\?2 AND status!='removed'/, '移出未幂等防护');

// ④ 结构化合并：last_merge 迁移 + 存取 + 前端可读
assert.ok(daemon.includes('"ALTER TABLE group_chats ADD COLUMN last_merge TEXT"'), '缺少 last_merge 迁移');
assert.match(ma, /fn store_merge\(/, '缺少合并结果存储');
assert.match(ma, /store_merge\(&db, &chat_id, merge\)\?;/, '推进轮未存储结构化合并');
assert.match(ma, /"last_merge": last_merge/, 'get_group_chat 未返回 last_merge');

// ⑤ 用户确认事实进本体：只有勾选确认才写入；越界条目跳过
assert.match(ma, /fn confirm_group_facts\(/, '缺少事实确认实现');
assert.match(ma, /'group_chat_fact_confirmed'/, '事实确认缺少审计');
assert.match(ma, /Brain::upsert_node\(db, "fact"/, '事实未写入本体');
assert.match(ma, /越界条目诚实跳过，不静默截断冒充确认/, '越界处理语义缺失');
assert.match(ma, /"review_status": "confirmed"/, '确认事实未带人工确认态');

// ⑥ 后端单测覆盖
assert.match(ma, /fn user_takeover_message_is_recorded_and_audited\(/, '缺少人工接管测试');
assert.match(ma, /fn member_remove_and_readd_are_audited\(/, '缺少成员移出拉回测试');
assert.match(ma, /fn confirmed_facts_enter_ontology_only_as_confirmed\(/, '缺少事实确认测试');
assert.match(ma, /fn stored_merge_is_returned_by_get_group_chat\(/, '缺少合并存储测试');

// ⑦ 前端：真实移出/添加/接管/派生任务/事实确认
assert.match(html, /invoke\('cmd_remove_group_member', \{ chatId: activeGroupChatId, agentId \}\)/, '移出未接命令');
assert.match(html, /invoke\('cmd_add_group_member', \{ chatId: activeGroupChatId, agentId \}\)/, '添加未接命令');
assert.match(html, /invoke\('cmd_post_group_user_message', \{ chatId: activeGroupChatId, content \}\)/, '接管发言未接命令');
assert.match(html, /invoke\('cmd_confirm_group_facts', \{ chatId: activeGroupChatId, facts \}\)/, '事实确认未接命令');
assert.match(html, /以你的身份发言（人工接管）/, '缺少人工接管输入框');
assert.ok(!html.includes('removeGroupMemberSelected'), '旧的移出占位 stub 未清除');
assert.match(html, /merge\.assignments\.map[\s\S]{0,400}createTaskFromInsight\(/, '分工未接任务派生');
assert.match(html, /group-fact-check/, '缺少事实勾选框');
assert.match(html, /本轮事实（勾选后才会存入个人本体）/, '缺少事实确认区标题');
assert.match(html, /loadGroupAddCandidates\(chat\)/, '添加成员候选未加载');

// ⑧ 语言键 ×7
const keys = ['移出', '添加', '添加成员…', '以你的身份发言（人工接管）', '移出成员', '本轮分工', '本轮事实（勾选后才会存入个人本体）', '确认存入本体', '先勾选要存入本体的事实', '事实已确认存入本体：'];
for (const key of keys) {
  const m = languages.match(new RegExp(`"${key.replace(/[（）…：]/g, c => `\\${c}`)}": \\[([^\\]]*)\\]`));
  assert.ok(m, `缺少语言键 ${key}`);
  assert.equal(m[1].split('","').length, 7, `语言键未覆盖 7 语言：${key}`);
}

// ⑨ 内联脚本语法校验（防白屏）
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
assert.doesNotThrow(() => new Function(inline), 'index.html 内联脚本存在语法错误');

console.log('test-group-chat-v2: 全部断言通过');
