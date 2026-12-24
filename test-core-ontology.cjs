// 本体一屏（core-ontology）：纯逻辑 + 挂载行为 + 只用真实后端命令。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const js = fs.readFileSync(path.join(root, 'src/core-ontology.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/core-ontology.css'), 'utf8');
const lib = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
const api = require(path.join(root, 'src/core-ontology.js'));
const P = api._pure;
assert.equal(typeof api.mount, 'function', 'window.CopernicusOntology.mount 必须存在');

// ── 纯逻辑：来源与时间不编造 ─────────────────────────────────────────────
assert.equal(P.sourceText('user_said'), '你亲口说的');
assert.equal(P.sourceText('file'), '从你的文件里看到的');
assert.equal(P.sourceText('import:ChatGPT'), '从ChatGPT搬来的');
assert.equal(P.sourceText('unknown'), '来源没记清');
assert.equal(P.sourceText('某通道'), '来源记的是「某通道」');
assert.equal(P.nodeSourceKey({ props: { source: 'conversation' } }), 'user_said');
assert.equal(P.nodeSourceKey({ props: { source: 'file_index' } }), 'file');
assert.equal(P.nodeSourceKey({ props: { source_label: 'import:备份', source: 'file' } }), 'import:备份');
assert.equal(P.nodeSourceKey({ props: {} }), 'unknown');
assert.equal(P.nodeSourceKey({ props: null }), 'unknown');

// 没确认过就明说没记清；reviewed_at 只在已确认/已修正时算确认时间
assert.equal(P.confirmedAt({ props: { reviewed_at: '2026-12-01T00:00:00Z', review_status: 'unreviewed' } }, null), null);
assert.equal(P.confirmedAt({ props: { reviewed_at: '2026-12-01T00:00:00Z', review_status: 'confirmed' } }, null),
  '2026-12-01T00:00:00Z');
assert.equal(P.confirmedAt({ props: {} }, { confirmed_known: false, last_confirmed_at: null }), null);
assert.equal(P.timeText(null, null), '确认时间没记清');
assert.equal(P.timeText('不是时间', 3), '确认时间没记清');
assert.match(P.timeText('2026-12-20T00:00:00Z', 0), /2026-12-20 确认过（今天）/);
assert.match(P.timeText('2026-12-20T00:00:00Z', 45), /45 天前/);

// 置信度没有就不编；meta 含来源+时间
const noConf = P.normalizeMemory({ id: 'a', kind: 'fact', label: '住在上海', props: { source: 'manual' } }, null);
assert.equal(noConf.confidence, null);
assert.match(P.memoryMeta(noConf), /来源：你亲口说的 · 确认时间没记清 · 待确认/);
assert.ok(!P.memoryMeta(noConf).includes('置信度'));
const withConf = P.normalizeMemory(
  { id: 'b', kind: 'person', label: '张总', props: { source: 'file_index', confidence: 0.75, review_status: 'confirmed', reviewed_at: '2026-12-20T00:00:00Z' } },
  { source_key: 'file', confirmed_known: true, last_confirmed_at: '2026-12-20T00:00:00Z', tier: 'fresh', age_days: 2 });
assert.match(P.memoryMeta(withConf), /来源：从你的文件里看到的 · 2026-12-20 确认过（2 天前） · 还新鲜 · 已确认 · 置信度 75%/);

// 事实属性排除系统治理键
assert.deepEqual(
  P.factProps({ props: { source: 'file', confidence: 0.5, review_status: 'confirmed', 公司: '星河', 职位: '负责人', 空: '' } }),
  [{ key: '公司', value: '星河' }, { key: '职位', value: '负责人' }]);

// 新鲜度计数 / 重要的人按关系条数 / 活跃任务
assert.deepEqual(P.freshnessCounts([{ tier: 'fresh' }, { tier: 'stale' }, { tier: 'stale' }, { tier: 'aging' }]),
  { fresh: 1, aging: 1, stale: 2, total: 4 });
