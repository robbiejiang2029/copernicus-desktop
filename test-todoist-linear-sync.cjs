// test-todoist-linear-sync.cjs —— Todoist/Linear 真实只读同步路径（官方 REST/GraphQL，哲学⑪全程守住）
// 防回潮参照 test-notion-sync.cjs：六处白名单/接线一处都不得悄悄消失。
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const connectionRs = fs.readFileSync('src-tauri/src/connection.rs', 'utf8');
const cloudPresetsRs = fs.readFileSync('src-tauri/src/cloud_presets.rs', 'utf8');
const presets = require('./src/connector-presets.js');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// 1. 预设目录：todoist/linear 必须已接真实执行路径（不得回退 planned 假入口）
const todoist = presets.presets.find(p => p.id === 'todoist');
const linear = presets.presets.find(p => p.id === 'linear');
ok(todoist, 'todoist 预设必须在目录中');
ok(linear, 'linear 预设必须在目录中');
ok(todoist.status === 'authentication_ready', 'todoist 已接线真实同步，应保持 authentication_ready');
ok(linear.status === 'authentication_ready', 'linear 已接线真实同步，应保持 authentication_ready');
ok(todoist.configMode === 'app_credentials' && linear.configMode === 'app_credentials',
   '个人 API 令牌直连，两者均应为 app_credentials');
ok(todoist.category === 'global_productivity', 'todoist 分类归属防漂移');
ok(linear.category === 'global_collaboration', 'linear 分类归属防漂移');

// 2. Rust 同步：官方 REST v2 / GraphQL + 上限 + 截断如实 + 哲学⑪诚实口径
ok(daemonRs.includes('async fn sync_todoist_tasks'), '缺少 sync_todoist_tasks');
ok(daemonRs.includes('async fn sync_linear_issues'), '缺少 sync_linear_issues');
ok(daemonRs.includes('fn todoist_task_to_item'), '缺少解析纯函数 todoist_task_to_item');
ok(daemonRs.includes('fn linear_issue_to_item'), '缺少解析纯函数 linear_issue_to_item');
ok(daemonRs.includes('"todoist" => sync_todoist_tasks'), 'cmd_sync_channel_data 应分发 todoist');
ok(daemonRs.includes('"linear" => sync_linear_issues'), 'cmd_sync_channel_data 应分发 linear');
ok(daemonRs.includes('https://api.todoist.com/rest/v2/tasks'), 'todoist 同步应走官方 REST v2');
ok(daemonRs.includes('https://api.linear.app/graphql'), 'linear 同步应走官方 GraphQL');
ok(/TODOIST_SYNC_LIMIT: usize = \d+/.test(daemonRs), '应有 todoist 同步条目上限常量');
ok(/LINEAR_SYNC_LIMIT: usize = \d+/.test(daemonRs), '应有 linear 同步条目上限常量');
ok(daemonRs.includes('todoist_task:{id}'), 'todoist remote_id 形态 todoist_task:{id}');
ok(daemonRs.includes('linear_issue:{id}'), 'linear remote_id 形态 linear_issue:{id}');
ok(daemonRs.includes('任务超过上限'), 'todoist 截断应如实标注不静默丢弃');
ok(daemonRs.includes('议题达到上限'), 'linear 截断应如实标注不静默丢弃');
ok(daemonRs.includes('todoist_task_parses'), '应有 todoist 解析单测');
ok(daemonRs.includes('linear_issue_parses'), '应有 linear 解析单测');

// 3. 认证测试：官方自检端点 + 非 JSON 错误体按 HTTP 状态诚实分类
ok(daemonRs.includes('https://api.todoist.com/rest/v2/projects'), 'todoist 认证测试应走官方 /projects');
ok(daemonRs.includes('{ viewer { id name } }'), 'linear 认证测试应走官方 viewer 自检');
ok(daemonRs.includes('fn channel_text_test_error'), '应有非 JSON 错误体按状态分类纯函数');
ok(daemonRs.includes('channel_text_test_error_separates_auth_from_transient'),
   '应有认证/暂时失败分类单测');
ok(daemonRs.includes('错误体不保证 JSON'), '应注明先取原文再解析的诚实口径');
ok(/"linear" => \{[\s\S]*?ratelimited[\s\S]*?ChannelFailureKind::Transient/.test(connectionRs),
   'connection.rs linear 分支：官方限流（extensions.code=RATELIMITED）=暂时失败可重试');
ok(/"todoist" => ChannelFailureKind::AuthRejected/.test(connectionRs),
   'connection.rs todoist 分支：JSON 错误体无机器码不冒充限流');

// 4. 白名单收口：保存/同步入口/控制台 URL/云端目录，四处齐备
ok(daemonRs.includes('"slack" | "feishu" | "wecom" | "notion" | "todoist" | "linear"'),
   '保存/同步 provider 白名单应含 todoist/linear');
ok(daemonRs.includes('!channel_sql.contains("\'todoist\'")'), '建表迁移应守护 todoist 枚举不回退');
ok(daemonRs.includes('"todoist" => Some("https://todoist.com/app/settings/integrations/developer")'),
   '后端控制台 URL 白名单应含 todoist');
ok(daemonRs.includes('"linear" => Some("https://linear.app/settings/api")'),
   '后端控制台 URL 白名单应含 linear');
ok(/LOCAL_EXECUTABLE_PRESETS[\s\S]*?"todoist"[\s\S]*?"linear"/.test(cloudPresetsRs),
   'cloud_presets 本机可执行白名单应含 todoist/linear');
ok(cloudPresetsRs.includes('entry_keeps_status_for_locally_executable_id'),
   '白名单 keep-status 测试应保留');

// 5. 前端：下拉/标签/同步按钮/计数单位/说明卡步骤/控制台直达，全部真实接线
ok(html.includes('<option value="todoist">Todoist</option>'), '通道服务下拉应含 Todoist');
ok(html.includes('<option value="linear">Linear</option>'), '通道服务下拉应含 Linear');
ok(html.includes("todoist:'Todoist',linear:'Linear'"), '通道标签映射应含 todoist/linear');
ok(html.includes("config.provider === 'todoist' ? uiText('同步任务')"),
   'todoist 同步按钮应渲染「同步任务」');
ok(html.includes("config.provider === 'linear' ? uiText('同步议题')"),
   'linear 同步按钮应渲染「同步议题」');
ok(html.includes("config.provider === 'todoist' ? uiText('个任务')"),
   'todoist 同步计数单位应为「个任务」');
ok(html.includes("config.provider === 'linear' ? uiText('个议题')"),
   'linear 同步计数单位应为「个议题」');
ok(/todoist: \[/.test(html), '说明卡应给 Todoist 真实凭证步骤');
ok(/linear: \[/.test(html), '说明卡应给 Linear 真实凭证步骤');
ok(html.includes("todoist: 'https://todoist.com/app/settings/integrations/developer'"),
   '前端控制台直达映射应含 todoist');
ok(html.includes("linear: 'https://linear.app/settings/api'"),
   '前端控制台直达映射应含 linear');

// 6. i18n：四个通道文案键存在且为 7 列（zh-CN 为键，共八语言）
for (const key of ['同步任务', '同步议题', '个任务', '个议题']) {
  const lineMatch = langs.match(new RegExp(`\\n\\s*"${key}": \\[(.*?)\\]`));
  ok(lineMatch, `languages.js 缺「${key}」键`);
  ok(lineMatch && lineMatch[1].split(',').length === 7, `「${key}」应有 7 列翻译`);
}

console.log(`test-todoist-linear-sync: ${passed} checks passed`);
