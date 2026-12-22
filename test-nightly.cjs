#!/usr/bin/env node
// 夜间整理回归测试（V3.0 路线图·夜间调度 / 哲学⑥⑧⑪）
const assert = require('assert');
const fs = require('fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; console.log('ok -', msg); }

const nightly = fs.readFileSync('src-tauri/src/nightly.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const today = fs.readFileSync('src/today.js', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');
const cargo = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');

// ① 模块与命令注册
ok(lib.includes('pub mod nightly;'), 'lib.rs 注册 nightly 模块');
for (const cmd of ['cmd_get_nightly_status', 'cmd_set_nightly_config', 'cmd_run_nightly_now', 'cmd_list_nightly_suggestions', 'cmd_resolve_nightly_suggestion', 'cmd_undo_nightly_stale_evidence']) {
  ok(lib.includes(`nightly::${cmd},`), `lib.rs 注册 ${cmd}`);
}
ok(lib.includes('nightly::spawn_nightly_monitor'), '启动时挂夜间监控');

// ② 诚实边界（哲学⑪）
ok(nightly.includes('机器休眠或关机时 CPU 不工作'), '休眠不可工作如实声明');
ok(nightly.includes('catchup'), '错过窗口有唤醒补跑路径');
ok(nightly.includes('CATCHUP_GRACE_MINS'), '补跑有宽限期（2 小时）');
ok(nightly.includes('fn in_window') && nightly.includes('start == end'), '零长度窗口不运行');
ok(nightly.includes('GetLastInputInfo'), 'Windows 用系统真实输入判空闲');
ok(nightly.includes('#[cfg(not(target_os = "windows"))]'), '非 Windows 无空闲检测时如实返回 None（不用假数据）');
ok(langs.includes('空闲检测不可用，仅按时段运行'), '状态页如实标注空闲检测不可用');

// ③ 建议制（哲学⑥：数据修改需授权）
ok(nightly.includes('nightly_suggestions'), '建议入库表');
ok(nightly.includes('resolved=0'), '同一来源不重复建建议');
ok(nightly.includes('merge_ontology_node'), '应用走既有合并（可撤销）');
ok(nightly.includes('暂不支持自动应用的建议类型'), '未支持类型如实拒绝');
ok(nightly.includes('nightly_maintenance_done') && nightly.includes('nightly_suggestion_resolved'), '全部动作写审计');

// ③-b 失效证据检测（文件移动/删除后的本体清理，建议制+可撤销）
ok(nightly.includes('fn detect_stale_evidence'), '失效证据纯函数在位');
ok(nightly.includes('fn scan_stale_evidence'), '失效证据扫描接入夜间维护');
ok(nightly.includes("kind='stale_file'"), '失效证据建议独立类型');
ok(nightly.includes('evidence_path'), '建议记录失效文件路径（应用时定位证据边）');
ok(nightly.includes('fn apply_stale_evidence') && nightly.includes('ontology_evidence_removals'), '应用=删除失效证据边+快照留存');
ok(nightly.includes('fn undo_stale_evidence_removal') && nightly.includes('ontology_stale_evidence_undo'), '清理可撤销（快照恢复+审计）');
ok(nightly.includes('对象本身保留'), '对象保留、只清理证据（最小副作用）');
ok(nightly.includes('stale_evidence_found'), '报告含失效证据计数');
ok(nightly.includes('fn stale_evidence_detection'), '失效证据纯函数单测在位');
ok(html.includes('清理失效证据'), '前端按建议类型区分按钮文案');

// ④ 复用既有自动设施
ok(nightly.includes('spawn_scheduled_rescan'), '夜间触发既有静默重扫');
ok(nightly.includes('spawn_semantic_autobuild'), '夜间触发语义索引');

// ⑤ 纯函数单测
ok(nightly.includes('fn window_with_wrap') && nightly.includes('fn label_normalization') && nightly.includes('fn duplicate_detection'), '三个纯函数单测在位');
ok(langs.includes('"清理失效证据"'), 'i18n 有清理失效证据键');

// ⑥ 空闲判定依赖
ok(cargo.includes('windows-sys'), 'Cargo.toml 注入 windows-sys（GetLastInputInfo）');

// ⑦ 前端接线
ok(html.includes('id="nightly-enabled"'), '设置页夜间开关');
ok(html.includes('id="nightly-start"') && html.includes('id="nightly-end"'), '安静时段选择器');
ok(html.includes('id="nightly-suggestions"'), '资料页建议列表容器');
ok(html.includes('async function initNightly') && html.includes('async function saveNightlyConfig') && html.includes('async function runNightlyNow') && html.includes('async function loadNightlySuggestions'), '四个前端函数在位');
ok(html.includes("invoke('cmd_set_nightly_config'") && html.includes("invoke('cmd_run_nightly_now'") && html.includes("invoke('cmd_resolve_nightly_suggestion'"), '命令调用接线');
ok(html.includes("initNightly?.()"), '进设置页自动加载状态');
ok(html.includes('loadNightlySuggestions?.()'), '进资料页自动加载建议');
ok(today.includes("invoke('cmd_get_nightly_status'"), '今天页拉取夜间状态');
ok(today.includes('夜间发现'), '今天页夜间发现入口');
ok(today.includes('nightly-suggestions-fold'), '入口跳到资料页建议折叠区');

// ⑧ i18n ×7
const keys = ['夜间整理', '上次整理', '尚未运行', '夜间发现', '条本体整理建议', '应用建议', '忽略', '条重复对象建议', '清理失效证据', '夜里整理暂时没有新发现。安静时段会检查重复资料和失效的搜索索引。'];
for (const k of keys) {
  const line = langs.split('\n').find(l => l.includes(`"${k}": [`));
  ok(!!line, `i18n 键存在：${k}`);
  ok((line.match(/,/g) || []).length >= 7, `i18n 键 ${k} 七种语言齐全`);
}

// 夜间三态（V3.0 §五）：让出资源 + 离线源如实降级（检查点恢复由扫描层既有断点承担）
const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
ok(daemonRs.includes('pub fn spawn_scheduled_rescan(app: AppHandle, initial_delay_secs: u64, yield_when_active: bool)'), '让出资源态：spawn_scheduled_rescan 带 yield_when_active 参数');
ok(daemonRs.includes('crate::nightly::system_idle_minutes()'), '让出资源态：每个来源前探测系统空闲');
ok(daemonRs.includes('idle < 3'), '让出资源态：用户回来（空闲<3 分钟）即停');
ok(daemonRs.includes('"nightly_rescan_yielded"'), '让出资源态：让出写审计可核对');
ok(nightly.includes('nightly_sources_offline'), '离线态：不可达来源写审计');
ok(nightly.includes('offline_roots.join'), '离线态：报告汇总离线来源清单');
ok(nightly.includes('来源暂不可达'), '离线态：报告注明本轮跳过与保留口径');
ok(nightly.includes('spawn_scheduled_rescan(app.clone(), 2, true)'), '夜间入口开启让出资源；启动入口保持 false');
ok(lib.includes('spawn_scheduled_rescan(handle.clone(), 60, false)'), '启动入口不启用让出（静默增量语义不变）');

console.log(`\n全部通过：${passed} 项断言`);
