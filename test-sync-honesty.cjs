// test-sync-honesty.cjs —— 任务包 2/4 信任线 B8/B9：同步状态说真话
// B8：整理失败/中止不得标已同步（此前 indexDirectory 吞错 + 无条件 mark=状态撒谎）
// B9：通道保存 toast 对齐「认证通过」词汇 + 保存后自动同步（有真实路径的四通道）
const assert = require('assert');
const fs = require('fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');
const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');

// 1. B8：indexDirectory 返回真实成败（成功 true；早退/失败/中止 false）
const idxStart = html.indexOf('async function indexDirectory(');
const idxEnd = html.indexOf('const watchedRoots = new Set();');
const idx = html.slice(idxStart, idxEnd);
ok(idxStart >= 0 && idxEnd > idxStart, 'indexDirectory 函数体应可定位');
ok((idx.match(/return false;/g) || []).length >= 4,
   '空路径/扫描占用/用户取消/整理失败各早退路径应返回 false');
ok(/return true;/.test(idx), '整理成功应返回 true');
ok(/整理未完成/.test(idx), '失败应如实展示原因');

// 2. B8：连接器「同步」按钮只在整理成功后标记已同步
const syncBtn = html.slice(html.indexOf("button(uiText('同步'), async () => {"),
                          html.indexOf("button(uiText('删除'), async () => {"));
ok(/if \(!indexed\) \{ await loadConnectorConfigs\(\); return; \}/.test(syncBtn),
   '整理失败不得走到 cmd_mark_connector_synced');
ok(syncBtn.indexOf('cmd_mark_connector_synced') > syncBtn.indexOf('if (!indexed)'),
   '标记已同步必须在成败判定之后');
ok(/cmd_mark_connector_synced/.test(html), '既有同步标记路径保留');

// 3. B9：通道保存/测试认证播报对齐「认证通过」，不冒充「已连接」
ok(/uiText\('认证通过'\)/.test(html), '通道认证成功播报应使用「认证通过」');
ok(!/showChannelTestResult[\s\S]{0,400}uiText\('已连接'\)/.test(html),
   '通道测试认证播报不得再报「已连接」');
ok(html.includes("uiText('已连接，但第三方账号缺权限')"),
   '缺权限独立态播报保留（范式库词汇）');

// 4. B9：保存后自动同步——四通道真实路径才触发，失败如实展示不冒充
ok(/if \(\['slack','feishu','wecom','notion','todoist','linear'\]\.includes\(saved\.provider\)\)/.test(html),
   '自动同步只对有真实同步路径的 provider 触发');
ok(/invoke\('cmd_sync_channel_data',\{id:saved\.id\}\)/.test(html), '保存后应调用真实同步命令');
ok(html.includes("uiText('首次自动同步失败：')"), '首次自动同步失败应如实展示');
ok(daemonRs.includes('sync_notion_pages') && daemonRs.includes('sync_wecom_contacts'),
   '后端四通道同步路径真实存在（自动同步不是画假流程）');

// 5. i18n：新键存在且为 7 列（zh-CN 为键，共八语言）
for (const key of ['"认证通过"', '"首次自动同步失败："']) {
  ok(langs.includes(key), `languages.js 缺 ${key} 键`);
  const escaped = key.slice(1, -1);
  const lineMatch = langs.match(new RegExp(`\\n\\s*"${escaped.replace(/[：]/g, m => '\\' + m)}": \\[(.*?)\\]`));
  ok(lineMatch && lineMatch[1].split(',').length === 7, `${escaped} 应有 7 列翻译`);
}
// 复用键仍在
for (const key of ['"已同步"', '"个成员"', '"条消息"', '"个页面"']) {
  ok(langs.includes(key), `languages.js 复用键 ${key} 应保留`);
}

console.log(`test-sync-honesty: ${passed} checks passed`);
