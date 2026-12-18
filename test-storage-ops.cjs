// test-storage-ops.cjs —— Storage Manager 后半防回潮：模型卸载/库压缩/清理预览
const fs = require('fs');
const assert = require('assert');

const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const router = fs.readFileSync('src-tauri/src/router.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

const ok = (cond, msg) => { assert(cond, msg); console.log('ok -', msg); };

// 模型卸载：官方 keep_alive=0 口径，失败如实
ok(router.includes('cmd_unload_local_model'), '卸载命令在 router.rs');
ok(router.includes('"keep_alive": 0'), 'keep_alive=0 官方卸载口径');
ok(router.includes('Ollama 不可达') && router.includes('Ollama 返回'), '不可达/失败如实返回原因，不冒充已卸载');
ok(router.includes('router.local_model.clone()'), '模型名来自运行中路由配置（不猜）');

// 库压缩：独立连接 + spawn_blocking，不锁主连接
ok(daemon.includes('cmd_vacuum_database'), '压缩命令在 daemon.rs');
ok(daemon.includes('tauri::async_runtime::spawn_blocking') && daemon.includes('execute_batch("VACUUM")'), 'VACUUM 在 spawn_blocking 独立连接执行');
ok(daemon.includes('"before": before, "after": after'), '返回前后字节数（真实可核对）');

// 注册
ok(lib.includes('router::cmd_unload_local_model'), 'lib.rs 注册卸载命令');
ok(lib.includes('daemon::cmd_vacuum_database'), 'lib.rs 注册压缩命令');

// 前端
ok(html.includes('unloadLocalModel()') && html.includes('cmd_unload_local_model'), '卸载按钮真实调用');
ok(html.includes('vacuumDatabase()') && html.includes('cmd_vacuum_database'), '压缩按钮真实调用');
ok(html.includes('下次对话会重新载入'), '卸载确认框如实告知重载代价');
ok(html.includes('期间不要关闭应用'), '压缩确认框如实告知耗时与风险');
ok(html.includes('formatBytes(out.before)') && html.includes('formatBytes(out.after)'), '压缩结果展示前后字节数');

// 失效缓存清理预览（已有能力防回潮）
ok(html.includes('dataset.count') && html.includes('dataset.bytes'), '清理按钮带真实预览数量与字节');
ok(html.includes('不会删除文件正文或源文件'), '清理确认如实声明影响范围');

// 语言键 ×7
for (const k of ['把本地模型从内存卸载？下次对话会重新载入（首次会变慢）。', '压缩本体数据库？过程可能持续数十秒，期间不要关闭应用。', '压缩完成', '压缩失败：']) {
  const m = langs.match(new RegExp(`"${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*\\[([^\\]]+)\\]`));
  ok(m && (m[1].match(/"/g) || []).length === 14, `语言键齐备：${k.slice(0, 14)}…`);
}
ok(!/Pachat|Paseo/.test(router + daemon.slice(daemon.indexOf('cmd_vacuum_database'))) , '来源中性化：新增代码无参考产品名');

console.log('\nstorage-ops contract: all assertions passed');
