// test-core-cleanup.cjs —— 磁盘清理一屏模块（src/core-cleanup.js/.css）
// 纯逻辑（聚合/分组/格式化/释放量）+ 假 DOM/假后端跑挂载全流程。
// 后端契约以 src-tauri/src/disk_cleaner.rs、daemon.rs 为准，假后端只模拟其返回形状。
const fs = require('fs');
const assert = require('assert');
const C = require('./src/core-cleanup.js');

let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };
const GB = 1024 ** 3, MB = 1024 ** 2;

// ── 纯逻辑：格式化 ──
ok(C.formatBytes(0) === '0 B' && C.formatBytes(-5) === '0 B' && C.formatBytes(NaN) === '0 B', 'formatBytes 零/负/NaN');
ok(C.formatBytes(512) === '512 B' && C.formatBytes(1536) === '1.5 KB', 'formatBytes B/KB');
ok(C.formatBytes(2 * GB) === '2 GB' && C.formatBytes(1.5 * GB) === '1.5 GB', 'formatBytes GB 去尾零');
ok(C.formatBytes(100 * GB) === '100 GB' && C.formatBytes(3 * 1024 ** 4) === '3 TB', 'formatBytes 大数/TB');

// ── 纯逻辑：归一与分组 ──
const raw = [
  { path: '/a/x.tmp', category: 'temp', bytes: 2 * GB, risk: 'safe', checked: true, reason: '临时文件', status: 'found' },
  { path: '/a/x.tmp', category: 'temp', bytes: 1 * GB, risk: 'safe', checked: true, status: 'found' }, // 重复路径
  { path: '/a/.cache', category: 'cache', bytes: 1 * GB, risk: 'safe', checked: true, status: 'found' },
  { path: '/d/dup.zip', category: 'duplicate', bytes: 500 * MB, risk: 'safe', checked: false, status: 'found' },
  { path: '/p/dist', category: 'build', bytes: 800 * MB, risk: 'needs_confirm', checked: false, status: 'found' },
  { path: '/p/old.bin', category: 'stale', bytes: 300 * MB, risk: 'needs_confirm', checked: false, status: 'found' },
  { path: '/m/big.mov', category: 'large', bytes: 5 * GB, risk: 'needs_confirm', checked: false, status: 'found' },
  { path: '/c/x.log', category: 'log', bytes: 100 * MB, risk: 'safe', checked: true, reason_grounded: false, status: 'found' },
  { path: '/z/mystery', category: 'weird', bytes: 10 * MB, risk: 'safe', checked: true, status: 'found' },
  { path: '/gone', category: 'temp', bytes: 1, risk: 'safe', checked: true, status: 'quarantined' }, // 已处理
  { category: 'temp', bytes: 1, risk: 'safe', checked: true, status: 'found' }, // 无路径
  null,
];
const items = C.normalizeCandidates({ items: raw });
ok(items.length === 8, 'normalizeCandidates 去重/丢已处理/丢无路径');
ok(items.find(i => i.path === '/a/x.tmp').bytes === 2 * GB, '同路径留字节大的一条');
ok(items[0].path === '/m/big.mov', '按字节降序');
const byPath = Object.fromEntries(items.map(i => [i.path, C.classifyGroup(i)]));
ok(byPath['/a/x.tmp'] === 'direct' && byPath['/a/.cache'] === 'direct', 'safe+默认勾选 → 可直接清');
ok(byPath['/d/dup.zip'] === 'confirm', '重复副本默认不勾 → 需确认');
ok(byPath['/p/dist'] === 'confirm' && byPath['/p/old.bin'] === 'confirm', 'needs_confirm → 需确认');
ok(byPath['/m/big.mov'] === 'keep', '大文件 → 建议保留');
ok(byPath['/c/x.log'] === 'confirm', '理由未实测校验 → 降级需确认');
ok(byPath['/z/mystery'] === 'confirm', '未知类别 → 需确认（拿不准让人看）');
const groups = C.groupCandidates(items);
ok(groups.direct.count === 2 && groups.direct.bytes === 3 * GB, '分组计数/字节：direct');
ok(groups.confirm.count === 5 && groups.keep.count === 1 && groups.keep.bytes === 5 * GB, '分组计数/字节：confirm/keep');
ok(C.groupCandidates([]).direct.count === 0, '空清单分组不炸');

