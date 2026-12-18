// 0.6 第一批回归：①事实级属性纠错（前后端接线 + 系统治理键守卫）；②文件变更监控。
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const brain = fs.readFileSync(`${__dirname}/src-tauri/src/brain.rs`, 'utf8');
const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const lib = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');
const cargo = fs.readFileSync(`${__dirname}/src-tauri/Cargo.toml`, 'utf8');

// ① 后端：事实纠错命令存在、保留键守卫、审计、撤销
assert.match(brain, /fn correct_ontology_prop_in_space\(/, '缺少事实纠错实现');
assert.match(brain, /RESERVED_PROP_KEYS: \[&str; 10\]/, '缺少保留键守卫常量');
for (const key of ['confidence', 'review_status', 'original_label', 'original_props', 'source']) {
  assert.ok(brain.includes(`    "${key}",`), `保留键缺少 ${key}`);
}
assert.match(brain, /ontology_prop_corrected/, '缺少更正审计事件');
assert.match(brain, /ontology_prop_correction_undone/, '缺少撤销审计事件');
assert.match(brain, /pub async fn cmd_correct_ontology_prop\(/, '缺少 Tauri 命令');
assert.match(lib, /brain::cmd_correct_ontology_prop/, '命令未注册到 lib.rs');
assert.match(brain, /只能修改当前空间的非文件对象/, '缺少空间与文件类型守卫');
assert.match(brain, /该属性由系统治理，不接受事实纠错/, '保留键拒绝文案缺失');

// ② 后端单元测试覆盖：更正+撤销、保留键/空间拒绝、缺失属性增删、文件对象拒绝
assert.match(brain, /fn fact_prop_correction_is_audited_and_undoable\(/, '缺少更正撤销测试');
assert.match(brain, /fn fact_prop_correction_rejects_governed_keys_and_other_spaces\(/, '缺少治理键与空间拒绝测试');
assert.match(brain, /fn fact_prop_correction_can_add_and_remove_absent_props\(/, '缺少缺失属性增删测试');
assert.match(brain, /fn fact_prop_correction_rejects_document_and_directory_nodes\(/, '缺少文件对象拒绝测试');

// ③ 前端：证据面板渲染事实区 + 更正/撤销按钮 + invoke 接线
assert.match(html, /const ONTOLOGY_RESERVED_PROP_KEYS = \['id','kind','space','ts','source','confidence','review_status','reviewed_at','original_label','original_props'\]/, '前端保留键清单与后端不一致');
assert.match(html, /function renderOntologyFacts\(el, nodeId, props\)/, '缺少事实渲染函数');
assert.match(html, /async function correctOntologyProp\(nodeId, key, current, undo\)/, '缺少事实纠错函数');
assert.match(html, /invoke\('cmd_correct_ontology_prop', \{ nodeId, key, value, undo \}\)/, '前端未调用纠错命令');
assert.match(html, /renderOntologyFacts\(el, nodeId, selected\.props \|\| \{\}\)/, '证据面板未接线事实区');
assert.match(html, /undo\.textContent = uiText\('撤销更正'\)/, '撤销按钮文案缺失');

// ④ 文件变更监控：notify 依赖 + watcher 实现 + 启动接线
assert.match(cargo, /^notify = "7"$/m, 'Cargo.toml 缺少 notify 依赖');
assert.match(daemon, /pub fn spawn_fs_watcher\(app: AppHandle, initial_delay_secs: u64\)/, '缺少 FS watcher');
assert.match(daemon, /fn normalize_watch_root\(path: &str\)/, '缺少根目录规范化（\\\\?\\ 前缀）');
assert.match(daemon, /notify::recommended_watcher\(tx\)/, '未创建监听器');
assert.match(daemon, /recv_timeout\(std::time::Duration::from_secs\(15\)\)/, '缺少 15s 事件静默窗口');
assert.match(daemon, /recv_timeout\(std::time::Duration::from_secs\(600\)\)/, '缺少 600s 自愈周期');
assert.match(daemon, /index_scan_running[\s\S]{0,120}continue; \/\/ 扫描进行中：诚实跳过本轮/, '扫描进行中未诚实跳过');
assert.match(daemon, /p\.starts_with\(normalize_watch_root\(r\)\)/, '事件路径未做根目录前缀匹配');
assert.match(lib, /spawn_fs_watcher\(handle\.clone\(\), 90\)/, '启动时未接线 FS watcher');

// ⑤ 语言键 ×7
const keys = ['事实属性（资料里识别到的信息，可以更正）', '撤销更正', '更正', '撤销这条事实的更正，恢复资料里最初识别到的值？', '更正这条事实的值：', '已撤销这条事实的更正', '事实已更正', '事实更正失败：'];
for (const key of keys) {
  const m = languages.match(new RegExp(`"${key.replace(/[（）？：]/g, c => `\\${c}`)}": \\[([^\\]]*)\\]`));
  assert.ok(m, `缺少语言键 ${key}`);
  assert.equal(m[1].split('","').length, 7, `语言键未覆盖 7 语言：${key}`);
}

// ⑥ 内联脚本语法校验（防白屏）
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
assert.doesNotThrow(() => new Function(inline), 'index.html 内联脚本存在语法错误');

console.log('test-ontology-facts: 全部断言通过');