const ranked = P.rankPeople(
  [{ id: 'p1', label: '甲' }, { id: 'p2', label: '乙' }, { id: 'p3', label: '丙' }],
  [{ source: 'p2', target: 'x' }, { source: 'y', target: 'p2' }, { source: 'p1', target: 'x' }]);
assert.deepEqual(ranked.map((p) => [p.label, p.relationCount]), [['乙', 2], ['甲', 1], ['丙', 0]]);
assert.deepEqual(P.activeTasks([
  { id: '1', status: 'running' }, { id: '2', status: 'done' },
  { id: '3', status: 'wait_approval' }, { id: '4', status: 'failed' }]).map((t) => t.id), ['1', '3']);

// 扫描进度：total=0 不编百分比；整盘错误识别；路径前缀剥离
assert.equal(P.scanPercent({ stage: 'listing', processed: 0, total: 0 }), null);
assert.equal(P.scanPercent({ processed: 25, total: 100 }), 25);
assert.equal(P.scanPercent({ processed: 200, total: 100 }), 100);
assert.match(P.scanProgressText({ stage: 'processing', processed: 3, total: 10 }), /3 \/ 10 项（30%）/);
assert.ok(!P.scanProgressText({ stage: 'listing', processed: 0, total: 0 }).includes('%'));
assert.equal(P.isWholeVolumeError(new Error('整盘扫描需要在界面中明确确认后才能开始')), true);
assert.equal(P.isWholeVolumeError(new Error('目录不存在')), false);
assert.equal(P.displayPath('\\\\?\\C:\\资料'), 'C:\\资料');
assert.equal(P.validateLabel('  新名字 '), '新名字');
assert.equal(P.validateLabel('   '), null);
assert.match(P.exportSummaryText({ nodes: 3, edges: 2, documents: 1 }), /3 条记忆、2 条关系、1 份文件正文/);
assert.equal(P.esc('<a href="x">\''), '&lt;a href=&quot;x&quot;&gt;&#39;');