// ── 纯逻辑：谁占的聚合 ──
const agg = C.aggregateByCategory(items);
ok(agg[0].category === 'large' && agg[0].share > 0.5, '类别聚合按字节降序+占比');
ok(Math.abs(agg.reduce((s, e) => s + e.share, 0) - 1) < 1e-9, '类别占比和为 1');
ok(agg.find(e => e.category === 'temp').directBytes === 2 * GB, '聚合含可直接清字节');
ok(C.aggregateByCategory([]).length === 0, '空聚合');

// ── 纯逻辑：勾选 ──
let sel = C.defaultSelection(items);
ok(sel.size === 2 && sel.has('/a/x.tmp'), '默认只勾可直接清');
sel = C.selectDirect(items, new Set(['/m/big.mov']));
ok(sel.size === 3 && sel.has('/m/big.mov'), '全选可清不覆盖已有勾选');
const summary = C.selectionSummary(items, sel);
ok(summary.count === 3 && summary.bytes === 8 * GB && summary.byGroup.keep === 1, '勾选汇总计数/字节/分组');
ok(C.selectionSummary(items, []).count === 0, '空勾选汇总');

// ── 纯逻辑：磁盘概览（实测才报数） ──
const ov = C.diskOverview({ volume_total_bytes: 100 * GB, volume_free_bytes: 40 * GB }, 10 * GB, 2 * GB);
ok(ov.known && ov.used === 60 * GB && ov.otherUsed === 48 * GB && ov.junk === 10 * GB && ov.quarantine === 2 * GB,
  '磁盘概览分段：其他/垃圾/隔离/可用');
ok(Math.abs(ov.segments.reduce((s, x) => s + x.pct, 0) - 100) < 1e-9, '占用条分段和 100%');
ok(!C.diskOverview({ volume_total_bytes: 0, volume_free_bytes: 0 }, 1, 1).known, '卷读不到（0/0）→ 不编数');
ok(!C.diskOverview(null, 1, 1).known && !C.diskOverview({ volume_total_bytes: 10, volume_free_bytes: 20 }, 0, 0).known,
  '无数据/不自洽 → known=false');
const clamped = C.diskOverview({ volume_total_bytes: 10 * GB, volume_free_bytes: 9 * GB }, 50 * GB, 50 * GB);
ok(clamped.junk === 1 * GB && clamped.quarantine === 0 && clamped.otherUsed === 0, '垃圾/隔离钳制在已用之内');

// ── 纯逻辑：复扫对比与释放量 ──
const cmp1 = C.compareAfter(
  { candidateBytes: 10 * GB, freeBytes: 40 * GB, quarantineBytes: 0 },
  { candidateBytes: 7 * GB, freeBytes: 40 * GB, quarantineBytes: 3 * GB },
  { quarantinedBytes: 3 * GB, freedBytes: 0 });
ok(cmp1.candidateDelta === 3 * GB && cmp1.freedBytes === 0 && cmp1.freeDelta === 0,
  '仅隔离：候选减少但释放为 0（不冒充）');
const cmp2 = C.compareAfter(
  { candidateBytes: 7 * GB, freeBytes: 40 * GB, quarantineBytes: 3 * GB },
  { candidateBytes: 7 * GB, freeBytes: 43 * GB, quarantineBytes: 0 },
  { quarantinedBytes: 0, freedBytes: 3 * GB });
ok(cmp2.freedBytes === 3 * GB && cmp2.freeDelta === 3 * GB, '真删：释放量认后端字节');
ok(C.compareAfter({ freeBytes: null }, { freeBytes: 1 }, {}).freeDelta === null, '可用读不到 → 对比为 null 不编');

