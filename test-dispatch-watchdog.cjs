// test-dispatch-watchdog.cjs —— 派活悬挂看门狗（第五轮实机 P2：两入口派活
// 卡「正在处理」6 分钟以上、无步骤、无模型流量，只能手动停止）。
// 锁三件事：计划阶段先落进度不再「暂无结果」；模型通道排队有终态；
// 任务卡显示已等待/无进展提示且有刷新表。读文件先 CRLF 归一化（铁律）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

const daemon = read('src-tauri/src/daemon.rs');
const employees = read('src-tauri/src/employees.rs');
const index = read('src/index.html');
const translations = eval(read('src/languages.js').replace('const translations =', '(').replace(/;\s*$/, '') + ')');

// 后端：计划阶段进度落库 + 事件
ok(daemon.includes('正在理解目标并拆解步骤…'), '计划拆解前先落进度文案');
ok(daemon.indexOf('正在理解目标并拆解步骤…') < daemon.indexOf('crate::task_plan::plan_prompt'),
  '进度落库发生在计划模型调用之前');
// 后端：通道排队超时有终态文案
ok(daemon.includes('模型通道一直被其他任务占用'), '等模型通道超时有诚实终态文案');
ok(/tokio::time::timeout\(\s*std::time::Duration::from_secs\(300\),\s*daemon\.router\.lock\(\),?\s*\)/.test(daemon),
  'router 锁等待带 300 秒超时');
ok(daemon.includes('单步执行超过 10 分钟无响应'), '单步 10 分钟兜底超时仍在');
// updated_at 贯通到前端
ok(employees.includes('pub updated_at: String'), 'TaskItem 带 updated_at');
ok((daemon.match(/updated_at: r\.get\(9\)\?/g) || []).length === 3, '三处 TaskItem 构造都填 updated_at');

// 前端：纯逻辑抽出来真跑
const fnSrc = index.match(/function taskWaitNote\(t\) \{[\s\S]*?\n\}/)[0];
const uiText = s => s;
const taskWaitNote = eval('(' + fnSrc.replace('function taskWaitNote', 'function') + ')');
const iso = msAgo => new Date(Date.now() - msAgo).toISOString();
ok(taskWaitNote({ status: 'running', paused: false, created_at: iso(30e3), updated_at: iso(30e3) }) === '',
  '刚派活不吵人');
ok(taskWaitNote({ status: 'running', paused: false, created_at: iso(2 * 60e3), updated_at: iso(60e3) }) === '已等待 2 分钟',
  '有进展时只报已等待');
ok(taskWaitNote({ status: 'running', paused: false, created_at: iso(6 * 60e3), updated_at: iso(6 * 60e3) })
  .includes('已 6 分钟没有新进展'), '6 分钟无进展明说可能卡住（第五轮场景）');
ok(taskWaitNote({ status: 'running', paused: true, created_at: iso(9 * 60e3), updated_at: iso(9 * 60e3) }) === '',
  '暂停中不报卡住');
ok(taskWaitNote({ status: 'done', paused: false, created_at: iso(9 * 60e3), updated_at: iso(9 * 60e3) }) === '',
  '终态任务不报等待');
ok(taskWaitNote({ status: 'running', paused: false, created_at: 'not-a-date', updated_at: '' }) === '',
  '时间读不出来不编数字');
ok(index.includes('taskWaitTimer = setInterval'), '有 running 任务时起 15 秒刷新表');
ok(index.includes('clearInterval(taskWaitTimer)'), '无 running 任务时停表');

// 文案键七语言齐全且占位符逐列在
for (const k of ['已等待 {minutes} 分钟', '已 {minutes} 分钟没有新进展，可能卡住了；可以点停止后重新派活']) {
  const v = translations[k];
  ok(Array.isArray(v) && v.length === 7 && v.every(x => x.includes('{minutes}')), '文案键七语言+占位符：' + k);
}
console.log(`\n${passed} passed`);
