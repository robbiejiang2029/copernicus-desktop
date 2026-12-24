// test-no-model-terminal.cjs —— 无模型/通道占用时派活必落终态（第五轮
// 悬挂补漏：前置检查在看门狗之前排队，任务卡只剩「正在处理」无结果）。
// 锁三件事：检查排队与探活都有超时终态；执行进度先于检查落库；
// 提交建行即带进度、等审批不冒充已在拆解。读文件先 CRLF 归一化（铁律）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

const daemon = read('src-tauri/src/daemon.rs');

// 前置检查：锁等待 300 秒、探活 60 秒，都有诚实终态文案
const checkFn = daemon.slice(daemon.indexOf('async fn check_model_available'),
  daemon.indexOf('fn mark_task_failed_terminal'));
ok(/tokio::time::timeout\(\s*std::time::Duration::from_secs\(300\),\s*daemon\.router\.lock\(\),?\s*\)/.test(checkFn),
  '前置检查等模型通道带 300 秒超时');
ok(checkFn.includes('模型通道一直被其他任务占用'), '通道占用超时有终态文案');
ok(/from_secs\(60\)[\s\S]*ensure_model_available/.test(checkFn), '探活本身带 60 秒兜底');
ok(checkFn.includes('检查 AI 模型是否可用超过 1 分钟无响应'), '探活超时有终态文案');
ok(!/let router = daemon\.router\.lock\(\)\.await;/.test(checkFn), '前置检查无无超时锁等待');

// 执行路径：进度落库在无模型检查之前，检查排队时详情不空白
const spawn = daemon.slice(daemon.indexOf('fn spawn_task_execution'));
ok(spawn.indexOf('正在理解目标并拆解步骤…') < spawn.indexOf('check_model_available(&app'),
  '执行进度先于无模型检查落库');
ok(spawn.includes('mark_task_failed_terminal(&app, &task_id, &space, &error, "task_no_model"'),
  '无模型仍落 failed 终态');

// 提交路径：running 建行即带进度，等审批不冒充
ok(daemon.includes('assistant_mode,result) VALUES(?1,?2,?3,?4,?5,?5,?6,?7,?8)'),
  '提交建行带 result 列');
ok(daemon.includes('if status == "running" { "正在理解目标并拆解步骤…" } else { "" }'),
  '只有 running 带拆解进度，等审批不冒充');
console.log(`\n${passed} passed`);