// ── 纯逻辑：真删白名单 / 可恢复 / 理由 / 错误人话 ──
const purgeable = C.purgeableFromQuarantine([
  { quarantine_path: '/trash/a.tmp', category: 'temp', bytes: 100 },
  { quarantine_path: '/trash/dist', category: 'build', bytes: 200 },
  { quarantine_path: '/trash/dup', category: 'duplicate', bytes: 300 },
  { category: 'log', bytes: 400 },
]);
ok(purgeable.paths.join() === '/trash/a.tmp,/trash/dup' && purgeable.bytes === 400,
  '立即真删只限 temp/cache/log/duplicate 白名单');
ok(C.restorableFromHistory([
  { action: 'quarantine', item_path: '/a', dest_path: '/trash/a', bytes: 5, at: '2026-12-01' },
  { action: 'purge', item_path: '/b', dest_path: '', bytes: 5 },
]).length === 1, 'history 兜底只取 quarantine 行');
ok(C.reasonText({ bytes: 100 * MB, reason_grounded: false, reason: '编造的理由', mtime: '2026-12-01T00:00:00Z', rule_hit: '*.log' })
  .includes('实测') && !C.reasonText({ bytes: 1, reason_grounded: false, reason: '编造的理由' }).includes('编造'),
  '理由未校验时只报实测');
ok(C.humanErrorText('不是当前扫描候选（或已处理）: /x').includes('重新扫描'), '错误人话：清单过期');
ok(C.humanErrorText('源文件删除失败（可能被占用）').includes('占用'), '错误人话：被占用');
ok(C.humanErrorText('类别 build 不在立即真删白名单').includes('30 天'), '错误人话：白名单');
ok(C.humanErrorText('原路径已被占用: /x').includes('挪开'), '错误人话：恢复冲突');
ok(C.humanErrorText(new Error('boom')).includes('boom'), '未知错误保留原文便于排查');

// ── 静态契约 ──
const js = fs.readFileSync('src/core-cleanup.js', 'utf8');
const css = fs.readFileSync('src/core-cleanup.css', 'utf8');
for (const cmd of ['cmd_get_storage_status', 'cmd_cleaner_status', 'cmd_cleaner_scan',
  'cmd_list_cleaner_candidates', 'cmd_cleaner_quarantine', 'cmd_cleaner_purge',
  'cmd_cleaner_restore', 'cmd_cleaner_reclaim_expired', 'cmd_list_cleaner_outcome_items',
  'cmd_list_cleaner_history']) {
  ok(js.includes(`'${cmd}'`), `调用后端命令 ${cmd}`);
}
ok(js.includes('window.CopernicusCleanup = api') && typeof C.mount === 'function', '挂载入口 window.CopernicusCleanup.mount');
ok(js.includes('同一块磁盘上') && js.includes('还没释放空间'), '诚实文案：同盘隔离不释放');
ok(!/已释放|释放了 \d/.test(js), '不出现冒充释放的文案');
const hexes = css.match(/#[0-9a-f]{6}/gi) || [];
ok(hexes.length > 0 && hexes.every(h => h.slice(1, 3) === h.slice(3, 5) && h.slice(3, 5) === h.slice(5, 7)),
  'CSS 只用灰阶色（黑白灰）');
ok(!/\b(red|blue|green|orange|purple|gold|yellow|pink|teal)\b/i.test(css), 'CSS 无彩色关键字');

// ── 假 DOM + 假后端跑挂载流程 ──
class FakeBox { constructor() { this.innerHTML = ''; } }
class FakeRoot {
  constructor() { this._html = ''; this.boxes = {}; this.listeners = {}; }
  set innerHTML(v) { this._html = v; if (v) this.boxes = {}; }
  get innerHTML() { return this._html; }
  querySelector(sel) { return this.boxes[sel] || (this.boxes[sel] = new FakeBox()); }
  addEventListener(t, f) { this.listeners[t] = f; }
  removeEventListener(t) { delete this.listeners[t]; }
  html() { return Object.values(this.boxes).map(b => b.innerHTML).join('\n'); }
  click(action, dataset = {}) {
    this.listeners.click({ target: { closest: () => ({ dataset: { ccAction: action, ...dataset }, disabled: false }) } });
  }
  toggle(path, checked) { this.listeners.change({ target: { dataset: { ccPath: path }, checked } }); }
  search(value) { this.listeners.input({ target: { dataset: { ccSearch: '' }, value } }); }
}
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };

