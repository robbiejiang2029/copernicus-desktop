// test-channel-failure-classification.cjs —— token 型通道（Todoist/Linear）
// 失败分类与错误文案诚实化（哲学⑪：凭证问题/限流/未知状态不下错误结论）
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const connectionRs = fs.readFileSync('src-tauri/src/connection.rs', 'utf8');
const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');

// 1. connection.rs：channel_failure_kind 应有 linear/todoist 分支
ok(/"linear" => \{[\s\S]*?eq_ignore_ascii_case\("ratelimited"\)[\s\S]*?ChannelFailureKind::Transient/.test(connectionRs),
   'linear 分支应按 extensions.code=RATELIMITED 归暂时失败');
ok(/"linear" => \{[\s\S]*?ChannelFailureKind::AuthRejected/.test(connectionRs),
   'linear 其余错误应按凭证问题处理');
ok(/"todoist" => ChannelFailureKind::AuthRejected/.test(connectionRs),
   'todoist JSON 错误体无机器码字段，不应冒充限流结论');
ok(/\{\s*"code":\s*"RATELIMITED"\s*\}/.test(connectionRs),
   '应有 linear 限流分类单测');
ok(connectionRs.includes('channel_failure_kind("linear", &json!({"errors": [{"message": "boom"}]}))'),
   '应有 linear 缺 extensions.code 不下限流结论的单测');
ok(connectionRs.includes('channel_failure_kind("todoist", &json!({"error": "Forbidden"}))'),
   '应有 todoist 凭证问题单测');

// 2. daemon.rs 测试认证路径：错误体先取原文再解析，非 JSON 按 HTTP 状态分类
ok(daemonRs.includes('fn channel_text_test_error(status: u16, body_text: &str) -> ChannelTestError'),
   '应有非 JSON 错误体按状态分类纯函数');
ok(/401 \| 403 =>[\s\S]*?AuthRejected/.test(daemonRs.split('fn channel_text_test_error')[1] || ''),
   '401/403 应归凭证问题');
ok(daemonRs.includes('serde_json::from_str(&text)'), '测试认证路径应先取原文再解析');
ok(daemonRs.includes('Err(_) => return Err(channel_text_test_error(status.as_u16(), &text))'),
   '解析失败应走按状态分类，不冒充「返回无法解析」');
ok(!/let body: serde_json::Value = response\.json\(\)\.await\.map_err\(\|error\| ChannelTestError \{\s*kind: crate::connection::ChannelFailureKind::Transient,\s*message: format!\("通道返回无法解析/.test(daemonRs),
   '旧的一把梭 json() 解析应已移除');
ok(daemonRs.includes('channel_text_test_error_separates_auth_from_transient'),
   '应有按状态分类单测');

// 3. 同步路径：Todoist 状态检查 + Linear 限流分支
ok(daemonRs.includes('fn todoist_status_error(status: u16, body_text: &str) -> String'),
   'Todoist 同步应有按状态诚实报错纯函数');
ok(/if !status\.is_success\(\) \{[\s\S]*?todoist_status_error\(status\.as_u16\(\), &text\)/.test(daemonRs),
   'Todoist 同步应对非成功状态先报错');
ok(daemonRs.includes('todoist_text_status_error_classifies_by_http_status'),
   '应有 todoist 状态分类单测');
ok(daemonRs.includes('todoist_text_status_error_truncates_long_body'),
   '应有原文片段截断单测');
ok(/eq_ignore_ascii_case\("ratelimited"\)[\s\S]*?"Linear 限流，请稍后重试"/.test(daemonRs),
   'Linear 同步应识别 RATELIMITED 并按限流口径提示');
ok(/errors\[0\]\s*\.get\("extensions"\)\s*\.and_then\(\|extensions\| extensions\.get\("code"\)\)/.test(daemonRs),
   'Linear 同步应读 extensions.code');

// 4. 失败文案链：Linear errors[0].message 应进入测试认证错误信息提取
ok(/\.or_else\(\|\|\s*\{?\s*body\s*\n?\s*\.get\("errors"\)\s*\n?\s*\.and_then\(\|errors\| errors\.get\(0\)\)\s*\n?\s*\.and_then\(\|first\| first\.get\("message"\)\)/.test(daemonRs) ||
   /\.or_else\(\|\| body\s*\.?\n?\s*\.get\("errors"\)[\s\S]{0,120}first\.get\("message"\)/.test(daemonRs),
   'Linear 错误信息应从 errors[0].message 提取');

console.log(`test-channel-failure-classification.cjs: ${passed} checks passed`);
