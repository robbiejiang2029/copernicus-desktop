// test-pr22-no-model-echo.cjs —— PR #22 round1 P1/P2 防回潮契约
// P1：无模型派活/对话无终态（无限转圈）→ 前置检查 + failed 终态 + 超时兜底
// P2：派活文字未回显对话流（切页被 loadMessages 抹掉）→ 双容器乐观回显 +
//     原文落对话历史 + 重绘保留 + 失败不删
const assert = require('node:assert/strict');
const fs = require('node:fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const router = fs.readFileSync(`${__dirname}/src-tauri/src/router.rs`, 'utf8');
// index.html 在 Windows 工作区可能为 CRLF 行尾，统一归一为 LF 再做包含断言（防行尾假阴性）。
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8').replace(/\r\n/g, '\n');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');

// ── P1 后端前置检查 ───────────────────────────────────────────────────────
ok(router.includes('pub async fn ensure_model_available('),
  'router 应有无模型前置检查');
ok(router.includes('/api/tags') && router.includes('local_model_installed(&models, &self.local_model)'),
  '本机路由应查真实模型清单，不只看服务在不在');
ok(router.includes('provider.api_key.trim().is_empty()'),
  '云路由应查密钥是否已连接');
ok(router.includes('还没连接 AI 模型'),
  '无模型应诚实提示先连接模型');
ok(router.includes('fn local_model_installed(') &&
   router.includes('local_model_installed_matches_exact_and_untagged_names'),
  '模型清单匹配应有 Rust 单测');
ok(router.includes('ensure_model_available_rejects_cloud_without_key'),
  '云无密钥前置拒绝应有 Rust 单测');

// ── P1 派活/对话终态 ──────────────────────────────────────────────────────
const submit = daemon.slice(daemon.indexOf('pub async fn cmd_submit_intent('),
  daemon.indexOf('pub async fn cmd_chat('));
ok(submit.includes('check_model_available(&app, &input, &risk).await'),
  '提交派活应先查模型可用性');
ok(submit.includes('mark_task_failed_terminal(&app, &task_id, &space, &error, "task_no_model", &risk)'),
  '无模型派活应直接落 failed 终态，不进 running');
ok(daemon.includes('fn mark_task_failed_terminal(') &&
   daemon.includes("status IN ('running','wait_approval','pending')"),
  '终态落库只改未终态任务，不覆盖已停止/已完成');
const spawn = daemon.slice(daemon.indexOf('fn spawn_task_execution('),
  daemon.indexOf('fn should_defer_update('));
ok(spawn.includes('check_model_available(&app, &input, &risk).await'),
  '审批后真正执行前应再查一次模型（等待期间可能断开）');
const chat = daemon.slice(daemon.indexOf('pub async fn cmd_chat('),
  daemon.indexOf('struct ChatExecutionGuard'));
ok(chat.includes('router.ensure_model_available(&conversation, "L0").await?'),
  '首页发送（cmd_chat）应同口径前置检查');
ok(chat.includes('from_secs(240)') && chat.includes('模型超过 4 分钟无响应'),
  '对话应有总超时终态，不无限转圈');

// ── P2 回显 ───────────────────────────────────────────────────────────────
ok(submit.includes("INSERT INTO messages(id,role,content,ts,space) VALUES(?1,'user',?2,?3,?4)"),
  '派活原文应落对话历史，切页/重开仍回显');
ok(html.includes('let optimisticMessages = []') &&
   html.includes('function appendOptimisticMessage('),
  '前端应有乐观回显登记');
ok(html.includes("['chat-messages', 'fs-chat-messages']\n    .map(cid => appendMessage(cid, role, content))"),
  '回显应同步两个对话容器');
const loadMessages = html.slice(html.indexOf('async function loadMessages()'),
  html.indexOf('let legacyChatVersion'));
ok(loadMessages.includes('optimisticMessages.filter(') &&
   loadMessages.includes('pending.forEach(m => appendMessage(cid, m.role, m.content))'),
  'loadMessages 重绘应补回历史还没有的乐观回显（切页不消失）');
const dispatch = html.slice(html.indexOf('async function dispatchTask('),
  html.indexOf('let executionElapsedTimer'));
ok(dispatch.includes("appendOptimisticMessage('user', msg)"),
  '派活提交应立即回显原文');
ok(!dispatch.includes('userMessage?.remove()'),
  '派活失败不得删回显');
ok(dispatch.includes("appendOptimisticMessage('assistant', humanError(error))"),
  '派活失败原因应上屏保留');
ok(dispatch.includes('appendModelConnectButton'),
  '无模型失败应给一键连接入口');
const sendChat = html.slice(html.indexOf('async function sendChat('),
  html.indexOf('// 哲学⑧⑨：对话入口一键派活'));
ok(sendChat.includes("appendOptimisticMessage('user', msg)"),
  '首页发送应立即双容器回显原文');
ok(sendChat.includes("errorText.includes('还没连接 AI 模型')"),
  '对话无模型失败应给连接入口');
ok(html.includes('seconds >= 30') && html.includes("uiText('已等待')"),
  '等待超 30 秒应显示已等待时长');
ok(html.includes('optimisticMessages = []; // 切空间') &&
   html.includes("optimisticMessages = [];\n  await loadMessages();"),
  '切空间/清空对话应清乐观回显，不串空间不复活');
for (const key of ['去连接模型', '已等待', '秒，还在处理；等不及可以点停止']) {
  ok(languages.includes(`"${key}":`), `新文案「${key}」应有多语言条目`);
}

console.log(`test-pr22-no-model-echo: ${passed} checks passed`);
