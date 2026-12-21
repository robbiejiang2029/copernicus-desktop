// test-trust-line.cjs —— 信任线 B12/B3/B1 防回潮契约
// B12：CLI 任务终态枚举一致（done，不再写 completed）
// B3：任务真暂停/真停止——执行路径查标志并打断在途调用/进程
// B1：通道同步数据（source_items）进正文搜索，同空间、未删除才命中
const assert = require('node:assert/strict');
const fs = require('node:fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const employees = fs.readFileSync(`${__dirname}/src-tauri/src/employees.rs`, 'utf8');
const brain = fs.readFileSync(`${__dirname}/src-tauri/src/brain.rs`, 'utf8');

// ── B12 终态枚举一致 ──────────────────────────────────────────────
ok(!/"completed",\s*\n\s*format!\(\s*\n\s*"退出码/.test(daemon),
   'CLI 执行终态不得再写 completed');
ok(/\(\s*\n\s*"done",\s*\n\s*format!\(\s*\n\s*"退出码/.test(daemon),
   'CLI 执行终态应写 done（与 TaskStatus 枚举一致）');
ok(daemon.includes(`"UPDATE tasks SET status='done' WHERE status='completed'"`),
   '存量 completed 行应有迁移归一');
ok(/let status = if status == "completed"\s*\{\s*\n\s*"done"\s*\n\s*\}\s*else\s*\{\s*\n?\s*status\s*\n?\s*\};?/.test(daemon),
   'finish_agent_task 写侧应归一 completed→done');
ok(employees.includes('"done" | "completed" => TaskStatus::Done'),
   'TaskStatus 读侧应兼容历史 completed 行');
ok(daemon.includes("status='done'") && daemon.includes("status IN ('done','failed')"),
   '统计/删除认 done 的既有口径保留');

// ── B3 真暂停/真停止 ──────────────────────────────────────────────
const gateStart = daemon.indexOf('enum TaskExecutionGate');
const spawnStart = daemon.indexOf('fn spawn_task_execution(');
ok(gateStart > 0 && spawnStart > gateStart, '执行闸门应定义在 spawn_task_execution 之前');
const gate = daemon.slice(gateStart, spawnStart);
ok(gate.includes('fn task_execution_gate(') && gate.includes('task_is_active(&status)'),
   '闸门应按任务状态+暂停位推导 Run/Paused/Stopped');
ok(gate.includes('async fn wait_task_interrupted('),
   '应有轮询打断等待（停止/暂停被执行路径感知）');

const spawnEnd = daemon.indexOf('fn should_defer_update(');
const spawn = daemon.slice(spawnStart, spawnEnd);
// 派活多步后闸门在单步执行 run_task_model_step 内，计划与每一步共用。
const stepStart = daemon.indexOf('async fn run_task_model_step(');
ok(stepStart > 0 && stepStart < spawnStart, '单步执行应定义在 spawn_task_execution 之前');
const step = daemon.slice(stepStart, spawnStart);
ok(step.includes('task_execution_gate(&db, task_id, space)'),
   '模型任务每步执行前应查闸门（暂停不发调用、停止直接放弃）');
ok(step.includes('tokio::select!') &&
   step.includes('wait_task_interrupted(app.clone(), task_id.to_string(), space.to_string(), true)'),
   '模型调用中应 select 监听暂停/停止并丢弃在途请求');
ok(step.includes('"task_execution_interrupted"'),
   '打断应写审计，如实记录');
ok(step.indexOf('task_execution_gate') < step.indexOf('chat_with_risk'),
   '闸门检查必须在模型调用之前');
ok(spawn.includes('run_task_model_step('),
   '派活多步应经单步闸门执行，不绕过暂停/停止');

const cliStart = daemon.indexOf('async fn run_cli_adapter(');
const cli = daemon.slice(cliStart, cliStart + 9000);
ok(cli.includes('wait_task_interrupted(app.clone(), task_id.clone(), task_space.clone(), false)'),
   'CLI 进程应监听停止标志（暂停不打断 CLI，如实标注）');
ok(cli.includes('.kill_on_drop(true)'), 'CLI 子进程 kill_on_drop 保留（丢弃 future 即终止）');
ok(cli.includes('"cli_execution_stopped"'), 'CLI 被停止应写审计');
ok(cli.includes('任务已停止，CLI 进程已终止'), 'CLI 被停止应如实返回，不冒充完成');

// ── B1 通道同步进搜索 ─────────────────────────────────────────────
const searchStart = brain.indexOf('pub(crate) fn search_document_text_in_space(');
const searchEnd = brain.indexOf('pub(crate) fn context_for_question_in_space(');
ok(searchStart > 0 && searchEnd > searchStart, '正文搜索函数体应可定位');
const search = brain.slice(searchStart, searchEnd);
ok(search.includes('FROM source_items'), '正文搜索应包含通道同步条目 source_items');
ok(search.includes('deleted=0 AND space=?2'),
   '通道条目只命中同空间未删除行（空间隔离不破）');
ok(search.includes('title LIKE ?1') && search.includes('content LIKE ?1'),
   '通道条目按标题/正文匹配');
ok(search.includes('format!("{provider}：{title}")'),
   '无 source_uri 时以 provider：标题标注来源，不冒充本机路径');
ok(/if let Ok\(mut stmt\) = db\.prepare\(/.test(search),
   '无 source_items 表的旧库应降级跳过，不拖垮文档搜索');
ok(search.includes('FROM indexed_documents'), '本机文档搜索既有路径保留');

console.log(`test-trust-line: ${passed} checks passed`);
