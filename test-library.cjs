// 「我的资料」浏览优先形态 + 语义索引自动增量回归。
// ①浏览优先：进页即加载概览/本体，连接新文件夹收进高级 details；②自动索引事件如实披露。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const today = fs.readFileSync(`${__dirname}/src/today.js`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');

// ① 浏览优先 DOM：library-stats 在 sources-fold 之前；sources 收在 details 内
const statsAt = html.indexOf('id="library-stats"');
const foldAt = html.indexOf('id="sources-fold"');
assert.ok(statsAt > 0, '缺少 library-stats 概览容器');
assert.ok(foldAt > statsAt, '浏览优先：资料概览应排在连接新文件夹（高级）之前');
const sourcesSection = html.indexOf('id="sources"');
assert.ok(sourcesSection > foldAt, 'sources 表单应位于 details#sources-fold 内');
assert.match(html, /<details class="panel-fold" id="sources-fold">/, 'sources 未收进 details');

// ② switchView('library') 进页自动加载浏览数据，无需任何配置动作
assert.match(html, /if \(v === 'library'\) \{[\s\S]*?loadOntologyStats[\s\S]*?filterOntology[\s\S]*?loadOntologyEdges/, "switchView 未在 library 视图自动加载浏览数据");

// ③ 语义索引自动更新事件：running/complete/failed 如实披露，不编造成功
assert.match(html, /listen\('semantic-index-updated'/, '缺少 semantic-index-updated 监听');
assert.match(html, /资料搜索已是最新/, '缺少完成态文案');
assert.match(html, /资料搜索后台更新未完成：/, '缺少失败态如实文案');
assert.match(html, /资料搜索正在后台自动更新…/, '缺少进行中文案');
assert.ok(!/state === 'failed'[\s\S]{0,200}(success|已完成)/.test(html.slice(html.indexOf("listen('semantic-index-updated'"), html.indexOf("listen('mode-changed'"))), '失败态不得渲染成功文案');

// ④ openLibrary 展开收起的 details，保证跳转不失效
assert.match(today, /function openLibrary\(section\) \{[\s\S]*?sources-fold[\s\S]*?fold\.open = true/, 'openLibrary 未展开 sources-fold');

// ⑤ 后端自动增量触发：扫描完成后 + 启动时（语义索引模块）
const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const semantic = fs.readFileSync(`${__dirname}/src-tauri/src/semantic.rs`, 'utf8');
const lib = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
assert.match(daemon, /spawn_semantic_autobuild\(app, 0\)/, '扫描完成后未触发自动语义索引');
assert.match(lib, /spawn_semantic_autobuild\(handle\.clone\(\), 45\)/, '启动时未延迟触发自动语义索引');
assert.match(semantic, /AUTOBUILD_RUNNING/, '缺少防并发循环守卫');
assert.match(semantic, /has_pending_semantic_documents/, '缺少无待索引文档时静默退出检查');
assert.match(semantic, /"state": "failed", "error": error/, 'Embedding 失败必须如实发事件');

// ⑥ 新语言键 ×7
for (const key of ['连接新文件夹（高级）', '资料搜索正在后台自动更新…', '资料搜索已是最新', '资料搜索后台更新未完成：']) {
  const line = languages.split('\n').find(l => l.includes(`"${key}"`));
  assert.ok(line, `languages.js 缺少键：${key}`);
  const translations = line.slice(line.indexOf('[') + 1, line.lastIndexOf(']')).split('","');
  assert.equal(translations.length, 7, `键「${key}」应恰好 7 个翻译，实际 ${translations.length}`);
}

// ⑦ 内联脚本语法仍完整（沿用白屏事故教训：改动后必须语法校验）
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.ok(scripts.length > 0, '未找到内联脚本');
const tmp = path.join(os.tmpdir(), `cop-library-${process.pid}.js`);
fs.writeFileSync(tmp, scripts.join('\n;\n'), 'utf8');
try {
  execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
} catch (error) {
  assert.fail(`内联脚本语法损坏：${error.stderr}`);
} finally {
  fs.rmSync(tmp, { force: true });
}

console.log('test-library: 7/7 全过');
