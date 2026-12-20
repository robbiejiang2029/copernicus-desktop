// test-notion-sync.cjs —— Notion 真实只读同步路径（官方 Search API，哲学⑪全程守住）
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

// 1. 预设目录：notion 必须已接真实执行路径（不得回退 planned 假入口）
const notion = presets.presets.find(p => p.id === 'notion');
ok(notion, 'notion 预设必须在目录中');
ok(notion.status === 'authentication_ready', 'notion 已接线真实同步，应保持 authentication_ready');
ok(notion.configMode === 'app_credentials', 'notion 内部集成令牌直连，应为 app_credentials');
ok(notion.category === 'global_documents', 'notion 分类归属防漂移');

// 2. Rust 同步：官方 Search API + Notion-Version 头 + 分页 + 哲学⑪诚实口径
ok(daemonRs.includes('https://api.notion.com/v1/search'), '同步应走官方 Search API');
ok(daemonRs.includes('Notion-Version'), '请求应带 Notion-Version 头');
ok(daemonRs.includes('async fn sync_notion_pages'), '缺少 sync_notion_pages');
ok(daemonRs.includes('fn notion_result_to_item'), '缺少解析纯函数 notion_result_to_item');
ok(daemonRs.includes('"notion" => sync_notion_pages'), 'cmd_sync_channel_data 应分发 notion');
ok(daemonRs.includes('"notion" | "todoist" | "linear"'), '同步入口 provider 白名单应含 notion');
ok(/NOTION_SYNC_ITEM_LIMIT: usize = \d+/.test(daemonRs), '应有同步条目上限常量');
ok(daemonRs.includes('"notion_{object_type}:{id}"'), 'remote_id 形态 notion_{type}:{id}');
ok(/archived"\)\.and_then\(\|value\| value\.as_bool\(\)\) == Some\(true\)/.test(daemonRs),
   '已归档条目应如实跳过');
ok(/in_trash/.test(daemonRs), '回收站条目应如实跳过');
ok(daemonRs.includes('notion_database_result_parses_title_url_and_type'),
   '应有 database 解析单测');
ok(daemonRs.includes('notion_missing_or_empty_title_returns_none_without_guessing'),
   '应有无标题不猜单测');

// 3. 认证测试：官方 /users/me 自检 + 失败分类
ok(daemonRs.includes('https://api.notion.com/v1/users/me'), '认证测试应走官方 /users/me');
ok(daemonRs.includes('"notion" => body.get("object").and_then(|value| value.as_str()) == Some("user")'),
   'notion 认证成功判定应基于 object=user');
ok(/"notion" => \{[\s\S]*?rate_limited[\s\S]*?ChannelFailureKind::Transient/.test(connectionRs),
   'connection.rs 失败分类应含 notion 分支（限流=暂时失败）');
ok(daemonRs.includes('"notion" => Some("https://www.notion.so/my-integrations")'),
   '控制台 URL 白名单应含 notion');
ok(daemonRs.replace(/\n/g, '').includes('"feishu" | "wecom" | "slack" | "notion"'),
   '保存校验 provider 白名单应含 notion');

// 4. 云端预设目录：notion 加入本机可执行白名单（云端可声明，无执行路径 id 仍降级）
ok(/LOCAL_EXECUTABLE_PRESETS[\s\S]*?"notion"/.test(cloudPresetsRs) ||
   /const EXEC[\s\S]*?"notion"/.test(cloudPresetsRs),
   'cloud_presets 本机可执行白名单应含 notion');
ok(cloudPresetsRs.includes('entry_keeps_status_for_locally_executable_id'),
   '白名单 keep-status 测试应保留');

// 5. 前端：下拉/标签/同步按钮/说明卡步骤/控制台直达，全部真实接线
ok(html.includes('<option value="notion">Notion</option>'), '通道服务下拉应含 Notion');
ok(html.includes("slack:'Slack',notion:'Notion'"), '通道标签映射应含 notion');
ok(html.includes("config.provider === 'notion' ? uiText('同步页面')"),
   'notion 同步按钮应渲染「同步页面」');
ok(html.includes("config.provider === 'notion' ? uiText('个页面')"),
   'notion 同步计数单位应为「个页面」');
ok(/notion: \[/.test(html), '说明卡应给 Notion 真实凭证步骤（内部集成）');
ok(html.includes("notion: 'https://www.notion.so/my-integrations'"),
   '前端控制台直达映射应含 notion');

// 6. i18n：新键存在且为 7 列（zh-CN 为键，共八语言）
for (const key of ['"同步页面"', '"个页面"']) {
  ok(langs.includes(key), `languages.js 缺 ${key} 键`);
  const escaped = key.slice(1, -1);
  const lineMatch = langs.match(new RegExp(`\\n\\s*"${escaped}": \\[(.*?)\\]`));
  ok(lineMatch && lineMatch[1].split(',').length === 7, `${escaped} 应有 7 列翻译`);
}

console.log(`test-notion-sync: ${passed} checks passed`);
