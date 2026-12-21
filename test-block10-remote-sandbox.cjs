// 2026-12-22 增量回归：远端传输通道最小版（协议层）+ 沙箱隔离增强（应用层预检）。
// 诚实边界：网络传输/OS 沙箱均未接通，测试同时锁死「不冒充」口径。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// ── 远端通道协议层 ──────────────────────────────────────────────────────
const remoteJs = fs.readFileSync(`${__dirname}/src/block9-remote.js`, 'utf8');
const window = {};
vm.runInNewContext(remoteJs, { window });
const r = window.__block9Remote;
assert.ok(r && r.CHANNEL, '应暴露通道协议 API');

// 通道状态：协议就绪、网络未接通、不可发送（防界面据此派活冒充）。
const st = r.channelStatus([{ id: 'a', is_local: true }], Date.now());
assert.equal(st.transport, 'not_wired');
assert.equal(st.wired, false);
assert.equal(st.canSend, false, '网络未接通前 canSend 必须为 false');
assert.equal(st.remoteCount, 0);
assert.ok(st.notWired.join('\n').includes('网络传输未接通'));
assert.ok(st.notWired.join('\n').includes('设备令牌未接通'));
assert.ok(remoteJs.includes('传输通道（最小版 · 协议层）'), '面板应有通道卡');
assert.ok(remoteJs.includes('可发送：否'), '面板须明示不可发送');
assert.ok(!/已成功连接|连接成功/.test(remoteJs), '不得冒充连接成功');

// 配对码只验格式不兑换。
const npc = r.normalizePairingCode(' ab12-cd34 '); assert.equal(npc.ok, true); assert.equal(npc.code, 'AB12CD34');
assert.equal(r.normalizePairingCode('XYZ').ok, false);
assert.equal(r.normalizePairingCode('AB12CD3G').ok, false, '非十六进制拒绝');
assert.equal(r.normalizePairingCode(null).ok, false);

// 能力白名单：未知能力丢弃并报告，不静默接受。
const caps = r.sanitizeCapabilities(['chat', 'root_shell', 'chat', 'cli_execution']);
assert.equal(caps.accepted.join(','), 'chat,cli_execution');
assert.equal(caps.rejected.join(','), 'root_shell');
assert.equal(r.sanitizeCapabilities('nope').accepted.length, 0);

// 信封组包/验包：白名单、大小、TTL、过期、未来时间、防重放。
const now = Date.parse('2026-12-22T02:30:00+08:00');
const built = r.buildEnvelope({ type: 'heartbeat', deviceId: 'dev-1', seq: 1, payload: { battery: 80 }, nowMs: now });
assert.equal(built.ok, true);
assert.equal(built.envelope.protocol, 'copernicus-remote/1');
assert.equal(r.verifyEnvelope(built.envelope, { nowMs: now + 1000 }).ok, true);
assert.equal(r.buildEnvelope({ type: 'run_shell', deviceId: 'd', seq: 1, nowMs: now }).ok, false, '类型白名单');
assert.equal(r.buildEnvelope({ type: 'heartbeat', deviceId: '', seq: 1, nowMs: now }).ok, false);
assert.equal(r.buildEnvelope({ type: 'heartbeat', deviceId: 'd', seq: 0, nowMs: now }).ok, false);
assert.equal(r.buildEnvelope({ type: 'heartbeat', deviceId: 'd', seq: 1.5, nowMs: now }).ok, false);
assert.equal(r.buildEnvelope({ type: 'task_dispatch', deviceId: 'd', seq: 1, nowMs: now,
  payload: { blob: 'x'.repeat(70000) } }).ok, false, '载荷上限');
assert.equal(r.buildEnvelope({ type: 'heartbeat', deviceId: 'd', seq: 1, nowMs: now,
  ttlMs: 60 * 60 * 1000 }).ok, false, 'TTL 上限');
assert.match(r.verifyEnvelope(built.envelope, { nowMs: now + 6 * 60 * 1000 }).reason, /过期/);
assert.match(r.verifyEnvelope(built.envelope,
  { nowMs: now, lastSeqByDevice: { 'dev-1': 1 } }).reason, /重放/);
assert.match(r.verifyEnvelope({ ...built.envelope, issued_at: new Date(now + 3600e3).toISOString(),
  expires_at: new Date(now + 3600e3 + 60e3).toISOString() }, { nowMs: now }).reason, /未来/);
assert.equal(r.verifyEnvelope({ ...built.envelope, protocol: 'other/9' }, { nowMs: now }).ok, false);
assert.equal(r.verifyEnvelope(built.envelope, { nowMs: now, expectedDeviceId: 'dev-2' }).ok, false);
assert.equal(r.verifyEnvelope(null, { nowMs: now }).ok, false);

// 心跳新鲜度：15 分钟窗口、吊销/身份丢失不算新鲜、无上报不猜。
assert.equal(r.heartbeatFreshness({ last_seen_at: new Date(now - 60e3).toISOString() }, now).fresh, true);
assert.equal(r.heartbeatFreshness({ last_seen_at: new Date(now - 16 * 60e3).toISOString() }, now).fresh, false);
assert.equal(r.heartbeatFreshness({ removed: true, last_seen_at: new Date(now).toISOString() }, now).fresh, false);
assert.equal(r.heartbeatFreshness({ identity_lost: true, last_seen_at: new Date(now).toISOString() }, now).fresh, false);
assert.equal(r.heartbeatFreshness({}, now).fresh, false);
assert.equal(r.heartbeatFreshness({ is_local: true }, now).fresh, true);

