// 本体一屏（core-ontology）：我是谁 / 在做什么 / 重要的人 / 最近学到什么 /
// 待确认记忆，加上记忆新鲜度、先审后存、纠正/删除、导出、扫描建本体进度、
// 空态选文件夹一次授权。只调用后端真实存在的命令（参数逐个核对过 Rust 源码
// 与 lib.rs 注册表，见 test-core-ontology.cjs 的命令清单断言）。
//
// 诚实口径：
// - 本体里没有「我是谁」的专用节点，就只展示真实的 fact/org 条目，没有就说
//   还不知道，绝不替用户编身份；「重要的人」按关系条数排并明说口径。
// - 每条记忆显示来源与确认时间；后端没记清就写「没记清」，不拿更新时间冒充。
// - 置信度只在 props 里真有数字时才显示，不默认编一个百分比。
// - 扫描进度只用 index-scan-progress 事件的 processed/total；total 为 0 时
//   不显示百分比。选文件夹用系统点选器，选完即一次授权，不手输路径。
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CopernicusOntology = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const T = (s) => (typeof uiText === 'function' ? uiText(s) : s);
  const tpl = (s, vars) => {
    let out = T(s);
    Object.keys(vars || {}).forEach((k) => { out = out.split(`{${k}}`).join(String(vars[k])); });
    return out;
  };

  // ── 纯逻辑（node 测试直接 require 本文件测这一层） ─────────────────────

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const KIND_LABELS = {
    person: '人物', org: '组织', project: '项目', event: '事件', promise: '承诺',
    money: '金额', fact: '记住的事', document: '文档', directory: '目录',
    folder: '目录', file: '文件', spreadsheet: '表格', image: '图片',
    video: '视频', conversation: '会话',
  };
  const kindLabel = (k) => (KIND_LABELS[k] ? T(KIND_LABELS[k]) : T('条目'));

  // 后端 scan_status 是中文原串，非中文界面须走字典；白名单外不原样上屏。
  const SCAN_STATUS_KEYS = ['待续扫描', '部分失败', '完成（含主动跳过）', '扫描完成', '状态未知'];
  const scanStatusLabel = (status, complete) => {
    if (SCAN_STATUS_KEYS.includes(status)) return T(status);
    if (status) return T('状态未知');
    return T(complete ? '扫描完成' : '可继续扫描');
  };

  const DOC_KINDS = ['document', 'directory', 'folder', 'file', 'spreadsheet', 'image', 'video'];
  const isDocKind = (k) => DOC_KINDS.includes(k);

  // 与后端 competitor_p0::source_key 同口径：props.source_label 优先，
  // 其次 props.source 映射；认不出的原样说「来源记的是…」，不猜。
  function nodeSourceKey(node) {
    const props = (node && node.props && typeof node.props === 'object') ? node.props : {};
    if (typeof props.source_label === 'string' && props.source_label) return props.source_label;
    switch (props.source) {
      case 'manual': case 'user': case 'conversation': return 'user_said';
      case 'file_index': case 'file': case 'scan': return 'file';
      case 'group_chat': return 'group_chat';
      case 'import': return 'import:以前用的 AI';
      default:
        if (typeof props.source === 'string' && props.source.startsWith('channel')) return 'channel';
        return 'unknown';
    }
  }

  function sourceText(key) {
    const k = String(key || 'unknown');
    if (k === 'user_said') return T('你亲口说的');
    if (k === 'file') return T('从你的文件里看到的');
    if (k === 'channel') return T('从连接的服务里看到的');
    if (k === 'group_chat') return T('从群聊里看到的');
    if (k === 'import:backup') return T('从备份文件导入的');
    if (k.startsWith('import:')) return tpl('从{name}搬来的', { name: k.slice(7) || T('以前用的 AI') });
    if (k === 'unknown' || !k) return T('来源没记清');
    return tpl('来源记的是「{k}」', { k });
  }

  const validTime = (s) => {
    if (typeof s !== 'string' || !s) return null;
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  };

  // 确认时间：只认 freshness 的 last_confirmed_at，其次 props.last_confirmed_at，
  // 再其次已确认/已修正的 reviewed_at（与后端 last_confirmed_at 同口径）。
  function confirmedAt(node, fresh) {
    if (fresh && fresh.confirmed_known && validTime(fresh.last_confirmed_at)) {
      return fresh.last_confirmed_at;
    }
    const props = (node && node.props && typeof node.props === 'object') ? node.props : {};
    if (validTime(props.last_confirmed_at)) return props.last_confirmed_at;
    if (['confirmed', 'corrected'].includes(props.review_status)
        && validTime(props.reviewed_at)) return props.reviewed_at;
    return null;
  }

  function timeText(iso, ageDays, now) {
    const t = validTime(iso);
    if (!t) return T('确认时间没记清');
    const date = new Date(t).toISOString().slice(0, 10);
    let days = (typeof ageDays === 'number' && Number.isFinite(ageDays))
      ? Math.max(0, Math.floor(ageDays))
      : Math.max(0, Math.floor(((now || Date.now()) - t) / 864e5));
    const age = days === 0 ? T('今天') : days === 1 ? T('昨天') : tpl('{days} 天前', { days });
    return tpl('{date} 确认过（{age}）', { date, age });
  }

  const tierText = (t) => (t === 'fresh' ? T('还新鲜') : t === 'aging' ? T('有点旧了')
    : t === 'stale' ? T('该确认一下了') : '');
  const reviewText = (s) => (s === 'confirmed' ? T('已确认') : s === 'corrected' ? T('已修正') : T('待确认'));

  // 把节点与新鲜度条目按 id 合并成一条可展示的记忆；fresh 可缺（文档类）。
  function normalizeMemory(node, fresh, now) {
    const props = (node.props && typeof node.props === 'object') ? node.props : {};
    const sourceKey = (fresh && fresh.source_key) || nodeSourceKey(node);
    const at = confirmedAt(node, fresh);
    const confidence = (typeof props.confidence === 'number' && Number.isFinite(props.confidence))
      ? Math.round(Math.min(1, Math.max(0, props.confidence)) * 100) : null;
    return {
      id: node.id, kind: node.kind || (fresh && fresh.kind) || 'fact',
      label: node.label || (fresh && fresh.label) || '',
      space: node.space || '', props,
      sourceKey, sourceText: sourceText(sourceKey),
      confirmedAt: at,
      timeText: timeText(at, fresh ? fresh.age_days : null, now),
      tier: fresh ? fresh.tier : null,
      ageDays: fresh && typeof fresh.age_days === 'number' ? fresh.age_days : null,
      reviewStatus: props.review_status || null,
      confidence,
    };
  }

  function memoryMeta(m) {
    const parts = [tpl('来源：{source}', { source: m.sourceText }), m.timeText];
    if (m.tier) parts.push(tierText(m.tier));
    if (!isDocKind(m.kind)) parts.push(reviewText(m.reviewStatus));
    if (m.confidence !== null) parts.push(tpl('置信度 {n}%', { n: m.confidence }));
    return parts.filter(Boolean).join(' · ');
  }

  // 事实属性：系统治理键不展示为事实（与后端 RESERVED_PROP_KEYS 对齐，
  // 另加本屏已单独展示的 source_label / last_confirmed_at）。
  const RESERVED_PROP_KEYS = ['id', 'kind', 'space', 'ts', 'source', 'source_label',
    'confidence', 'review_status', 'reviewed_at', 'last_confirmed_at',
    'original_label', 'original_props'];
  function factProps(node) {
    const props = (node && node.props && typeof node.props === 'object') ? node.props : {};
    return Object.keys(props)
      .filter((k) => !RESERVED_PROP_KEYS.includes(k))
      .map((k) => ({ key: k, value: props[k] }))
      .filter((f) => f.value !== null && f.value !== undefined && String(f.value) !== '');
  }

  function freshnessCounts(items) {
    const counts = { fresh: 0, aging: 0, stale: 0, total: 0 };
    for (const item of items || []) {
      counts.total += 1;
      if (counts[item.tier] !== undefined) counts[item.tier] += 1;
    }
    return counts;
  }

  // 重要的人：按与本体其它条目连着的关系条数排（真实计数），并列保持后端顺序。
  function rankPeople(people, edges) {
    const degree = new Map();
    for (const e of edges || []) {
      if (e.source) degree.set(e.source, (degree.get(e.source) || 0) + 1);
      if (e.target) degree.set(e.target, (degree.get(e.target) || 0) + 1);
    }
    return (people || [])
      .map((p, i) => ({ ...p, relationCount: degree.get(p.id) || 0, _order: i }))
      .sort((a, b) => (b.relationCount - a.relationCount) || (a._order - b._order))
      .map(({ _order, ...p }) => p);
  }

  const ACTIVE_TASK_STATUSES = ['pending', 'running', 'wait_approval'];
  function activeTasks(tasks) {
    return (tasks || []).filter((t) => ACTIVE_TASK_STATUSES.includes(String(t.status || '')));
  }
  const taskStatusText = (s) => ({
    pending: T('排队中'), running: T('正在做'), wait_approval: T('等你拍板'),
    done: T('做完了'), completed: T('做完了'), failed: T('没做成'),
    cancelled: T('已停止'), stopped: T('已停止'), paused: T('已暂停'),
  }[s] || T('状态未知'));

  // 扫描进度：只有 total>0 才给百分比，listing 阶段不编数字。
  function scanPercent(payload) {
    const total = Number(payload && payload.total) || 0;
    const processed = Number(payload && payload.processed) || 0;
    if (!total) return null;
    return Math.min(100, Math.max(0, Math.round((processed / total) * 100)));
  }
  function scanProgressText(payload) {
    const p = payload || {};
    if (p.stage === 'listing') return T('正在查看文件夹内容…');
    if (p.stage === 'processing') {
      const pct = scanPercent(p);
      return pct === null
        ? tpl('正在整理资料：已检查 {n} 项…', { n: Number(p.processed) || 0 })
        : tpl('正在整理资料：已检查 {done} / {total} 项（{pct}%）',
          { done: Number(p.processed) || 0, total: Number(p.total) || 0, pct });
    }
    if (p.stage === 'finished') return T('这一轮扫描完了。');
    if (p.stage === 'failed') return T('这一轮扫描没完成。');
    return T('正在扫描…');
  }
  const isWholeVolumeError = (e) => /整盘扫描需要/.test(String((e && e.message) || e || ''));

  const displayPath = (p) => String(p ?? '').replace(/^\\\\\?\\/, '');

  function exportSummaryText(summary) {
    if (!summary) return T('导出成一个文件就能带走、备份、换电脑导入。只含记忆、关系和已索引正文，不含密码、密钥和通道配置。');
    return tpl('里面有 {nodes} 条记忆、{edges} 条关系、{documents} 份文件正文。没有密码和密钥，别人拿到这个文件也登不进你的账号。',
      { nodes: Number(summary.nodes) || 0, edges: Number(summary.edges) || 0,
        documents: Number(summary.documents) || 0 });
  }

  function validateLabel(text) {
    const label = String(text ?? '').trim();
    return label ? label : null;
  }

  // 一屏视图模型：所有分区都从真实返回里切，不补、不猜。
  function buildOneScreen(data, now) {
    const d = data || {};
    const nodes = Array.isArray(d.nodes) ? d.nodes : [];
    const freshItems = (d.freshness && Array.isArray(d.freshness.items)) ? d.freshness.items : [];
    const freshById = new Map(freshItems.map((f) => [f.id, f]));
    // cmd_list_ontology 已按 ts 倒序（最近更新在前）返回，顺序即「最近」口径。
    const memories = nodes.map((n) => normalizeMemory(n, freshById.get(n.id), now));
    const byKind = (kind) => memories.filter((m) => m.kind === kind);
    const progressById = new Map((d.projectProgress || []).map((p) => [p.id, p]));
    const pending = (d.pending && Array.isArray(d.pending.pending)) ? d.pending.pending : [];
    const counts = freshnessCounts(freshItems);
    const memoryById = new Map(memories.map((m) => [m.id, m]));
    // 新鲜度里有、节点列表（上限 200 条）里没有的条目，也能改/删/确认。
    const freshOnly = (f) => memoryById.get(f.id)
      || normalizeMemory({ id: f.id, kind: f.kind, label: f.label, props: {} }, f, now);
    const statsTotal = d.stats && typeof d.stats.total === 'number' ? d.stats.total : null;

    return {
      space: d.state && d.state.work_mode === 'life' ? 'life' : 'work',
      statsTotal,
      byKindCounts: (d.stats && Array.isArray(d.stats.by_kind)) ? d.stats.by_kind : [],
      listedCount: nodes.length,
      truncatedList: statsTotal !== null && statsTotal > nodes.length,
      isEmpty: statsTotal === 0 && nodes.length === 0 && pending.length === 0,
      hasRoots: Array.isArray(d.roots) && d.roots.length > 0,
      who: { facts: byKind('fact').slice(0, 6), orgs: byKind('org').slice(0, 4) },
      doing: {
        projects: byKind('project').slice(0, 6).map((m) => ({
          ...m, progress: progressById.get(m.id) || null,
        })),
        tasks: activeTasks(d.tasks).slice(0, 6),
        promises: byKind('promise').slice(0, 4),
      },
      people: rankPeople(byKind('person'), d.edges).slice(0, 8),
      recent: memories.filter((m) => !isDocKind(m.kind)).slice(0, 8),
      documentCount: memories.filter((m) => isDocKind(m.kind)).length,
      pending,
      unreviewed: memories
        .filter((m) => !isDocKind(m.kind) && m.reviewStatus !== 'confirmed' && m.reviewStatus !== 'corrected')
        .slice(0, 8),
      freshness: {
        counts,
        staleCount: d.freshness && typeof d.freshness.stale_count === 'number'
          ? d.freshness.stale_count : counts.stale,
        // 晨报分批：后端 review_batch_ids 每天最多 5 条，原样用。
        reviewBatch: ((d.freshness && d.freshness.review_batch_ids) || [])
          .map((id) => freshItems.find((f) => f.id === id))
          .filter(Boolean).map(freshOnly),
        attention: freshItems.filter((f) => f.tier !== 'fresh').slice(0, 8).map(freshOnly),
      },
      scan: {
        roots: Array.isArray(d.roots) ? d.roots : [],
        progressRoots: Array.isArray(d.progressRoots) ? d.progressRoots : [],
        coverage: Array.isArray(d.coverage) ? d.coverage : [],
        indexStatus: d.indexStatus || null,
      },
      exportSummary: d.exportSummary || null,
      memoryById,
    };
  }

  // ── 挂载 ────────────────────────────────────────────────────────────────
  // mount(el, { invoke, toast, confirm, listen? })
  //   invoke(cmd, args) -> Promise（Tauri invoke）；toast(msg)；
  //   confirm(msg) -> boolean|Promise<boolean>（页面内确认，不用原生弹窗）；
  //   listen 可选：不传时尝试 window.__TAURI__.event.listen 订扫描进度。
  // 返回 { refresh, destroy, ready }，ready 在首屏数据回来后 resolve。
  function mount(el, opts) {
    const options = opts || {};
    const invoke = options.invoke;
    const toast = typeof options.toast === 'function' ? options.toast : () => {};
    const confirmFn = typeof options.confirm === 'function'
      ? options.confirm : async () => false;
    if (!el || typeof invoke !== 'function') {
      throw new Error('CopernicusOntology.mount 需要 el 和 invoke');
    }

    let destroyed = false;
    let view = null;
    let loadErrors = [];
    let editingId = null;
    let expandedId = null;
    let evidenceById = new Map();
    let pasteOpen = false;
    let busy = false;
    let scanning = null; // { path, text, percent }
    let scanNote = '';
    let unlisten = null;
    let pollTimer = null;

    const safe = async (cmd, args) => {
      try { return { ok: true, value: await invoke(cmd, args) }; }
      catch (error) { return { ok: false, error, cmd }; }
    };
    const errText = (e) => {
      const raw = String((e && e.message) || e || '').trim();
      return /[\u4e00-\u9fff]/.test(raw) && raw.length <= 120 ? raw : T('这一步没成功，稍后再试一次。');
    };

    async function load() {
      // 参数逐个核对 Rust 签名：无参命令不传 args，camelCase 与 Tauri 约定一致。
      const [state, stats, nodes, freshness, pending, edges, projectProgress, tasks,
        roots, progressRoots, indexStatus, coverage, exportSummary] = await Promise.all([
        safe('cmd_get_state'),
        safe('cmd_ontology_stats'),
        safe('cmd_list_ontology', { kind: null }),
        safe('cmd_list_memory_freshness'),
        safe('cmd_list_pending_memory_imports'),
        safe('cmd_list_ontology_edges'),
        safe('cmd_project_progress'),
        safe('cmd_get_tasks'),
        safe('cmd_list_indexed_roots'),
        safe('cmd_list_index_scan_progress'),
        safe('cmd_index_status'),
        safe('cmd_list_index_source_coverage'),
        safe('cmd_ontology_export_summary'),
      ]);
      if (destroyed) return;
      const all = [state, stats, nodes, freshness, pending, edges, projectProgress,
        tasks, roots, progressRoots, indexStatus, coverage, exportSummary];
      loadErrors = all.filter((r) => !r.ok).map((r) => r.cmd);
      view = buildOneScreen({
        state: state.ok ? state.value : null,
        stats: stats.ok ? stats.value : null,
        nodes: nodes.ok ? nodes.value : [],
        freshness: freshness.ok ? freshness.value : null,
        pending: pending.ok ? pending.value : null,
        edges: edges.ok ? edges.value : [],
        projectProgress: projectProgress.ok ? projectProgress.value : [],
        tasks: tasks.ok ? tasks.value : [],
        roots: roots.ok ? roots.value : [],
        progressRoots: progressRoots.ok ? progressRoots.value : [],
        indexStatus: indexStatus.ok ? indexStatus.value : null,
        coverage: coverage.ok ? coverage.value : [],
        exportSummary: exportSummary.ok ? exportSummary.value : null,
      });
      render();
    }

    function memoryRow(m, extra) {
      const editing = editingId === m.id;
      const expanded = expandedId === m.id;
      const facts = factProps(m);
      let evidenceHtml = '';
      if (expanded) {
        const ev = evidenceById.get(m.id);
        const factHtml = facts.length
          ? `<div class="co-evidence">${facts.map((f) => `<div>${esc(f.key)}：${esc(String(f.value))}</div>`).join('')}</div>`
          : '';
        if (ev === undefined) evidenceHtml = `<div class="co-evidence co-muted">${T('正在读取来源证据…')}</div>`;
        else if (!ev.length) evidenceHtml = `${factHtml}<div class="co-evidence co-muted">${T('目前没有可追溯的来源证据。')}</div>`;
        else {
          evidenceHtml = factHtml + ev.map((item) => `
            <div class="co-evidence">
              <div>${esc(item.source_type === 'chat' ? T('用户对话') : (item.path || T('来源没记清')))}</div>
              ${item.excerpt ? `<div class="co-muted">${esc(item.excerpt)}</div>` : ''}
              <div class="co-muted">${tpl('{label}：{time}', { label: item.source_type === 'chat' ? T('发送时间') : T('索引时间'), time: esc(item.indexed_at || T('没记清')) })}</div>
            </div>`).join('');
        }
      }
      return `
      <div class="co-row" data-memory-row="${esc(m.id)}">
        <div class="co-row-main">
          ${editing
            ? `<input class="co-edit-input" data-edit-input="${esc(m.id)}" value="${esc(m.label)}" aria-label="${esc(T('改这条记忆'))}">`
            : `<div class="co-label">${esc(m.label)}</div>`}
          <div class="co-muted">${esc(kindLabel(m.kind))} · ${esc(memoryMeta(m))}</div>
          ${extra || ''}
          ${evidenceHtml}
        </div>
        <div class="co-actions">
          ${editing
            ? `<button type="button" data-action="edit-save" data-id="${esc(m.id)}">${T('保存')}</button>
               <button type="button" data-action="edit-cancel">${T('取消')}</button>`
            : `<button type="button" data-action="evidence" data-id="${esc(m.id)}">${expanded ? T('收起来源') : T('看来源')}</button>
               <button type="button" data-action="edit" data-id="${esc(m.id)}">${T('纠正')}</button>
               <button type="button" data-action="delete" data-id="${esc(m.id)}">${T('删除')}</button>`}
        </div>
      </div>`;
    }

    const emptyLine = (text) => `<p class="co-muted">${esc(text)}</p>`;

    function render() {
      if (destroyed) return;
      if (!view) {
        el.innerHTML = `<div class="co-root"><p class="co-muted">${T('正在读你的本体…')}</p></div>`;
        return;
      }
      const v = view;
      const scanBanner = scanning
        ? `<div class="co-banner" role="status">
             <div class="co-banner-text" data-scan-text>${esc(scanning.text)}</div>
             <div class="co-muted">${esc(displayPath(scanning.path))}</div>
             ${scanning.percent !== null
               ? `<div class="co-bar"><i data-scan-bar style="width:${scanning.percent}%"></i></div>` : ''}
             <div class="co-actions"><button type="button" data-action="pause-scan">${T('暂停扫描（进度会保存）')}</button></div>
           </div>`
        : (scanNote ? `<div class="co-banner" role="status">${esc(scanNote)}</div>` : '');

      const checkpointRows = v.scan.progressRoots.map((root) => `
        <div class="co-row"><div class="co-row-main">
          <div class="co-label">${T('扫描没扫完，可接着扫')}</div>
          <div class="co-muted co-path">${esc(displayPath(root))}</div></div>
          <div class="co-actions"><button type="button" data-action="scan-root" data-path="${esc(root)}" ${scanning ? 'disabled' : ''}>${T('继续扫描')}</button></div>
        </div>`).join('');
      const coverageRows = v.scan.coverage.map((c) => `
        <div class="co-muted co-path">${esc(displayPath(c.root))} · ${esc(scanStatusLabel(c.scan_status, c.complete))}
          · ${tpl('正文 {n} 份', { n: Number(c.documents) || 0 })}${c.errors ? ` · ${tpl('{n} 项没读出来', { n: Number(c.errors) })}` : ''}
          ${c.last_scan ? ` · ${tpl('最近扫描 {time}', { time: esc(String(c.last_scan).slice(0, 16).replace('T', ' ')) })}` : ` · ${T('扫描时间没记清')}`}</div>`).join('');
      const indexLine = v.scan.indexStatus
        ? tpl('已选 {n} 个文件夹 · 已读 {m} 份正文',
            { n: Number(v.scan.indexStatus.roots) || 0, m: Number(v.scan.indexStatus.documents) || 0 })
          + (v.scan.indexStatus.pending_semantic_documents
            ? ` · ${tpl('{n} 份还在后台整理搜索', { n: Number(v.scan.indexStatus.pending_semantic_documents) })}` : '')
        : T('文件夹状态没读出来。');

      const whoHtml = (v.who.facts.length || v.who.orgs.length)
        ? v.who.facts.map((m) => memoryRow(m)).join('')
          + (v.who.orgs.length
            ? `<h4>${T('相关的组织')}</h4>${v.who.orgs.map((m) => memoryRow(m)).join('')}` : '')
        : emptyLine(T('还不知道你是谁——本体里还没有关于你本人的条目，这里不会猜。扫一个文件夹、聊几句，或把以前用的 AI 记得的事搬过来，这里就会有你能改、能删的条目。'));

      const doingHtml = (v.doing.projects.length || v.doing.tasks.length || v.doing.promises.length)
        ? v.doing.projects.map((m) => memoryRow(m, m.progress
            ? `<div class="co-muted">${tpl('进展：{result}', { result: esc(m.progress.result || T('没记清')) })}`
              + `${m.progress.next_step ? ` · ${tpl('下一步：{next}', { next: esc(m.progress.next_step) })}` : ''}`
              + ` · ${esc(String(m.progress.saved_at || '').slice(0, 10) || T('保存时间没记清'))}`
              + `${m.progress.updated_files ? ` · ${tpl('之后有 {n} 份文件更新过', { n: Number(m.progress.updated_files) })}` : ''}</div>`
            : `<div class="co-muted">${T('还没记下进展。')}</div>`)).join('')
          + (v.doing.tasks.length
            ? `<h4>${T('正在跑的任务')}</h4>${v.doing.tasks.map((t) => `
              <div class="co-row"><div class="co-row-main">
                <div class="co-label">${esc(t.title || t.goal || T('没写标题的任务'))}</div>
                <div class="co-muted">${esc(taskStatusText(t.status))} · ${esc(String(t.created_at || '').slice(0, 16).replace('T', ' ') || T('创建时间没记清'))}</div>
              </div></div>`).join('')}` : '')
          + (v.doing.promises.length
            ? `<h4>${T('你答应过的事')}</h4>${v.doing.promises.map((m) => memoryRow(m)).join('')}` : '')
        : emptyLine(T('还没有记下在做的项目或任务。扫过文件夹、派过活之后，这里会显示真实进展。'));

      const peopleHtml = v.people.length
        ? `<p class="co-muted">${T('按和你的资料连着的关系条数排，不是猜谁重要。')}</p>`
          + v.people.map((m) => memoryRow(m,
            `<div class="co-muted">${m.relationCount ? tpl('和你的资料连着 {n} 条关系', { n: m.relationCount }) : T('关系还没整理出来')}</div>`)).join('')
        : emptyLine(T('还没整理出重要的人。文件和对话里提到的人会出现在这里。'));

      const recentHtml = v.recent.length
        ? v.recent.map((m) => memoryRow(m)).join('')
          + (v.documentCount ? `<p class="co-muted">${tpl('另外还有 {n} 份文件/目录条目，不在这列里刷屏。', { n: v.documentCount })}</p>` : '')
        : emptyLine(T('最近还没学到新东西。'));

      const pendingHtml = `
        <div class="co-actions co-import-actions">
          <button type="button" data-action="import-file">${T('把以前用的 AI 记得的事搬过来')}</button>
          <button type="button" data-action="import-paste-toggle">${T('粘贴也可以')}</button>
        </div>
        <p class="co-muted">${T('先审后存：搬来的先放在这里，你点头的才进本体，不点头的助手不会用。')}</p>
        ${pasteOpen ? `<textarea class="co-paste" data-paste-input rows="4" placeholder="${esc(T('一行一条，粘贴到这里'))}"></textarea>
          <div class="co-actions"><button type="button" data-action="import-paste-go">${T('搬过来，先审后存')}</button></div>` : ''}
        ${v.pending.length
          ? v.pending.map((p) => `
            <label class="co-row co-pending-row">
              <input type="checkbox" class="co-pending-check" value="${esc(p.id)}" checked>
              <span class="co-row-main">
                <span class="co-label">${esc(p.label)}</span>
                <span class="co-muted">${tpl('来源：{source} · {time} · 还没存进本体', { source: tpl('从{name}搬来的', { name: esc(p.source_name || T('以前用的 AI')) }), time: esc(String(p.created_at || '').slice(0, 16).replace('T', ' ') || T('搬来时间没记清')) })}</span>
                ${p.conflict_label ? `<span class="co-muted">${tpl('和你已有的「{label}」说法不一样，存下来会以搬来的为准。', { label: esc(p.conflict_label) })}</span>` : ''}
              </span>
            </label>`).join('')
            + `<div class="co-actions">
                 <button type="button" data-action="pending-accept">${T('选中的都存下来')}</button>
                 <button type="button" data-action="pending-reject">${T('选中的不要了')}</button>
               </div>`
          : emptyLine(T('没有等你点头的搬来记忆。'))}
        ${v.unreviewed.length
          ? `<h4>${T('已进本体、还没确认的')}</h4>${v.unreviewed.map((m) => memoryRow(m,
              `<div class="co-actions"><button type="button" data-action="review-confirm" data-id="${esc(m.id)}">${T('是对的，确认')}</button></div>`)).join('')}`
          : ''}`;

      const fresh = v.freshness;
      const freshHtml = `
        <p>${tpl('还新鲜 {fresh} 条 · 有点旧了 {aging} 条 · 该确认一下了 {stale} 条', { fresh: fresh.counts.fresh, aging: fresh.counts.aging, stale: fresh.counts.stale })}</p>
        <p class="co-muted">${tpl('按读到的 {total} 条算（不含文件条目）。久没确认的只提醒，不会自动删。', { total: fresh.counts.total })}</p>
        ${fresh.reviewBatch.length
          ? `<h4>${T('先确认这几条（一次最多 5 条）')}</h4>`
            + fresh.reviewBatch.map((m) => memoryRow(m,
              `<div class="co-actions"><button type="button" data-action="fresh-one" data-id="${esc(m.id)}">${T('还对')}</button></div>`)).join('')
            + `<div class="co-actions"><button type="button" data-action="fresh-batch">${T('这几条都还对')}</button></div>`
          : (fresh.attention.length
            ? fresh.attention.map((m) => memoryRow(m,
              `<div class="co-actions"><button type="button" data-action="fresh-one" data-id="${esc(m.id)}">${T('还对')}</button></div>`)).join('')
            : emptyLine(fresh.counts.total ? T('记忆都还新鲜，不用确认。') : T('还没有可确认的记忆。')))}`;

      el.innerHTML = `
      <div class="co-root">
        <header class="co-head">
          <div>
            <h2>${T('我的本体')}</h2>
            <p class="co-muted">${v.space === 'life' ? T('生活空间') : T('工作空间')}`
            + `${v.statsTotal !== null ? ` · ${tpl('本体里共 {n} 条', { n: v.statsTotal })}` : ` · ${T('条数没读出来')}`}`
            + `${v.byKindCounts.length ? `（${v.byKindCounts.map((k) => `${esc(kindLabel(k.kind))} ${Number(k.count) || 0}`).join(' · ')}）` : ''}`
            + `${v.truncatedList ? ` · ${tpl('本屏只拿到最近 {n} 条', { n: v.listedCount })}` : ''}</p>
          </div>
          <div class="co-actions">
            <button type="button" data-action="refresh">${T('刷新')}</button>
            <button type="button" data-action="export">${T('导出本体')}</button>
            <button type="button" class="co-primary" data-action="pick-folder" ${scanning ? 'disabled' : ''}>${T('选文件夹扫描')}</button>
          </div>
        </header>
        ${loadErrors.length ? `<div class="co-banner" role="status">${tpl('有 {n} 项没读出来，下面显示的是读到的部分；你的本体不受影响，点刷新再试。', { n: loadErrors.length })}</div>` : ''}
        ${v.isEmpty && !loadErrors.length ? `
          <section class="co-card co-empty">
            <h3>${T('先选一个文件夹，哥白尼就开始认识你')}</h3>
            <p>${v.hasRoots
              ? T('你已经选过文件夹了，但还没整理出条目。可以再扫一次，或换一个有文档的文件夹。')
              : T('选一次文件夹就是一次授权，不用填表、不用手输路径。哥白尼只在本机读这个文件夹，整理成你的本体；系统目录、隐藏项、缓存和符号链接会跳过。')}</p>
            <p class="co-muted">${T('扫出来的每条记忆都会写清来源和时间，你随时能纠正、能删除。也可以先把以前用的 AI 记得的事搬过来，先审后存。')}</p>
            <div class="co-actions">
              <button type="button" class="co-primary" data-action="pick-folder" ${scanning ? 'disabled' : ''}>${T('选一个文件夹开始')}</button>
              <button type="button" data-action="import-file">${T('搬以前的记忆过来')}</button>
            </div>
          </section>` : ''}
        ${scanBanner}
        <section class="co-card co-scan-card">
          <h3>${T('扫描建本体')}</h3>
          <p class="co-muted">${esc(indexLine)}</p>
          ${coverageRows}
          ${checkpointRows}
          ${v.scan.roots.length ? v.scan.roots.map((root) => `
            <div class="co-row"><div class="co-row-main co-path">${esc(displayPath(root))}</div>
              <div class="co-actions"><button type="button" data-action="scan-root" data-path="${esc(root)}" ${scanning ? 'disabled' : ''}>${T('检查变更')}</button></div>
            </div>`).join('') : emptyLine(T('还没选过文件夹。选一个，扫描进度会显示在这里。'))}
        </section>
        <div class="co-grid">
          <section class="co-card"><h3>${T('我是谁')}</h3>${whoHtml}</section>
          <section class="co-card"><h3>${T('在做什么')}</h3>${doingHtml}</section>
          <section class="co-card"><h3>${T('重要的人')}</h3>${peopleHtml}</section>
          <section class="co-card"><h3>${T('最近学到什么')}</h3>
            <p class="co-muted">${T('按最近更新排；每条的时间只写确认时间，没记清就明说。')}</p>${recentHtml}</section>
          <section class="co-card"><h3>${T('待确认记忆')}</h3>${pendingHtml}</section>
          <section class="co-card"><h3>${T('记忆新鲜度')}</h3>${freshHtml}</section>
        </div>
        <section class="co-card">
          <h3>${T('把你的本体打包带走')}</h3>
          <p class="co-muted">${esc(exportSummaryText(v.exportSummary))}</p>
          <div class="co-actions"><button type="button" data-action="export">${T('导出本体')}</button></div>
        </section>
      </div>`;
    }

    function updateScanBanner() {
      if (!scanning || typeof el.querySelector !== 'function') return;
      const text = el.querySelector('[data-scan-text]');
      if (text) text.textContent = scanning.text;
      const bar = el.querySelector('[data-scan-bar]');
      if (bar && scanning.percent !== null) bar.style.width = `${scanning.percent}%`;
    }

    async function runScan(path, allowWholeVolume) {
      scanning = { path, text: T('正在查看文件夹内容…'), percent: null };
      scanNote = '';
      render();
      // 没有进度事件时，用真实索引状态兜底显示已读份数，不编百分比。
      // 定时器用局部变量：整盘重试递归时不能让外层 finally 清掉内层的。
      let timer = null;
      if (typeof setInterval === 'function') {
        timer = setInterval(async () => {
          const r = await safe('cmd_index_status');
          if (!destroyed && scanning && r.ok && r.value) {
            scanning.text = tpl('正在扫描…已读 {n} 份正文（还在涨）', { n: Number(r.value.documents) || 0 });
            updateScanBanner();
          }
        }, 3000);
        pollTimer = timer;
      }
      let retryWholeVolume = false;
      try {
        const report = await invoke('cmd_index_directory',
          { path, allowWholeVolume: !!allowWholeVolume, automatic: false });
        scanNote = typeof report === 'string' && report ? report : T('扫描完了，本体已更新。');
        toast(scanNote);
      } catch (error) {
        if (!allowWholeVolume && isWholeVolumeError(error)) {
          const ok = await confirmFn(tpl(
            '你选的是整个磁盘：\n\n{path}\n\n整盘扫描会读这个范围内的个人文件（系统目录、隐藏项、缓存和符号链接仍会跳过）。确认整盘扫描？',
            { path: displayPath(path) }));
          if (ok) retryWholeVolume = true;
          else scanNote = T('已取消整盘扫描，没有读任何文件。换一个具体文件夹会更快。');
        } else {
          scanNote = tpl('扫描没完成：{error}', { error: errText(error) });
          toast(scanNote);
        }
      } finally {
        if (timer) clearInterval(timer);
        if (pollTimer === timer) pollTimer = null;
        scanning = null;
      }
      if (retryWholeVolume) return runScan(path, true);
      await load();
    }

    async function act(fn) {
      if (busy) return;
      busy = true;
      try { await fn(); } finally { busy = false; }
    }

    async function onClick(event) {
      const target = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-action]') : null;
      if (!target || target.disabled) return;
      const action = target.dataset.action;
      const id = target.dataset.id;
      const findMemory = () => view && [...view.memoryById.values(),
        ...view.freshness.reviewBatch, ...view.freshness.attention]
        .find((m) => m.id === id);

      if (action === 'refresh') return act(load);
      if (action === 'edit') { editingId = id; render(); return; }
      if (action === 'edit-cancel') { editingId = null; render(); return; }
      if (action === 'import-paste-toggle') { pasteOpen = !pasteOpen; render(); return; }

      if (action === 'evidence') {
        if (expandedId === id) { expandedId = null; render(); return; }
        expandedId = id;
        render();
        if (!evidenceById.has(id)) {
          const r = await safe('cmd_get_ontology_evidence', { nodeId: id });
          evidenceById.set(id, r.ok && Array.isArray(r.value) ? r.value : []);
          if (!r.ok) toast(tpl('来源证据没读出来：{error}', { error: errText(r.error) }));
          render();
        }
        return;
      }

      return act(async () => {
        try {
          if (action === 'edit-save') {
            const row = typeof target.closest === 'function' ? target.closest('[data-memory-row]') : null;
            const input = row && typeof row.querySelector === 'function'
              ? row.querySelector('[data-edit-input]') : null;
            const label = validateLabel(input ? input.value : '');
            if (!label) { toast(T('记忆不能为空。')); return; }
            await invoke('cmd_update_ontology_memory', { nodeId: id, label });
            editingId = null;
            toast(T('改好了。'));
          } else if (action === 'delete') {
            const m = findMemory();
            const ok = await confirmFn(
              tpl('删掉这条记忆「{label}」？删后助手马上就不用它了，连着的关系也会一起删。', { label: m ? m.label : '' }));
            if (!ok) return;
            await invoke('cmd_delete_ontology_memory', { nodeId: id });
            if (expandedId === id) expandedId = null;
            evidenceById.delete(id);
            toast(T('删掉了。'));
          } else if (action === 'fresh-one') {
            await invoke('cmd_confirm_memory_fresh', { nodeIds: [id] });
            toast(T('好，这条记下了，还对。'));
          } else if (action === 'fresh-batch') {
            const ids = view.freshness.reviewBatch.map((m) => m.id);
            if (!ids.length) return;
            await invoke('cmd_confirm_memory_fresh', { nodeIds: ids });
            toast(T('好，这些都还对。'));
          } else if (action === 'review-confirm') {
            await invoke('cmd_review_ontology_node',
              { nodeId: id, status: 'confirmed', confidence: 1 });
            toast(T('已确认这条资料。'));
          } else if (action === 'pending-accept' || action === 'pending-reject') {
            const boxes = typeof el.querySelectorAll === 'function'
              ? [...el.querySelectorAll('.co-pending-check')] : [];
            const ids = boxes.filter((b) => b.checked).map((b) => b.value);
            if (!ids.length) { toast(T('先勾选几条再点。')); return; }
            const accept = action === 'pending-accept';
            const r = await invoke('cmd_resolve_pending_memory', { ids, accept });
            toast(accept
              ? tpl('存好了 {n} 条。', { n: (Number(r && r.accepted) || 0) + (Number(r && r.merged) || 0) })
              : T('好，选中的不要了。'));
          } else if (action === 'import-file') {
            const path = await invoke('cmd_pick_memory_import_source');
            if (!path) { toast(T('已取消，没有搬任何记忆。')); return; }
            const r = await invoke('cmd_import_external_memory_preview', { path, text: null });
            toast(r && r.truncated
              ? tpl('搬来 {n} 条，先放在待确认区，你点头的才算数。只搬了前 500 条，剩下的没搬。', { n: Number(r && r.total) || 0 })
              : tpl('搬来 {n} 条，先放在待确认区，你点头的才算数。', { n: Number(r && r.total) || 0 }));
          } else if (action === 'import-paste-go') {
            const input = typeof el.querySelector === 'function'
              ? el.querySelector('[data-paste-input]') : null;
            const text = input ? input.value : '';
            if (!String(text).trim()) { toast(T('先粘贴几条记忆，一行一条。')); return; }
            const r = await invoke('cmd_import_external_memory_preview', { path: null, text });
            pasteOpen = false;
            toast(tpl('搬来 {n} 条，先放在待确认区，你点头的才算数。', { n: Number(r && r.total) || 0 }));
          } else if (action === 'export') {
            const path = await invoke('cmd_pick_ontology_export_destination');
            if (!path) { toast(T('已取消导出。')); return; }
            const r = await invoke('cmd_export_ontology', { path });
            toast(typeof r === 'string' && r ? r : T('导出好了。'));
          } else if (action === 'pick-folder') {
            const path = await invoke('cmd_pick_index_directory');
            if (!path) { toast(T('已取消，没有授权任何文件夹。')); return; }
            await runScan(path, false);
            return; // runScan 已刷新
          } else if (action === 'scan-root') {
            const path = target.dataset.path;
            if (!path) return;
            const isCheckpoint = view && view.scan.progressRoots.includes(path);
            if (isCheckpoint && !await confirmFn(tpl(
              '继续扫描这个文件夹：\n\n{path}\n\n会从上次停下的地方接着扫。确认继续？',
              { path: displayPath(path) }))) return;
            await runScan(path, false);
            return;
          } else if (action === 'pause-scan') {
            await invoke('cmd_pause_index');
            toast(T('正在保存进度，稍后可以接着扫。'));
            return;
          } else {
            return;
          }
        } catch (error) {
          toast(errText(error));
        }
        await load();
      });
    }

    el.addEventListener('click', onClick);

    // 扫描进度事件（后端 emit "index-scan-progress"）。
    const listen = typeof options.listen === 'function' ? options.listen
      : (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.event
        ? window.__TAURI__.event.listen : null);
    if (listen) {
      Promise.resolve(listen('index-scan-progress', (e) => {
        if (destroyed || !scanning) return;
        const payload = (e && e.payload) || e || {};
        scanning.text = scanProgressText(payload);
        scanning.percent = scanPercent(payload);
        updateScanBanner();
      })).then((fn) => { unlisten = typeof fn === 'function' ? fn : null; })
        .catch(() => {});
    }

    render();
    const ready = load();
    return {
      ready,
      refresh: () => load(),
      destroy() {
        destroyed = true;
        if (pollTimer) clearInterval(pollTimer);
        if (unlisten) unlisten();
        if (typeof el.removeEventListener === 'function') {
          el.removeEventListener('click', onClick);
        }
        el.innerHTML = '';
      },
    };
  }

  return {
    mount,
    // 纯逻辑导出，供 node 测试与父级复用；界面只依赖 mount。
    _pure: {
      esc, kindLabel, scanStatusLabel, isDocKind, nodeSourceKey, sourceText, confirmedAt, timeText,
      tierText, reviewText, normalizeMemory, memoryMeta, factProps,
      freshnessCounts, rankPeople, activeTasks, taskStatusText, scanPercent,
      scanProgressText, isWholeVolumeError, displayPath, exportSummaryText,
      validateLabel, buildOneScreen,
    },
  };
});
