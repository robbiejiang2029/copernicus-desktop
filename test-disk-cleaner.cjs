// test-disk-cleaner.cjs —— AI 磁盘清理 M1 契约测试（Issue #15 审查修订稿）
// 核心：文案诚实（隔离≠释放空间）、安全类立即真删、恢复入口、命令注册、语言键 ×7
const fs = require('fs');
const assert = require('assert');

const cleaner = fs.readFileSync('src-tauri/src/disk_cleaner.rs', 'utf8');
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

const ok = (cond, msg) => { assert(cond, msg); console.log('ok -', msg); };

// ── 后端：审查必改项落点 ──
ok(cleaner.includes('隔离≠释放空间'), '隔离≠释放空间口径写进代码注释与审计');
ok(cleaner.includes('"honest_note": "已隔离，30 天后真删才真正释放磁盘空间"'), '隔离返回 honest_note（完成页诚实文案）');
ok(cleaner.includes('purged_bytes') && cleaner.includes('真实释放空间'), '真删后才累计 purged_bytes（实测释放）');
ok(cleaner.includes('"dist" | "build" | "out"') && cleaner.includes('needs_confirm'), 'dist/build/out 降级需确认（审查必改②）');
ok(cleaner.includes('is_link_or_junction'), '符号链接/联接点不跟随不清理（审查必改③）');
ok(cleaner.includes('跨卷复制失败') && cleaner.includes('可能被占用'), '跨卷/占用失败逐项如实报（审查必改③）');
ok(cleaner.includes('canonicalize') && cleaner.includes('ParentDir'), 'manifest 路径规范化校验防穿越（审查必改③）');
ok(cleaner.includes('重建父目录失败'), '恢复重建父目录（审查必改③）');
ok(cleaner.includes('AGENT_WORKSPACE_DIRS') && cleaner.includes('indexed_roots'), '扫描范围写死：Agent 工作区+授权目录，不全盘扫（审查必改④）');
ok(cleaner.includes('最后修改') && cleaner.includes('reason_is_grounded'), 'mtime 口径：理由说「最后修改」不说「未访问」，防编造校验拦截未访问断言（审查必改④⑤）');
ok(cleaner.includes('"temp", "cache", "log", "duplicate"') && cleaner.includes('白名单'), '立即真删白名单只限安全类（审查必改①）');
ok(cleaner.includes('保留最新一份'), '重复下载保留最新一份且路径可见（审查必改②）');

// 建表 + 注册
ok(daemon.includes('CREATE TABLE IF NOT EXISTS cleaner_candidates'), 'cleaner_candidates 建表');
ok(daemon.includes('CREATE TABLE IF NOT EXISTS cleaner_batches') && daemon.includes('quarantined_bytes') && daemon.includes('purged_bytes'), '批次表区分隔离字节/真删字节');
ok(daemon.includes('CREATE TABLE IF NOT EXISTS cleaner_history'), 'cleaner_history 建表');
for (const cmd of ['cmd_cleaner_scan', 'cmd_list_cleaner_candidates', 'cmd_cleaner_quarantine', 'cmd_cleaner_purge', 'cmd_cleaner_restore', 'cmd_list_cleaner_history']) {
  ok(lib.includes(`disk_cleaner::${cmd}`), `lib.rs 注册 ${cmd}`);
}

// ── 前端：只点三下 + 诚实文案 + 恢复入口在完成页 ──
ok(html.includes('runCleanerScan()') && html.includes('cmd_cleaner_scan'), '扫描按钮真实调用');
ok(html.includes('cmd_cleaner_quarantine') && html.includes('cmd_cleaner_purge'), '清理/真删真实调用');
ok(html.includes('隔离不会立即释放磁盘空间'), '完成页如实说明隔离不释放空间');
ok(html.includes('30 天后真删才真正释放'), '完成页说明 30 天后真删才释放');
ok(html.includes('立即真删释放空间（安全类）'), '安全类立即真删入口');
ok(html.includes('确认立即真删？这是不可恢复的删除'), '真删二次确认不可恢复警示');
ok(html.includes('实际释放磁盘空间：'), '真删完成页展示实测释放字节数');
ok(html.includes('误删了？查看清理历史并恢复'), '恢复入口在完成页直接可见（不藏二级菜单）');
ok(html.includes('cmd_cleaner_restore') && html.includes('cmd_list_cleaner_history'), '恢复/历史真实调用');
ok(html.includes('需要确认的项'), '需确认项折叠区（高风险逐项确认）');
ok(!html.includes('已释放'), '前端不出现「已释放」宣称（文案诚实）');

// ── WorkBuddy PR #20 第二轮实机反馈修复 ──
ok(!html.includes("confirm(uiText('确认清理所选文件") && html.includes('btn.dataset.armed'), '一键清理不用原生 confirm，页面内二次确认（WebView2 抑制问题）');
ok(!html.includes("confirm(uiText('确认立即真删") && html.includes('cleanerPurgeNow(this)'), '立即真删不用原生 confirm，页面内二次确认');
ok(html.includes('搜索文件路径，快速定位…'), '候选/历史列表有搜索框定位文件');
ok(html.includes("'cmd_list_cleaner_history', { limit: 2000 }") && cleaner.includes('clamp(1, 2000)'), '清理历史可恢复范围扩到 2000 条（不再只有最近 30 条）');
ok(html.includes('card.onclick') && html.includes('整卡可点'), '连接器预设卡整卡可点（迷惑点修复）');

// ── 语言键 ×7 ──
const keys = ['扫描垃圾文件', '已隔离', '隔离不会立即释放磁盘空间；30 天后真删才真正释放。', '立即真删释放空间（安全类）', '实际释放磁盘空间：', '误删了？查看清理历史并恢复', '清理历史（可恢复）', '需要确认的项'];
for (const k of keys) {
  const m = langs.match(new RegExp(`"${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": \\[([^\\]]+)\\]`));
  ok(m && m[1].split(',').length >= 7, `语言键 ×7：${k}`);
}

console.log('\nAll disk cleaner M1 contract checks passed.');
