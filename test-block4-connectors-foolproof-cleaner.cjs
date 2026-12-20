// test-block4 —— 1.0 第四块防回潮契约
// ① 连接器扩面真接入 Todoist/Linear + channel_configs CHECK 迁移（Notion 真 bug）
// ② 增量同步游标 + 截断落库/界面提示（A11）
// ③ 傻瓜化：链接授权前端、任务闭环入口、令牌型通道免填标识
// ④ AI 清理防编造 + 水位提醒
const assert = require('node:assert/strict');
const fs = require('node:fs');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const cleaner = fs.readFileSync(`${__dirname}/src-tauri/src/disk_cleaner.rs`, 'utf8');
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const presets = fs.readFileSync(`${__dirname}/src/connector-presets.js`, 'utf8');

// ① 扩面真接入
ok(daemon.includes('sync_todoist_tasks') && daemon.includes('https://api.todoist.com/rest/v2/tasks'), 'Todoist 真同步路径');
ok(daemon.includes('sync_linear_issues') && daemon.includes('https://api.linear.app/graphql'), 'Linear 真同步路径');
ok(daemon.includes('"todoist" =>') && daemon.includes('"linear" =>'), '同步入口接线');
ok(daemon.includes("CHECK(provider IN ('feishu','wecom','slack','notion','todoist','linear'))"), 'CHECK 放行新通道');
ok(daemon.includes('channel_configs_v2'), '旧库 CHECK 迁移重建表');
ok(presets.includes("id: 'todoist', category: 'global_productivity', status: 'authentication_ready'"), 'Todoist 预设如实标可认证');
ok(presets.includes("id: 'linear', category: 'global_collaboration', status: 'authentication_ready'"), 'Linear 预设如实标可认证');
ok(html.includes("quickConnectChannel('todoist')") && html.includes("quickConnectChannel('linear')"), '快连按钮');
ok(daemon.includes('todoist_task_parses_due_and_url') && daemon.includes('linear_issue_parses_state_and_url'), '解析器 Rust 单测');

// ② 增量 + 截断
ok(daemon.includes('pub struct SyncOutcome') && daemon.includes('truncated: bool'), '同步结果含截断标记');
ok(daemon.includes('since_cursor') && daemon.includes('history_body["oldest"]'), 'Slack 增量 oldest');
ok(daemon.includes('"start_time"'), '飞书增量 start_time');
ok(daemon.includes('truncated,sync_note') || daemon.includes('truncated INTEGER'), '截断落库');
ok(daemon.includes('pub truncated: bool') && daemon.includes('pub sync_note'), '同步摘要暴露截断');
ok(html.includes('cmd_get_channel_sync_summary') && html.includes('本次未同步全部'), '界面截断提示');

// ③ 傻瓜化
ok(html.includes('startChannelLinkAuth') && html.includes('cmd_start_channel_oauth'), '链接授权前端接后端');
ok(html.includes('cmd_get_channel_oauth_status') && html.includes('cmd_cancel_channel_oauth'), '授权状态轮询+取消');
ok(html.includes('就这件事继续派活'), '任务闭环续派入口');
ok(daemon.includes('input.account_id = "default"'), '令牌型通道免填应用标识');

// ④ 清理防编造 + 水位
ok(cleaner.includes('pub fn reason_is_grounded'), '理由防编造校验');
ok(cleaner.includes('reason_grounded') && cleaner.includes('"measured"'), '候选带实测事实');
ok(cleaner.includes('alert_level') && cleaner.includes('隔离区已占用超过 5 GB'), '水位分级提醒');
ok(html.includes('alert_level') && html.includes('reason_grounded'), '界面水位横幅+理由降级');
ok(cleaner.includes('reason_grounding_rejects_fabricated'), '防编造 Rust 单测');

console.log(`block4: ${passed} assertions passed`);