function makeBackend(seed = {}) {
  const calls = [];
  const db = {
    free: seed.free != null ? seed.free : 40 * GB,
    storageFails: !!seed.storageFails,
    scanFails: !!seed.scanFails,
    scanGate: seed.scanGate || null,
    candidates: seed.candidates || [
      { path: '/home/u/.workbuddy/a.tmp', category: 'temp', bytes: 2 * GB, risk: 'safe', checked: true, reason: '临时文件，最后修改 3 天前', mtime: '2026-12-20T00:00:00Z', status: 'found' },
      { path: '/home/u/proj/node_modules/.cache', category: 'cache', bytes: 1 * GB, risk: 'safe', checked: true, reason: '包管理器缓存', mtime: '2026-12-19T00:00:00Z', status: 'found' },
      { path: '/home/u/Downloads/dup.zip', category: 'duplicate', bytes: 500 * MB, risk: 'safe', checked: false, reason: '与 /home/u/Downloads/dup (1).zip 内容相同，保留最新一份', status: 'found' },
      { path: '/home/u/proj/dist', category: 'build', bytes: 800 * MB, risk: 'needs_confirm', checked: false, reason: '构建产物目录（可能是交付物）', status: 'found' },
      { path: '/home/u/Movies/big.mov', category: 'large', bytes: 5 * GB, risk: 'needs_confirm', checked: false, reason: '大文件', status: 'found' },
      { path: '/home/u/<script>.tmp', category: 'temp', bytes: 10 * MB, risk: 'safe', checked: true, reason: '临时文件', status: 'found' },
    ],
    quarantine: seed.quarantine || [
      { item_path: '/home/u/old.tmp', dest_path: '/trash/batch0/old.tmp', bytes: 200 * MB, at: '2026-12-01T00:00:00Z', category: 'temp' },
    ],
    expiredCount: seed.expiredCount || 0,
    expiredBytes: seed.expiredBytes || 0,
  };
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case 'cmd_get_storage_status':
        if (db.storageFails) throw new Error('command cmd_get_storage_status not found');
        return { volume_total_bytes: 100 * GB, volume_free_bytes: db.free,
          database_bytes: 100 * MB, model_bytes: 2 * GB, vector_bytes: 50 * MB };
      case 'cmd_cleaner_status':
        return { quarantine_bytes: db.quarantine.reduce((s, q) => s + q.bytes, 0),
          expired_bytes: db.expiredBytes, expired_count: db.expiredCount,
          retention_days: 30, alert_level: 'none', alert_note: '' };
      case 'cmd_cleaner_scan':
        if (db.scanGate) await db.scanGate;
        if (db.scanFails) throw new Error('无法确定用户目录');
        return { batch_id: 'b1', candidates: db.candidates.length,
          total_bytes: db.candidates.reduce((s, c) => s + c.bytes, 0),
          safe_bytes: 0, skipped_links: 2, roots: 3 };
      case 'cmd_list_cleaner_candidates':
        return { items: db.candidates.map(c => ({ ...c })), total_bytes: 0, prechecked_bytes: 0 };
      case 'cmd_cleaner_quarantine': {
        const done = [], errors = [];
        for (const p of args.paths) {
          const idx = db.candidates.findIndex(c => c.path === p);
          if (idx < 0) { errors.push({ path: p, error: `不是当前扫描候选（或已处理）: ${p}` }); continue; }
          const [c] = db.candidates.splice(idx, 1);
          const dest = '/trash/batch1/' + p.split('/').pop();
          db.quarantine.push({ item_path: p, dest_path: dest, bytes: c.bytes, at: '2026-12-24T00:00:00Z', category: c.category });
          done.push({ original_path: p, quarantine_path: dest, bytes: c.bytes, category: c.category, risk: c.risk });
        }
        return { batch_id: 'batch1', quarantined_count: done.length,
          quarantined_bytes: done.reduce((s, d) => s + d.bytes, 0), items: done, errors,
          status: errors.length ? 'partial' : 'done' };
      }
      case 'cmd_cleaner_purge': {
        let purged = 0; const errors = [];
        for (const p of args.paths) {
          const idx = db.quarantine.findIndex(q => q.dest_path === p);
          if (idx < 0) { errors.push({ path: p, error: `隔离条目不存在: ${p}` }); continue; }
          if (!C.PURGEABLE_CATEGORIES.includes(db.quarantine[idx].category)) {
            errors.push({ path: p, error: `类别 ${db.quarantine[idx].category} 不在立即真删白名单` }); continue;
          }
          purged += db.quarantine[idx].bytes;
          db.quarantine.splice(idx, 1);
        }
        db.free += purged;
        return { purged_bytes: purged, errors };
      }
      case 'cmd_cleaner_restore': {
        let restored = 0; const errors = [];
        for (const p of args.paths) {
          const idx = db.quarantine.findIndex(q => q.dest_path === p);
          if (idx < 0) errors.push({ path: p, error: `隔离条目不存在: ${p}` });
          else { db.quarantine.splice(idx, 1); restored++; }
        }
        return { restored, rebuilt_dirs: 0, errors };
      }
      case 'cmd_cleaner_reclaim_expired': {
        const freed = db.expiredBytes, count = db.expiredCount;
        db.expiredBytes = 0; db.expiredCount = 0; db.free += freed;
        db.quarantine = db.quarantine.filter(q => q.at > '2026-11-24');
        return { reclaimed_count: count, freed_bytes: freed, errors: [] };
      }
      case 'cmd_list_cleaner_outcome_items':
        assert.strictEqual(args.class, 'quarantined');
        return { items: db.quarantine.slice(args.offset, args.offset + args.limit)
            .map(q => ({ ...q, status_key: 'in_quarantine_restorable' })),
          total: db.quarantine.length, offset: args.offset, limit: args.limit };
      case 'cmd_list_cleaner_history':
        return db.quarantine.map(q => ({ action: 'quarantine', ...q }));
      default: throw new Error('unknown command ' + cmd);
    }
  };
  return { invoke, calls, db };
}

