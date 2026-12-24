#!/usr/bin/env node
// 跨天续做回归测试（V3.0 路线图承诺 / 哲学⑥⑧）
const assert = require('assert');
const fs = require('fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; console.log('ok -', msg); }

const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const today = fs.readFileSync('src/today.js', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// ① 后端命令
ok(lib.includes('daemon::cmd_get_day_carryover,'), 'lib.rs 注册 cmd_get_day_carryover');
ok(daemon.includes('pub async fn cmd_get_day_carryover'), '命令实现在位');
ok(daemon.includes("status IN ('pending','running','wait_approval')"), '只取未结束任务（active 状态机口径）');
ok(daemon.includes('item.paused || from_before_today || created_before_today'), '口径：暂停中或今天零点前创建/更新');
ok(daemon.includes('parse_from_rfc3339'), '时间戳显式解析（兼容 Z 与 +00:00）');
ok(daemon.includes('解析失败的记录不丢弃'), '解析失败按跨天处理，不丢工作（注释留痕）');
ok(daemon.includes('.take(5)'), '限量 5 条防刷屏');
ok(daemon.includes('selected_ontology_space'), '按当前空间过滤（生活/工作隔离）');

// ② 前端接线
ok(today.includes("invoke('cmd_get_day_carryover')"), '今天页拉取跨天任务');
ok(today.includes('之前没做完的事'), '专门区块标题');
ok(today.includes('task.paused ?'), '暂停中状态如实标注');
ok(today.includes("invoke('cmd_resume_task'"), '恢复走既有命令（原指令不变）');
ok(today.includes("confirmInPage(uiText('恢复后任务将按原指令继续执行。继续？'))"), '恢复前一次确认（副作用授权，哲学⑥）');
ok(today.includes("'任务已恢复，原指令不变'"), '成功提示复用既有文案');
ok(today.includes("'继续失败：'"), '失败如实展示（继续任务语义，与恢复文件拆键）');
ok(today.includes('refreshToday()'), '恢复后刷新今天页');
ok(today.includes('messages,tasks,approvals,progress,carryover,nightly,connectors,cleaner]'), '拉取失败纳入统一失败态');

// ③ i18n ×7
const keys = ['之前没做完的事', '暂停中', '恢复后任务将按原指令继续执行。继续？', '继续失败：'];
for (const k of keys) {
  const line = langs.split('\n').find(l => l.includes(`"${k}": [`));
  ok(!!line, `i18n 键存在：${k}`);
  ok((line.match(/,/g) || []).length >= 7, `i18n 键 ${k} 七种语言齐全`);
}

// ④ 既有恢复命令语义不被本批改变
ok(daemon.includes('已结束的任务不能恢复'), '结束任务不可恢复的诚实边界保留');
ok(daemon.includes('task_resumed'), '恢复写审计（L1）保留');

console.log(`\n全部通过：${passed} 项断言`);