// 回环队列：只供自检，防重放生效，明确不是网络。
const loop = r.createLoopbackChannel();
assert.equal(loop.kind, 'loopback_only_not_network');
assert.equal(loop.send(built.envelope, now).ok, true);
assert.equal(loop.send(built.envelope, now).ok, false, '同序号重放拒绝');
assert.equal(loop.drain().length, 1);
assert.equal(loop.size(), 0);

// ── 沙箱隔离增强（应用层预检） ──────────────────────────────────────────
const sb = require('./src/block9-sandbox.js');
const sandboxJs = fs.readFileSync(`${__dirname}/src/block9-sandbox.js`, 'utf8');

// 路径规范化：穿越折叠、相对/驱动器相对拒绝、UNC 识别。
assert.equal(sb.normalizePathLexical('/a/b/../c').normalized, '/a/c');
assert.equal(sb.normalizePathLexical('D:\\work\\sub\\..\\x.txt').normalized, 'd:/work/x.txt');
assert.equal(sb.normalizePathLexical('C:foo').ok, false, '驱动器相对拒绝');
assert.equal(sb.normalizePathLexical('').ok, false);
assert.equal(sb.normalizePathLexical('/a/\0b').ok, false);
assert.equal(sb.normalizePathLexical('\\\\server\\share\\f').isUnc, true);
assert.equal(sb.normalizePathLexical('relative/path').isAbsolute, false);

// 包含判断：前缀陷阱、穿越出界、盘符大小写。
assert.equal(sb.isPathWithin('/a/bar/x', '/a/bar'), true);
assert.equal(sb.isPathWithin('/a/barbaz/x', '/a/bar'), false, '前缀同名不算在内');
assert.equal(sb.isPathWithin('/a/bar/../secret', '/a/bar'), false, '穿越后出界');
assert.equal(sb.isPathWithin('D:\\Work\\x', 'd:\\work'), true, 'Windows 大小写不敏感');
assert.equal(sb.isPathWithin('relative/x', '/a'), false);

// 写前预检：只读/未知拒绝、目录外拒绝、敏感确认、完全访问恒确认。
assert.equal(sb.preflightWrite({ tier: 'read_only', targetPath: '/a/x' }).decision, 'deny');
assert.equal(sb.preflightWrite({ tier: 'nope', targetPath: '/a/x' }).decision, 'deny', '未知档位 fail-closed');
assert.equal(sb.preflightWrite({ tier: 'workspace', workDir: '/a/bar', targetPath: '/a/bar/x.txt' }).decision, 'allow');
assert.equal(sb.preflightWrite({ tier: 'workspace', workDir: '/a/bar', targetPath: '/a/bar/../secret' }).decision, 'deny');
assert.equal(sb.preflightWrite({ tier: 'workspace', targetPath: '/a/x' }).decision, 'deny', '无授权目录拒绝');
assert.equal(sb.preflightWrite({ tier: 'workspace', workDir: '/a', targetPath: 'rel/x' }).decision, 'deny', '相对路径拒绝');
assert.equal(sb.preflightWrite({ tier: 'workspace', workDir: '/home/u', targetPath: '/home/u/.ssh/id_rsa' }).decision, 'confirm', '敏感路径二次确认');
assert.equal(sb.preflightWrite({ tier: 'workspace', workDir: '/home/u/proj', targetPath: '/home/u/proj/.env.local' }).decision, 'confirm');
const full = sb.preflightWrite({ tier: 'full_access', targetPath: '/etc/hosts' });
assert.equal(full.decision, 'confirm', '完全访问恒二次确认');
assert.equal(full.osSandbox, false, '永不宣称 OS 沙箱');
assert.equal(full.enforcement, 'app_layer_only');
assert.match(sb.preflightWrite({ tier: 'full_access', targetPath: '\\\\srv\\share\\f' }).reasons.join(' '), /UNC/);
assert.equal(sb.isSensitivePath('/home/u/.aws/credentials'), true);
assert.equal(sb.isSensitivePath('/home/u/proj/readme.md'), false);

// 每任务工作区规划：清洗口径与后端一致、自动绑定/回收如实未接通。
const plan = sb.taskWorkspacePlan('../task 1', '/data/copernicus');
assert.equal(plan.ok, true);
assert.equal(plan.path, '/data/copernicus/task-workspaces/___task_1');
assert.equal(plan.autoBindWired, false);
assert.equal(plan.autoRecycleWired, false);
assert.equal(sb.taskWorkspacePlan('', '/data').ok, false);
assert.equal(sb.taskWorkspacePlan('t1', 'relative').ok, false);

// 策略意图 vs 执行：意图可写清，执行必须标未接通。
const pol = sb.policyForTier('workspace');
assert.equal(pol.network.intent, 'deny_by_default');
assert.equal(pol.network.enforced, false, '网络隔离未执行不得冒充');
assert.equal(pol.limits.enforced, false);
assert.equal(pol.snapshot.enforced, false);
assert.equal(pol.osSandbox.enforced, false);
assert.equal(sb.policyForTier('whatever').tier, 'read_only', '未知档位按只读');
assert.ok(sandboxJs.includes('写前预检规则（应用层增强）'), '面板应有预检卡');
assert.ok(sandboxJs.includes('意图不等于已执行'), '面板须区分意图与执行');
assert.ok(sb.NOT_WIRED.join('\n').includes('cmd_ensure_task_workspace'), '手动建区已有须如实说明');
assert.ok(sb.NOT_WIRED.join('\n').includes('自动回收还没接'), '自动回收未接通须明示');

console.log('test-block10-remote-sandbox ok');