(async () => {
  // 挂载：概览/谁占的/三类/隔离区一屏，默认勾选可直接清
  {
    const be = makeBackend();
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    const html = root.html();
    ok(html.includes('磁盘共 100 GB · 已用 60 GB（60%）· 可用 40 GB'), '一屏概览：磁盘总/已用/可用实测');
    ok(html.includes('谁占的') && html.includes('大文件'), '谁占的：按类别聚合');
    ok(html.includes('可直接清理') && html.includes('需你确认') && html.includes('建议保留'), '三类分组齐全');
    ok(html.includes('上次扫描留下的清单'), '未扫时如实标注清单来源');
    ok(html.includes('&lt;script&gt;.tmp') && !html.includes('<script>.tmp'), '路径转义防注入');
    ok(html.includes('/home/u/old.tmp') && html.includes('恢复'), '隔离区可恢复列表');
    ok(ctl.getState().selected.length === 3, '默认勾选 = 可直接清 3 项');
    ok(be.calls.some(([c]) => c === 'cmd_get_storage_status') &&
       be.calls.some(([c]) => c === 'cmd_cleaner_status'), '概览读 storage + cleaner status');

    // 扫描：进度文案、本体同步提示（无 onScanned 时不冒充已同步）
    root.click('scan'); await flush();
    ok(root.html().includes('扫描完成：发现 6 个候选'), '扫描完成汇总');
    ok(root.html().includes('跳过 2 个链接'), '扫描跳过链接如实报');
    ok(root.html().includes('本体会随下一次整理更新') && !root.html().includes('已同步进本体'),
      '无 onScanned 不冒充本体已同步');
    ok(!root.html().includes('上次扫描留下的清单'), '扫完去掉旧清单标注');

    // 搜索过滤
    root.search('big.mov');
    ok(root.html().includes('big.mov') && !root.html().includes('a.tmp'), '搜索过滤候选');
    root.search('');

    // 勾上需确认的 dist，一键清理 → 隔离（不释放）→ 复扫对比 → 立即真删（只安全类）
    root.toggle('/home/u/proj/dist', true);
    root.click('quarantine'); await flush();
    const qCall = be.calls.find(([c]) => c === 'cmd_cleaner_quarantine');
    ok(qCall && qCall[1].paths.length === 4 && qCall[1].paths.includes('/home/u/proj/dist'),
      '一键清理传参 {paths:[原路径]}');
    let h = root.html();
    ok(h.includes('已隔离 4 项') && h.includes('还没释放空间'), '隔离结果诚实文案');
    ok(h.includes('复扫对比') && h.includes('本次只是隔离，实际释放 0 B'), '复扫对比：隔离释放为 0');
    ok(h.includes('立即真删释放空间（安全类）'), '安全类立即真删入口');
    root.click('purge'); await flush();
    const pCall = be.calls.filter(([c]) => c === 'cmd_cleaner_purge').pop();
    ok(pCall && pCall[1].paths.length === 3 && !pCall[1].paths.some(p => p.includes('dist')),
      '真删只传白名单隔离路径（dist 不进）');
    h = root.html();
    ok(h.includes('实际释放磁盘空间：3 GB') || h.includes('实际释放磁盘空间：3.01 GB') ||
       /实际释放磁盘空间：3(\.\d+)? GB/.test(h), '真删后报实测释放量');
    ok(h.includes('磁盘可用实测变化：+'), '复扫对比含磁盘可用实测变化');

    // 恢复隔离区剩下的 dist
    root.click('restore', { ccDest: '/trash/batch1/dist' }); await flush();
    const rCall = be.calls.filter(([c]) => c === 'cmd_cleaner_restore').pop();
    ok(rCall && rCall[1].paths[0] === '/trash/batch1/dist', '恢复传参 {paths:[隔离路径]}');
    ok(root.html().includes('已恢复到原处'), '恢复成功提示');
    ctl.destroy();
    ok(root.innerHTML === '', 'destroy 清空容器');
  }

  // confirm 返回 false：不执行清理
  {
    const be = makeBackend();
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => false });
    await ctl.ready; await flush();
    root.click('quarantine'); await flush();
    ok(!be.calls.some(([c]) => c === 'cmd_cleaner_quarantine'), '确认框选否 → 不清理');
    ctl.destroy();
  }

  // 无 confirm 回调：页内确认条两步
  {
    const be = makeBackend();
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {} });
    await ctl.ready; await flush();
    root.click('quarantine'); await flush();
    ok(root.html().includes('移入隔离区') && root.html().includes('不释放空间'), '页内确认条说清后果');
    ok(!be.calls.some(([c]) => c === 'cmd_cleaner_quarantine'), '确认前不执行');
    root.click('confirm-no'); await flush();
    ok(!be.calls.some(([c]) => c === 'cmd_cleaner_quarantine'), '点先不 → 不执行');
    root.click('quarantine'); await flush();
    root.click('confirm-yes'); await flush();
    ok(be.calls.some(([c]) => c === 'cmd_cleaner_quarantine'), '点确认 → 执行隔离');
    ctl.destroy();
  }

  // onScanned 真同步 + 全选可清/清空
  {
    const be = makeBackend();
    const root = new FakeRoot();
    let synced = null;
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true,
      onScanned: async (s) => { synced = s; } });
    await ctl.ready; await flush();
    root.click('clear-selection'); await flush();
    ok(ctl.getState().selected.length === 0, '清空勾选');
    root.click('select-direct'); await flush();
    ok(ctl.getState().selected.length === 3, '全选可直接清');
    root.click('scan'); await flush();
    ok(synced && synced.candidates === 6, 'onScanned 收到扫描摘要');
    ok(root.html().includes('认出的目录已同步进本体'), '真同步后才说已同步');
    ctl.destroy();
  }

  // storage 读不到 → 退回 cleaner_status 口径，不编磁盘数
  {
    const be = makeBackend({ storageFails: true });
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    ok(root.html().includes('磁盘总量没读出来') && !root.html().includes('磁盘共'),
      'storage 不可用时不编磁盘总量');
    ok(root.html().includes('隔离区占用 200 MB'), '退回隔离区实测数字');
    ctl.destroy();
  }

  // 空态 + 扫描失败人话
  {
    const be = makeBackend({ candidates: [], quarantine: [] });
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    root.click('scan'); await flush();
    ok(root.html().includes('很干净') && root.html().includes('隔离区是空的'), '空态人话');
    ctl.destroy();

    const be2 = makeBackend({ scanFails: true });
    const root2 = new FakeRoot();
    const ctl2 = C.mount(root2, { invoke: be2.invoke, toast: () => {}, confirm: async () => true });
    await ctl2.ready; await flush();
    root2.click('scan'); await flush();
    ok(root2.html().includes('扫描失败') && root2.html().includes('没找到你的用户目录'), '扫描失败人话');
    ctl2.destroy();
  }

  // 取消扫描：停止等待，迟到结果忽略
  {
    let release;
    const gate = new Promise(r => { release = r; });
    const be = makeBackend({ scanGate: gate });
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    root.click('scan'); await flush();
    ok(root.html().includes('正在扫描') && root.html().includes('取消扫描'), '扫描中进度态+取消入口');
    ok(!/\d+%/.test(root.boxes['[data-cc="status"]'].innerHTML), '进度不编百分比');
    root.click('cancel-scan'); await flush();
    ok(root.html().includes('已停止等待这次扫描'), '取消态人话（后端可能还在扫）');
    release(); await flush();
    ok(ctl.getState().phase === 'idle' && !ctl.getState().hasScanned, '取消后迟到结果忽略');
    ctl.destroy();
  }

  // 到期回收
  {
    const be = makeBackend({
      quarantine: [{ item_path: '/home/u/ancient.tmp', dest_path: '/trash/b0/ancient.tmp', bytes: 1 * GB, at: '2026-10-01T00:00:00Z', category: 'temp' }],
      expiredCount: 1, expiredBytes: 1 * GB,
    });
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    ok(root.html().includes('超过 30 天') && root.html().includes('删除到期隔离文件'), '到期隔离提示+回收入口');
    root.click('reclaim'); await flush();
    ok(be.calls.some(([c]) => c === 'cmd_cleaner_reclaim_expired'), '回收调用后端');
    ok(root.html().includes('实际释放磁盘空间：1 GB'), '回收报实测释放');
    ctl.destroy();
  }

  // 隔离区超过首屏 200 项：显示更多真分页拉取
  {
    const many = Array.from({ length: 250 }, (_, i) => ({
      item_path: `/home/u/f${i}.tmp`, dest_path: `/trash/b/f${i}.tmp`,
      bytes: 1024, at: '2026-12-01T00:00:00Z', category: 'temp' }));
    const be = makeBackend({ quarantine: many });
    const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {}, confirm: async () => true });
    await ctl.ready; await flush();
    root.click('quarantine-more'); await flush();
    root.click('quarantine-more'); await flush();
    const offsets = be.calls.filter(([c]) => c === 'cmd_list_cleaner_outcome_items').map(([, a]) => a.offset);
    ok(offsets.includes(200), '隔离区分页 offset=200 真拉取');
    ok(root.html().includes('/home/u/f249.tmp'), '隔离区第 250 项可达');
    ctl.destroy();
  }

  console.log(`\nAll core-cleanup checks passed (${passed}).`);
})().catch(e => { console.error(e); process.exit(1); });
