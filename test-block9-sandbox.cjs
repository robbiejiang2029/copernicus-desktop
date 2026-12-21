const fs = require('fs'), assert = require('assert');
const sb = require('./src/block9-sandbox.js');

// 档位分类：只读不能写、授权目录内能写、完全访问能写且不限目录、未知档位按最严
assert.strictEqual(sb.classifyTier('read_only').canWrite, false);
assert.strictEqual(sb.classifyTier('workspace').canWrite, true);
assert.strictEqual(sb.classifyTier('full_access').canWrite, true);
assert.strictEqual(sb.classifyTier('whatever').canWrite, false, 'unknown tier fail-closed');
assert.strictEqual(sb.classifyTier(undefined).canWrite, false);

// 边界：workspace 只写授权目录；read_only 无可写；full_access 不限且警告；缺目录如实警告
let b = sb.boundaryForAdapter({ name: 'A', permission_tier: 'workspace', work_dir: 'D:\\work', enabled: true });
assert.deepStrictEqual(b.writable, ['D:\\work']);
assert(b.readonly.join(' ').includes('授权目录以外'), 'outside readonly note');
assert.strictEqual(b.osSandbox, false, 'never claim OS sandbox');
b = sb.boundaryForAdapter({ name: 'B', permission_tier: 'read_only', workspace: '/home/x', enabled: true });
assert.deepStrictEqual(b.writable, [], 'read_only writes nowhere');
b = sb.boundaryForAdapter({ name: 'C', permission_tier: 'full_access', enabled: true });
assert(b.writable.join(' ').includes('不限目录') && b.warning.includes('没有操作系统级沙箱'), 'full access honest warning');
b = sb.boundaryForAdapter({ name: 'D', permission_tier: 'workspace', enabled: true });
assert.deepStrictEqual(b.writable, []);
assert(b.warning.includes('还没登记授权目录'), 'missing dir warned, not invented');
b = sb.boundaryForAdapter({});
assert.strictEqual(b.tier, 'read_only', 'default fail-closed to read_only');

// 危险操作：L3 / needs_double_confirm 才算高风险
assert.strictEqual(sb.isDangerous({ risk: 'L3' }), true);
assert.strictEqual(sb.isDangerous({ risk: 'L1', needs_double_confirm: true }), true);
assert.strictEqual(sb.isDangerous({ risk: 'L1' }), false);
assert.strictEqual(sb.isDangerous(null), false);

// 汇总数字真实聚合
const s = sb.summarize(
  [{ permission_tier: 'workspace', enabled: true }, { permission_tier: 'full_access', enabled: true },
   { permission_tier: 'read_only', enabled: true }, { permission_tier: 'workspace', enabled: false }],
  [{ risk: 'L3' }, { risk: 'L1' }],
  [{ event: 'x' }]);
assert.deepStrictEqual(s, { agents: 4, writableAgents: 2, fullAccessAgents: 1, pendingApprovals: 2,
  dangerousApprovals: 1, auditEntries: 1, osSandboxWired: false });

// 未接通清单必须在，且覆盖 OS 沙箱/每任务目录/网络/限额/快照
assert(sb.NOT_WIRED.length >= 5);
for (const k of ['操作系统级沙箱未接通', '每任务独立隔离目录未接通', '网络隔离未接通', '资源限额未接通', '写前快照未接通'])
  assert(sb.NOT_WIRED.join('\n').includes(k), 'not-wired: ' + k);

// 界面接线：真实命令、页面内二次确认、不用原生 confirm、诚实文案在源码里
const js = fs.readFileSync('src/block9-sandbox.js', 'utf8');
for (const c of ['cmd_list_cli_adapters', 'cmd_get_pending_approvals', 'cmd_get_audit_logs', 'cmd_resolve_approval'])
  assert(js.includes(c), 'wired ' + c);
assert(js.includes('确认批准？再点一次') && js.includes('dataset.confirm'), 'in-page double confirm');
assert(!/(^|[^.\w])confirm\(/.test(js), 'no native confirm dialog');
assert(js.includes('这不是操作系统级沙箱') && js.includes('不冒充'), 'honest banner');
assert(js.includes('任务沙箱') && js.includes('审计入口') && js.includes('可写') && js.includes('只读'), 'panel sections');

// CSS 与 docs 存在且黑白灰、无金色
const css = fs.readFileSync('src/block9-sandbox.css', 'utf8');
assert(css.includes('#b9s-panel') && css.includes('@media'), 'css panel + responsive');
assert(!/gold|#d4af37|#c9a227/i.test(css), 'no retired gold');
const doc = fs.readFileSync('docs/沙箱最小版-评估与说明-2026-12-21.md', 'utf8');
assert(doc.includes('未接通') && doc.includes('block9-sandbox'), 'docs honesty + integration');
console.log('test-block9-sandbox ok');