// ── 纯逻辑：一屏视图模型 ─────────────────────────────────────────────────
const fixture = {
  state: { work_mode: 'work', ontology_nodes: 99 },
  stats: { total: 6, by_kind: [{ kind: 'person', count: 1 }, { kind: 'fact', count: 1 }] },
  nodes: [
    { id: 'n-fact', kind: 'fact', label: '住在上海', space: 'work', props: { source: 'manual', review_status: 'confirmed', reviewed_at: '2026-12-20T00:00:00Z' } },
    { id: 'n-proj', kind: 'project', label: '星河项目', space: 'work', props: { source: 'file_index' } },
    { id: 'n-person', kind: 'person', label: '张总', space: 'work', props: { source: 'conversation' } },
    { id: 'n-org', kind: 'org', label: '星河公司', space: 'work', props: {} },
    { id: 'n-doc', kind: 'document', label: '方案.md', space: 'work', props: { path: '/docs/方案.md' } },
    { id: 'n-promise', kind: 'promise', label: '周五前交方案', space: 'work', props: { source: 'conversation' } },
  ],
  freshness: {
    total: 4, stale_count: 1, review_batch_ids: ['n-person'],
    items: [
      { id: 'n-person', kind: 'person', label: '张总', source_key: 'user_said', last_confirmed_at: null, confirmed_known: false, tier: 'stale', age_days: null },
      { id: 'n-fact', kind: 'fact', label: '住在上海', source_key: 'user_said', last_confirmed_at: '2026-12-20T00:00:00Z', confirmed_known: true, tier: 'fresh', age_days: 2 },
      { id: 'n-proj', kind: 'project', label: '星河项目', source_key: 'file', last_confirmed_at: null, confirmed_known: false, tier: 'aging', age_days: null },
      { id: 'n-only-fresh', kind: 'fact', label: '只在新鲜度里的条目', source_key: 'import:旧AI', last_confirmed_at: null, confirmed_known: false, tier: 'stale', age_days: null },
    ],
  },
  pending: { total: 1, pending: [{ id: 'pend1', label: '喜欢喝茶', source_name: '旧AI', conflict_label: '喜欢喝咖啡', created_at: '2026-12-23T10:00:00Z' }] },
  edges: [{ id: 'e1', source: 'n-person', target: 'n-proj', relation: 'mentions' }],
  projectProgress: [{ id: 'n-proj', label: '星河项目', result: '方案初稿好了', next_step: '等张总确认', saved_at: '2026-12-22T00:00:00Z', updated_files: 2 }],
  tasks: [{ id: 't1', title: '整理周报', status: 'running', created_at: '2026-12-23T09:00:00Z' },
    { id: 't2', title: '旧任务', status: 'done', created_at: '2026-12-01T09:00:00Z' }],
  roots: ['/Users/me/资料'],
  progressRoots: [],
  coverage: [{ root: '/Users/me/资料', space: 'work', documents: 12, errors: 0, complete: true, has_checkpoint: false, last_scan: '2026-12-23T08:00:00Z', scan_status: '扫描完成' }],
  indexStatus: { roots: 1, documents: 12, pending_semantic_documents: 0 },
  exportSummary: { nodes: 6, edges: 1, documents: 12 },
};
const view = P.buildOneScreen(fixture);
assert.equal(view.isEmpty, false);
assert.equal(view.space, 'work');
assert.deepEqual(view.who.facts.map((m) => m.label), ['住在上海']);
assert.deepEqual(view.who.orgs.map((m) => m.label), ['星河公司']);
assert.equal(view.doing.projects[0].progress.next_step, '等张总确认');
assert.deepEqual(view.doing.tasks.map((t) => t.id), ['t1']);
assert.deepEqual(view.doing.promises.map((m) => m.label), ['周五前交方案']);
assert.equal(view.people[0].relationCount, 1);
assert.ok(!view.recent.some((m) => m.kind === 'document'), '最近学到不刷文档条目');
assert.equal(view.documentCount, 1);
assert.equal(view.pending[0].conflict_label, '喜欢喝咖啡');
// 未确认：项目/人物/组织（fact 已确认不在内）
assert.deepEqual(view.unreviewed.map((m) => m.id).sort(), ['n-org', 'n-person', 'n-proj', 'n-promise'].sort());
assert.deepEqual(view.freshness.counts, { fresh: 1, aging: 1, stale: 2, total: 4 });
assert.deepEqual(view.freshness.reviewBatch.map((m) => m.id), ['n-person']);
assert.ok(view.freshness.attention.some((m) => m.id === 'n-only-fresh'),
  '节点列表外的新鲜度条目也要能处理');
assert.equal(view.truncatedList, false);
assert.equal(P.buildOneScreen({ stats: { total: 500, by_kind: [] }, nodes: fixture.nodes }).truncatedList, true);
const emptyView = P.buildOneScreen({ stats: { total: 0, by_kind: [] }, nodes: [], pending: { pending: [] }, roots: [] });
assert.equal(emptyView.isEmpty, true);
assert.equal(emptyView.hasRoots, false);

