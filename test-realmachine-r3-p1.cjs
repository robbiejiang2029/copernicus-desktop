const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync('src/index.html', 'utf8').replace(/\r\n/g, '\n');
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const plan = fs.readFileSync('src-tauri/src/task_plan.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');

// P1-A 派活虚报：声称副作用未核实不得落 done，步骤提示词明说无工具。
assert(plan.includes('unverified_side_effect_claim'));
assert(plan.includes('没有文件或系统执行工具'));
assert(daemon.includes('未真正完成'));
assert(daemon.includes('final_status'));
assert(!daemon.includes("status='done',result=?1,updated_at=?2 WHERE id=?3 AND space=?4 AND status='running'"));

// P1-B 审批断头：approval-needed 有监听、任务卡有批准/拒绝、后端自愈补入箱。
assert(html.includes("listen('approval-needed'"));
assert(html.includes('approvalByTask'));
assert(daemon.includes('backfill_missing_task_approvals'));
assert(daemon.includes('pub task_id: Option<String>'));

// P1-C 窗口消失第3次：非显式退出一律拦下唤回、Destroyed 重建、panic 留痕、
// 单实例/托盘回调回主线程。
assert(lib.includes('EXPLICIT_QUIT'));
assert(lib.includes('api.prevent_exit()'));
assert(lib.includes('WindowEvent::Destroyed'));
assert(lib.includes('copernicus-window.log'));
assert(daemon.includes('run_on_main_thread(move || show_main(&h))'));

console.log('realmachine r3 p1x3 ok');
