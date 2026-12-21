// 竞品 P0-2 审批超时默认拒绝：契约回归（无 cargo 时守住关键不变量）。
const fs = require('fs'), assert = require('assert');
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const orca = fs.readFileSync('src-tauri/src/block6_orca.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const b6 = fs.readFileSync('src/block6.js', 'utf8');
const b5 = fs.readFileSync('src/block5.js', 'utf8');
const index = fs.readFileSync('src/index.html', 'utf8');
const lang = fs.readFileSync('src/languages.js', 'utf8');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// 时长按风险写死：L3 两小时、L2 一天、L1 三天，不进设置。
ok(/"L3" => 2/.test(daemon), 'L3 截止 2 小时');
ok(/"L2" => 24/.test(daemon), 'L2 截止 24 小时');
ok(/_ => 72/.test(daemon), 'L1 及以下截止 72 小时');

// 每条审批创建路径都带 expires_at，无漏网无限期审批。
const inserts = daemon.match(/INSERT INTO approvals\([^)]*\)/g) || [];
ok(inserts.length >= 3, '审批创建路径齐全: ' + inserts.length);
for (const sql of inserts) ok(sql.includes('expires_at'), 'INSERT approvals 必须带 expires_at: ' + sql.slice(0, 80));
ok(daemon.includes('ALTER TABLE approvals ADD COLUMN expires_at'), '老库补列');
ok(daemon.includes('WHERE expires_at IS NULL'), '老审批回填截止时间');

// 超时 = 没答应不做：落态、审计、任务挂起不失败、竞态原子裁决。
ok(daemon.includes("decision='rejected_timeout'"), '超时落 rejected_timeout');
ok(daemon.includes('approval_timeout_rejected'), '超时写审计');
ok(/UPDATE tasks SET paused=1,result='你没答应，这件事没做。可以重新申请。'/.test(daemon), '任务挂起不失败');
ok(/WHERE id=\?2 AND resolved=0/.test(daemon), '清扫原子条件防竞态重复执行');
ok(!/rejected_timeout[\s\S]{0,200}status='failed'/.test(daemon), '超时不把任务置失败');

// 清扫时机：启动第一件事、每分钟定时、读列表/审批箱/批准前。
ok(lib.includes('sweep_expired_approvals(&d.db.lock().unwrap()'), '启动清扫');
ok(lib.includes('spawn_approval_timeout_sweep'), '启动定时清扫');
ok(/from_secs\(60\)/.test(daemon), '每分钟清扫');
ok(orca.includes('sweep_expired_approvals'), '审批箱读前清扫');
ok((daemon.match(/sweep_expired_approvals\(&db, &chrono::Utc::now\(\)\)/g) || []).length >= 3, '列表/超时列表/重新申请/批准前清扫');

// 重新申请：新审批新截止、旧记录保留、只允许超时件。
ok(daemon.includes('cmd_reapply_approval') && lib.includes('cmd_reapply_approval'), '重新申请命令注册');
ok(daemon.includes('只有超时没做的事才能重新申请'), '非超时件不能重新申请');
ok(daemon.includes('approval_reapplied'), '重新申请写审计');
ok(daemon.includes('cmd_get_timed_out_approvals') && lib.includes('cmd_get_timed_out_approvals'), '超时列表命令注册');

// 界面人话：截止、临近到期、超时结果、汇总、重新申请、规则说明。
for (const k of ['前你不答应，这件事就不做了', '快到时间了', '你没答应，这件事没做', '重新申请',
  '因为没等到你答应，已经不做了', '你不答应，助手就不会做', 'cmd_reapply_approval', 'cmd_get_timed_out_approvals'])
  ok(b6.includes(k), '审批箱文案/接线: ' + k);
ok(b5.includes('cmd_get_timed_out_approvals') && b5.includes('已经不做了'), '简报可见超时汇总');
ok(index.includes('approvalDeadlineText') && index.includes('expires_at'), '主界面审批卡显示截止');
ok(index.includes('approval_timeout_rejected'), '审计标签人话');
for (const k of ['{time} 前你不答应，这件事就不做了。', '快到时间了：{time} 前不答应就不做了。', '超时没答应，没做', '重新申请'])
  ok(lang.includes('"' + k + '"'), '八语言词条: ' + k);

// 铁律：不存在超时自动批准路径。
ok(!/timeout[\s\S]{0,80}decision='approved'/.test(daemon), '无超时自动批准');
ok(daemon.includes('绝不默认同意'), '铁律写进代码注释');

console.log('approval-timeout ok (' + n + ' assertions)');
