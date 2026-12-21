// test-block3-dispatch-trust-cloud.cjs —— 1.0 第三块防回潮契约
// ① 派活多步（#10）：计划拆解→逐步骤接力→产物文件→验证回链
// ② B2：文件夹授权撤销联动清理 + 索引拦截
// ③ B10：状态机生产路径（syncing/system_restricted/permission_changed/
//    not_detected）+ 未知值校验
// ④ 傻瓜化云模型：粘贴一段码自动拆分校验（真实执行解析器）+ 模型点选
const assert = require('node:assert/strict');
const fs = require('node:fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const daemon = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const taskPlan = fs.readFileSync(`${__dirname}/src-tauri/src/task_plan.rs`, 'utf8');
const connection = fs.readFileSync(`${__dirname}/src-tauri/src/connection.rs`, 'utf8');
const permissions = fs.readFileSync(`${__dirname}/src-tauri/src/permissions.rs`, 'utf8');
const employees = fs.readFileSync(`${__dirname}/src-tauri/src/employees.rs`, 'utf8');
const cloud = fs.readFileSync(`${__dirname}/src/cloud.js`, 'utf8');
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');

// ── ① 派活多步 ────────────────────────────────────────────────────────────
ok(taskPlan.includes('pub fn parse_plan(') && taskPlan.includes('pub fn fallback_steps('),
   '计划解析与确定性兜底拆解应存在');
ok(taskPlan.includes('pub fn compose_artifact(') && taskPlan.includes('pub fn artifact_filename('),
   '产物组装与安全文件名应存在');
const spawn = daemon.slice(daemon.indexOf('fn spawn_task_execution('),
  daemon.indexOf('fn should_defer_update('));
ok(spawn.includes('crate::task_plan::plan_prompt(&input)'), '派活应先拆计划');
ok(spawn.includes('set_task_goal_in_space(&db, &task_id, &input, Some(steps.clone()), &space)'),
   '计划应落库（goal+plan_steps），任务详情可展示');
ok(spawn.includes('crate::task_plan::step_prompt(&input, &steps, index, &outputs)'),
   '每步应带前步产出接力执行');
ok(spawn.includes('std::fs::write(&artifact_path, &artifact_text)'),
   '成果应落真实文件');
ok(spawn.includes('attach_task_artifact_in_space('), '产物应 attach 回链任务');
ok(spawn.includes('record_task_verification_in_space(') && spawn.includes('"产物文件核对"'),
   '应有验证回链（产物文件核对）');
ok(spawn.includes('fallback_unparsed') && spawn.includes('系统兜底拆解'),
   '兜底计划应如实标注来源，不冒充模型计划');
ok(spawn.includes('执行失败') && spawn.includes('已完成'),
   '单步失败应如实报失败步与已完成步，不冒充完成');
ok(daemon.includes('pub plan_steps: Vec<String>'), '任务详情应返回 plan_steps');
ok(html.includes('detail.plan_steps'), '任务详情界面应展示计划步骤');

// ── ② B2 撤销联动 ─────────────────────────────────────────────────────────
ok(daemon.includes('fn purge_indexed_under_folder('), '应有撤销联动清理函数');
ok(daemon.includes('purge_indexed_under_folder(&mut db, &folder)'),
   '撤销/跳过授权应真实触发清理');
ok(daemon.includes('"folder_grant_revoked_purge"'), '清理应写审计');
ok(daemon.includes('pub purged_documents: Option<usize>'),
   '授权结果应回传真实清理条目数');
ok(daemon.includes('fn folder_grant_blocks_index(') &&
   daemon.includes('folder_grant_blocks_index(&db, &canonical, home.as_deref())'),
   '已撤销文件夹再次索引应被拦截');
ok(daemon.includes('revoking_folder_purges_indexed_data_and_blocks_reindex'),
   'B2 应有 Rust 单测覆盖清理+拦截+源文件不动');
ok(html.includes('outcome.purged_documents'), '界面应展示撤销清理结果');
ok(!html.includes('已索引数据可在“我的资料”单独撤权'),
   '旧文案（手动单独撤权）不得残留误导用户');

// ── ③ B10 状态机 ──────────────────────────────────────────────────────────
ok(connection.includes('pub detected: bool') &&
   connection.includes('if !signals.detected'),
   'NotDetected 应有 detected 信号生产路径');
ok(daemon.includes('detected: executable_ok'),
   'Agent 程序缺失应进入 NotDetected（真实信号）');
ok(daemon.includes('syncing: has_secret && syncing') &&
   daemon.includes("status == \"syncing\""),
   'Syncing 应由 source_sync_state 真实信号驱动');
ok(permissions.includes('ConnectionState::SystemRestricted') &&
   permissions.includes('FolderSignal::Denied'),
   '系统拒绝读取应进入 SystemRestricted');
ok(daemon.includes('old_status == "ready"') && daemon.includes('"permission_changed"'),
   'ready 后 scope 被收回应落 permission_changed');
ok(daemon.includes('未知连接状态，拒绝落库'),
   '未知新状态应写侧拒绝落库');
ok(daemon.includes('fn known_connection_status(') &&
   daemon.includes('"detail_unknown_status"'),
   '未知历史状态应带 detail_key 如实标注');
ok(employees.includes('未知状态如实 Err') && employees.includes('pub fn is_known('),
   '未知任务状态不得静默当 pending');
ok(!daemon.includes('.unwrap_or(TaskStatus::Pending)'),
   '读侧未知任务状态不得回退 pending');

// ── ④ 云模型一段码（真实执行解析器） ─────────────────────────────────────
const parserSrc = cloud.slice(cloud.indexOf('function parseCloudPaste('),
  cloud.indexOf('\n(() => {'));
const parseCloudPaste = new Function(`${parserSrc}; return parseCloudPaste;`)();

let r = parseCloudPaste('https://api.example.com/v1 sk-1234567890abcdef');
ok(r && r.url === 'https://api.example.com/v1' && r.key === 'sk-1234567890abcdef',
   '地址+Key 一段应自动拆分');
r = parseCloudPaste('sk-ant-1234567890abcdef');
ok(r && r.key.startsWith('sk-ant-') && r.protocol === 'anthropic',
   '只粘 Key 应识别 Anthropic 协议');
r = parseCloudPaste('OPENAI_API_KEY=sk-abcdefgh12345678\nOPENAI_BASE_URL=https://relay.example.com/v1\nMODEL=gpt-x');
ok(r && r.key === 'sk-abcdefgh12345678' && r.url === 'https://relay.example.com/v1' && r.model === 'gpt-x',
   '环境变量式整段应拆出 Key/地址/模型');
r = parseCloudPaste('{"apiKey":"sk-jsonkey123456","baseUrl":"https://api.deepseek.com","model":"deepseek-chat"}');
ok(r && r.model === 'deepseek-chat' && r.url === 'https://api.deepseek.com',
   'JSON 整段应拆分');
ok(parseCloudPaste('http://evil.example.com/v1 sk-1234567890abcdef') === null,
   '非 https 地址应校验拒绝（localhost 除外）');
ok(parseCloudPaste('short') === null, '过短 Key 应校验拒绝');
ok(parseCloudPaste('') === null, '空粘贴返回 null');
r = parseCloudPaste('http://localhost:11434/v1 localkey123456');
ok(r && r.url.startsWith('http://localhost'), 'localhost http 地址应放行');

ok(cloud.includes("field('key').addEventListener('paste', applyCloudPaste)"),
   'Key 框粘贴应触发一段码拆分');
ok(cloud.includes('function setModelOptions('), '模型应为点选下拉');
ok(html.includes('<select required id="cloud-model">'),
   '模型字段应是点选下拉而非手输框');
ok(!html.includes('cloud-model-options'), '旧 datalist 手输路径应移除');

console.log(`test-block3-dispatch-trust-cloud: ${passed} checks passed`);