// ── 静态：只用真实存在的后端命令，参数与 Rust 签名一致 ───────────────────
const registered = new Set([...lib.matchAll(/::(cmd_[a-z_]+),/g)].map((m) => m[1]));
const used = [...new Set([...js.matchAll(/(?:invoke|safe)\('([a-z_]+)'/g)].map((m) => m[1]))].sort();
const expected = [
  'cmd_confirm_memory_fresh', 'cmd_delete_ontology_memory', 'cmd_export_ontology',
  'cmd_get_ontology_evidence', 'cmd_get_state', 'cmd_get_tasks',
  'cmd_import_external_memory_preview', 'cmd_index_directory', 'cmd_index_status',
  'cmd_list_index_scan_progress', 'cmd_list_index_source_coverage',
  'cmd_list_indexed_roots', 'cmd_list_memory_freshness', 'cmd_list_ontology',
  'cmd_list_ontology_edges', 'cmd_list_pending_memory_imports',
  'cmd_ontology_export_summary', 'cmd_ontology_stats', 'cmd_pause_index',
  'cmd_pick_index_directory', 'cmd_pick_memory_import_source',
  'cmd_pick_ontology_export_destination', 'cmd_project_progress',
  'cmd_resolve_pending_memory', 'cmd_review_ontology_node',
  'cmd_update_ontology_memory',
].sort();
assert.deepEqual(used, expected, `命令清单变化需同步核对后端：${used.join(',')}`);
for (const cmd of used) assert.ok(registered.has(cmd), `${cmd} 未在 lib.rs 注册`);
for (const snippet of [
  "safe('cmd_list_ontology', { kind: null })",
  "{ nodeIds: [id] }",
  "{ nodeId: id, label }",
  "{ nodeId: id }",
  "status: 'confirmed', confidence: 1",
  "{ ids, accept }",
  "{ path, text: null }",
  "{ path: null, text }",
  "invoke('cmd_export_ontology', { path })",
  "{ path, allowWholeVolume: !!allowWholeVolume, automatic: false }",
  "listen('index-scan-progress'",
  'CopernicusOntology',
]) assert.ok(js.includes(snippet), `缺少接线：${snippet}`);
const jsCode = js.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
assert.ok(!/(?<![\w.])prompt\(/.test(jsCode), '不许原生 prompt，手输路径/记忆都不行');
assert.ok(!/(?<![\w.])confirm\(/.test(jsCode), '不许原生 confirm，走注入的 confirm');

// CSS 黑白灰：所有十六进制颜色必须是灰阶
for (const m of css.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 8, `非黑白灰颜色 #${m[1]}`);
}
assert.ok(css.includes('.co-grid') && css.includes('.co-primary') && css.includes('@media'));

// ── 挂载行为（假 DOM + 假 invoke，命令全走真实名字） ─────────────────────
function fakeEl() {
  return {
    innerHTML: '', listeners: {}, scanText: null, pasteValue: '', pendingBoxes: [],
    addEventListener(type, fn) { this.listeners[type] = fn; },
    removeEventListener(type) { delete this.listeners[type]; },
    querySelector(sel) {
      if (sel === '[data-scan-text]') return this.scanText;
      if (sel === '[data-paste-input]') return { value: this.pasteValue };
      return null;
    },
    querySelectorAll(sel) { return sel === '.co-pending-check' ? this.pendingBoxes : []; },
  };
}
function button(dataset, editValue) {
  const btn = {
    dataset, disabled: false,
    closest(sel) {
      if (sel === '[data-action]') return btn;
      if (sel === '[data-memory-row]') {
        return { querySelector: () => ({ value: editValue ?? '' }) };
      }
      return null;
    },
  };
  return btn;
}
const tick = () => new Promise((r) => setImmediate(r));

function mockBackend(overrides = {}) {
  const calls = [];
  const data = {
    cmd_get_state: { mode: 'panel', work_mode: 'work', local_model_ok: false, cloud_provider: '', ontology_nodes: 6, pending_approvals: 0, running_tasks: 1 },
    cmd_ontology_stats: fixture.stats,
    cmd_list_ontology: fixture.nodes,
    cmd_list_memory_freshness: fixture.freshness,
    cmd_list_pending_memory_imports: fixture.pending,
    cmd_list_ontology_edges: fixture.edges,
    cmd_project_progress: fixture.projectProgress,
    cmd_get_tasks: fixture.tasks,
    cmd_list_indexed_roots: fixture.roots,
    cmd_list_index_scan_progress: [],
    cmd_index_status: fixture.indexStatus,
    cmd_list_index_source_coverage: fixture.coverage,
    cmd_ontology_export_summary: fixture.exportSummary,
    cmd_get_ontology_evidence: [{ source_type: 'file', path: '/docs/方案.md', excerpt: '张总确认了排期', indexed_at: '2026-12-23T08:00:00Z' }],
    cmd_confirm_memory_fresh: { confirmed: 1 },
    cmd_update_ontology_memory: null,
    cmd_delete_ontology_memory: null,
    cmd_review_ontology_node: {},
    cmd_resolve_pending_memory: { accepted: 1, merged: 0, rejected: 0 },
    cmd_pick_memory_import_source: '/tmp/旧AI记忆.txt',
    cmd_import_external_memory_preview: { total: 2, truncated: false },
    cmd_pick_ontology_export_destination: '/tmp/copernicus-brain.json',
    cmd_export_ontology: '已导出 6 个节点、1 条关系、12 份正文到 /tmp/copernicus-brain.json',
    cmd_pick_index_directory: '/Users/me/新资料',
    cmd_index_directory: '本轮整理 10 项',
    cmd_pause_index: null,
  };
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    if (overrides[cmd]) return overrides[cmd](args, calls);
    if (!(cmd in data)) throw new Error(`未预期的命令 ${cmd}`);
    return data[cmd];
  };
  return { calls, invoke };
}

(async () => {
  // 有数据的一屏
  const el = fakeEl();
  const backend = mockBackend();
  const toasts = [];
  let confirmAnswer = true;
  const confirms = [];
  let progressHandler = null;
  const handle = api.mount(el, {
    invoke: backend.invoke,
    toast: (m) => toasts.push(m),
    confirm: async (m) => { confirms.push(m); return confirmAnswer; },
    listen: async (event, fn) => { assert.equal(event, 'index-scan-progress'); progressHandler = fn; return () => {}; },
  });
  await handle.ready;
  for (const text of ['我的本体', '我是谁', '在做什么', '重要的人', '最近学到什么',
    '待确认记忆', '记忆新鲜度', '扫描建本体', '把你的本体打包带走',
    '住在上海', '来源：你亲口说的', '2026-12-20 确认过', '张总', '确认时间没记清',
    '按和你的资料连着的关系条数排', '等张总确认', '正在跑的任务',
    '喜欢喝茶', '说法不一样', '先审后存', '还新鲜 1 条', '该确认一下了 2 条',
    '已选 1 个文件夹', '里面有 6 条记忆']) {
    assert.ok(el.innerHTML.includes(text), `一屏缺少：${text}`);
  }
  assert.ok(!el.innerHTML.includes('先选一个文件夹，哥白尼就开始认识你'), '有数据不该显示空态引导');
  const click = (btn) => el.listeners.click({ target: btn });

  // 看来源 → 真证据命令
  await click(button({ action: 'evidence', id: 'n-person' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_get_ontology_evidence' && a.nodeId === 'n-person'));
  assert.ok(el.innerHTML.includes('/docs/方案.md') && el.innerHTML.includes('索引时间'));

  // 还对 / 确认未确认条目
  await click(button({ action: 'fresh-one', id: 'n-person' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_confirm_memory_fresh' && a.nodeIds[0] === 'n-person'));
  await click(button({ action: 'review-confirm', id: 'n-proj' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_review_ontology_node'
    && a.nodeId === 'n-proj' && a.status === 'confirmed' && a.confidence === 1));

  // 先审后存：勾选存下来；搬文件只进待确认
  el.pendingBoxes = [{ checked: true, value: 'pend1' }, { checked: false, value: 'pend2' }];
  await click(button({ action: 'pending-accept' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_resolve_pending_memory'
    && a.accept === true && a.ids.length === 1 && a.ids[0] === 'pend1'));
  await click(button({ action: 'import-file' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_import_external_memory_preview'
    && a.path === '/tmp/旧AI记忆.txt' && a.text === null));
  assert.ok(toasts.some((t) => t.includes('待确认区')));

  // 纠正：空值不发命令；有值走 update
  await click(button({ action: 'edit', id: 'n-fact' }));
  const before = backend.calls.length;
  await click(button({ action: 'edit-save', id: 'n-fact' }, '   '));
  assert.ok(!backend.calls.slice(before).some(([c]) => c === 'cmd_update_ontology_memory'));
  await click(button({ action: 'edit-save', id: 'n-fact' }, '住在北京'));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_update_ontology_memory'
    && a.nodeId === 'n-fact' && a.label === '住在北京'));

  // 删除：确认拒绝不删，同意才删
  confirmAnswer = false;
  await click(button({ action: 'delete', id: 'n-fact' }));
  assert.ok(!backend.calls.some(([c]) => c === 'cmd_delete_ontology_memory'));
  confirmAnswer = true;
  await click(button({ action: 'delete', id: 'n-fact' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_delete_ontology_memory' && a.nodeId === 'n-fact'));
  assert.ok(confirms.some((m) => m.includes('住在上海')));

  // 导出：点选目的地 → 导出
  await click(button({ action: 'export' }));
  assert.ok(backend.calls.some(([c, a]) => c === 'cmd_export_ontology' && a.path === '/tmp/copernicus-brain.json'));
  handle.destroy();
  assert.equal(el.innerHTML, '');

  // 空态引导 + 选文件夹扫描进度（事件驱动百分比）
  const el2 = fakeEl();
  el2.scanText = { textContent: '' };
  let resolveScan;
  const emptyBackend = mockBackend({
    cmd_ontology_stats: () => ({ total: 0, by_kind: [] }),
    cmd_list_ontology: () => [],
    cmd_list_memory_freshness: () => ({ items: [], total: 0, stale_count: 0, review_batch_ids: [] }),
    cmd_list_pending_memory_imports: () => ({ pending: [], total: 0 }),
    cmd_list_ontology_edges: () => [],
    cmd_project_progress: () => [],
    cmd_get_tasks: () => [],
    cmd_list_indexed_roots: () => [],
    cmd_list_index_source_coverage: () => [],
    cmd_index_status: () => ({ roots: 0, documents: 0, pending_semantic_documents: 0 }),
    cmd_ontology_export_summary: () => ({ nodes: 0, edges: 0, documents: 0 }),
    cmd_index_directory: () => new Promise((r) => { resolveScan = r; }),
  });
  let progress2 = null;
  const handle2 = api.mount(el2, {
    invoke: emptyBackend.invoke, toast: () => {}, confirm: async () => true,
    listen: async (_e, fn) => { progress2 = fn; return () => {}; },
  });
  await handle2.ready;
  for (const text of ['先选一个文件夹，哥白尼就开始认识你', '选一次文件夹就是一次授权',
    '还不知道你是谁', '选一个文件夹开始']) {
    assert.ok(el2.innerHTML.includes(text), `空态缺少：${text}`);
  }
  const scanClick = el2.listeners.click({ target: button({ action: 'pick-folder' }) });
  await tick(); await tick();
  assert.ok(emptyBackend.calls.some(([c, a]) => c === 'cmd_index_directory'
    && a.path === '/Users/me/新资料' && a.allowWholeVolume === false && a.automatic === false));
  assert.ok(el2.innerHTML.includes('暂停扫描'));
  progress2({ payload: { path: '/Users/me/新资料', stage: 'processing', processed: 30, total: 100 } });
  assert.match(el2.scanText.textContent, /30 \/ 100 项（30%）/);
  resolveScan('本轮整理 100 项');
  await scanClick;
  assert.ok(el2.innerHTML.includes('本轮整理 100 项'));
  handle2.destroy();

  // 整盘：后端拒绝后经 confirm 才带 allowWholeVolume 重试
  const el3 = fakeEl();
  let attempts = 0;
  const wholeBackend = mockBackend({
    cmd_pick_index_directory: () => '/',
    cmd_index_directory: (args) => {
      attempts += 1;
      if (!args.allowWholeVolume) throw new Error('整盘扫描需要在界面中明确确认后才能开始');
      return '整盘整理完成';
    },
  });
  const handle3 = api.mount(el3, {
    invoke: wholeBackend.invoke, toast: () => {}, confirm: async () => true,
    listen: async () => () => {},
  });
  await handle3.ready;
  await el3.listeners.click({ target: button({ action: 'pick-folder' }) });
  assert.equal(attempts, 2);
  assert.ok(wholeBackend.calls.some(([c, a]) => c === 'cmd_index_directory' && a.allowWholeVolume === true));
  handle3.destroy();

  console.log('test-core-ontology: 全部断言通过');
})().catch((error) => { console.error(error); process.exit(1); });
