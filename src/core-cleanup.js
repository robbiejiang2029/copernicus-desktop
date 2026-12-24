// 哥白尼磁盘清理一屏模块（可直接挂载，集成方只管给容器和通道）。
//
// 挂载：
//   <link rel="stylesheet" href="core-cleanup.css">
//   <script src="core-cleanup.js"></script>
//   const ctl = window.CopernicusCleanup.mount(el, {
//     invoke,                 // 必填：Tauri invoke(cmd, args) => Promise
//     toast,                  // 可选：toast(msg)
//     confirm,                // 可选：confirm(msg) => Promise<boolean>；不给则用页内确认条
//     onScanned,              // 可选：扫描完成后同步本体的回调 (summary) => Promise
//     onChanged,              // 可选：清理/恢复后通知外层刷新 (result) => void
//     autoScan: false,        // 可选：挂载即扫描（默认只读上次清单）
//   });
//   ctl.refresh(); ctl.scan(); ctl.destroy();
//
// 后端命令（src-tauri/src/disk_cleaner.rs + daemon.rs，参数以 Tauri camelCase 为准）：
//   cmd_get_storage_status()                  -> {volume_total_bytes, volume_free_bytes,
//                                                 database_bytes, model_bytes, vector_bytes, ...}
//                                                 读不到卷时 total/free 为 0（不编数）
//   cmd_cleaner_status()                      -> {quarantine_bytes, expired_bytes, expired_count,
//                                                 retention_days, alert_level, alert_note, honest_note}
//   cmd_cleaner_scan()                        -> {batch_id, candidates, total_bytes, safe_bytes,
//                                                 skipped_links, roots}（同步扫描，无进度/取消命令）
//   cmd_list_cleaner_candidates()             -> {items:[{path,category,rule_hit,bytes,mtime,origin,
//                                                 risk:'safe'|'needs_confirm',reason,reason_grounded,
//                                                 measured:{bytes,mtime,rule_hit},checked,status}],
//                                                 total_bytes, prechecked_bytes, honest_note}
//   cmd_cleaner_quarantine({paths:[原路径]})   -> {batch_id, quarantined_count, quarantined_bytes,
//                                                 items:[{original_path,quarantine_path,bytes,category,
//                                                 risk,reason,quarantined_at}], errors:[{path,error}],
//                                                 status:'done'|'partial', honest_note}
//   cmd_cleaner_purge({paths:[隔离路径]})      -> {purged_bytes, errors:[{path,error}], honest_note}
//                                                 只许 temp/cache/log/duplicate 白名单
//   cmd_cleaner_restore({paths:[隔离路径]})    -> {restored, rebuilt_dirs, errors:[{path,error}]}
//   cmd_cleaner_reclaim_expired()             -> {reclaimed_count, freed_bytes, errors, honest_note}
//   cmd_list_cleaner_outcome_items({class:'quarantined', batchKey:null, limit, offset})
//                                             -> {items:[{item_path,dest_path,bytes,at,status_key,...}],
//                                                 total, offset, limit}（只含隔离区里还真实存在的）
//   cmd_list_cleaner_history({limit})         -> [{batch_id,action,item_path,dest_path,bytes,at,...}]
//                                                 （outcome_items 不可用时的兜底）
//
// 诚实口径（写死，不许界面层改口）：
//   - 隔离只是同盘挪位置，不释放空间；30 天后真删、或安全类立即真删，才真正释放。
//   - 磁盘总量读不到就明说读不到，只展示实测的候选/隔离区数字，不估算。
//   - 后端扫描没有进度与取消：进度条是不确定态+已用时，不编百分比；
//     「取消」只是停止等待并忽略这次结果，后端可能仍会扫完落库，不删任何文件。
//   - 后端 scan 本身不写本体；本体同步靠集成方传 onScanned，没传就只说
//     「本体会随下一次整理更新」，不冒充已同步。
(function () {
'use strict';

var T = function (s) { return typeof uiText === 'function' ? uiText(s) : s; };
function tpl(s, vars) {
  var out = T(s);
  Object.keys(vars || {}).forEach(function (k) { out = out.split('{' + k + '}').join(String(vars[k])); });
  return out;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ── 纯逻辑（node 可测，不碰 DOM） ─────────────────────────────────────────────

var CATEGORY_NAMES = {
  temp: '临时文件', cache: '包管理缓存', build: '构建产物', log: '旧日志',
  duplicate: '重复下载', stale: '过期中间产物', empty: '空目录', large: '大文件',
  other: '其他',
};
// 后端立即真删白名单（disk_cleaner.rs purge() 的 PURGEABLE）。
var PURGEABLE_CATEGORIES = ['temp', 'cache', 'log', 'duplicate'];

var GROUP_META = {
  direct:  { key: 'direct',  title: '可直接清理', hint: '临时文件、缓存这类，删了能自己长回来，已默认勾选' },
  confirm: { key: 'confirm', title: '需你确认',   hint: '可能是交付物或还在用的东西，逐项看过再勾' },
  keep:    { key: 'keep',    title: '建议保留',   hint: '大文件这类，可能是你的资料，默认不勾；真要清逐项勾' },
};
var GROUP_ORDER = ['direct', 'confirm', 'keep'];

function num(v) { var n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }

function formatBytes(bytes) {
  var b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  var i = 0;
  while (b >= 1024 && i < units.length - 1) { b /= 1024; i++; }
  if (i === 0) return Math.round(b) + ' B';
  var s = b.toFixed(b >= 100 ? 0 : 1);
  if (s.slice(-2) === '.0') s = s.slice(0, -2);
  return s + ' ' + units[i];
}

function categoryName(category) {
  return T(CATEGORY_NAMES[category] || category || CATEGORY_NAMES.other);
}

// 候选归一：丢无路径/已处理项，同路径去重（留字节大的一条），未知 risk 按需确认。
function normalizeCandidates(raw) {
  var list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
  var byPath = new Map();
  list.forEach(function (it) {
    if (!it || !it.path) return;
    if (it.status && it.status !== 'found') return;
    var item = {
      path: String(it.path),
      category: CATEGORY_NAMES[it.category] ? it.category : 'other',
      rule_hit: String(it.rule_hit || ''),
      bytes: num(it.bytes != null ? it.bytes : it.size),
      mtime: String(it.mtime || (it.measured && it.measured.mtime) || ''),
      origin: String(it.origin || ''),
      risk: it.risk === 'safe' ? 'safe' : 'needs_confirm',
      reason: String(it.reason || ''),
      reason_grounded: it.reason_grounded !== false,
      checked: !!it.checked,
    };
    var prev = byPath.get(item.path);
    if (!prev || item.bytes > prev.bytes) byPath.set(item.path, item);
  });
  return Array.from(byPath.values()).sort(function (a, b) { return b.bytes - a.bytes; });
}

// 三类分组口径：
//   keep    大文件（后端只列出、可能是用户资料）
//   direct  后端判 safe 且默认勾选且理由经实测校验、类别已知
//   confirm 其余全部（需确认类、重复副本、理由未校验、未知类别）——拿不准就让人看
function classifyGroup(item) {
  if (!item) return 'confirm';
  if (item.category === 'large') return 'keep';
  if (item.risk === 'safe' && item.checked && item.reason_grounded !== false &&
      item.category !== 'other') return 'direct';
  return 'confirm';
}

function groupCandidates(items) {
  var groups = {};
  GROUP_ORDER.forEach(function (k) { groups[k] = { key: k, items: [], count: 0, bytes: 0 }; });
  (items || []).forEach(function (item) {
    var g = groups[classifyGroup(item)];
    g.items.push(item); g.count++; g.bytes += num(item.bytes);
  });
  GROUP_ORDER.forEach(function (k) {
    groups[k].items.sort(function (a, b) { return b.bytes - a.bytes; });
  });
  return groups;
}

// 谁占的：按类别聚合候选（扫描范围内的实测，不是全盘占用）。
function aggregateByCategory(items) {
  var total = (items || []).reduce(function (s, i) { return s + num(i.bytes); }, 0);
  var map = new Map();
  (items || []).forEach(function (item) {
    var e = map.get(item.category) || { category: item.category, count: 0, bytes: 0, directBytes: 0 };
    e.count++; e.bytes += num(item.bytes);
    if (classifyGroup(item) === 'direct') e.directBytes += num(item.bytes);
    map.set(item.category, e);
  });
  return Array.from(map.values())
    .map(function (e) { e.share = total > 0 ? e.bytes / total : 0; return e; })
    .sort(function (a, b) { return b.bytes - a.bytes; });
}

function defaultSelection(items) {
  var sel = new Set();
  (items || []).forEach(function (i) { if (classifyGroup(i) === 'direct') sel.add(i.path); });
  return sel;
}
function selectDirect(items, selected) {
  var sel = new Set(selected || []);
  (items || []).forEach(function (i) { if (classifyGroup(i) === 'direct') sel.add(i.path); });
  return sel;
}
function selectionSummary(items, selected) {
  var sel = selected instanceof Set ? selected : new Set(selected || []);
  var out = { count: 0, bytes: 0, paths: [], byGroup: { direct: 0, confirm: 0, keep: 0 } };
  (items || []).forEach(function (i) {
    if (!sel.has(i.path)) return;
    out.count++; out.bytes += num(i.bytes); out.paths.push(i.path);
    out.byGroup[classifyGroup(i)]++;
  });
  return out;
}

// 磁盘概览：total/free 必须实测且自洽，否则 known=false，界面只报实测的候选/隔离。
// junk/quarantine 都是「已用」的子集，钳制后分段：其他已用 / 扫到垃圾 / 隔离区 / 可用。
function diskOverview(storage, candidateBytes, quarantineBytes) {
  var total = num(storage && storage.volume_total_bytes);
  var freeRaw = storage ? Number(storage.volume_free_bytes) : NaN;
  if (!(total > 0) || !Number.isFinite(freeRaw) || freeRaw < 0 || freeRaw > total) {
    return { known: false, total: 0, free: 0, used: 0, junk: num(candidateBytes),
             quarantine: num(quarantineBytes), otherUsed: 0, segments: [] };
  }
  var free = freeRaw;
  var used = total - free;
  var junk = Math.min(num(candidateBytes), used);
  var quarantine = Math.min(num(quarantineBytes), Math.max(0, used - junk));
  var otherUsed = Math.max(0, used - junk - quarantine);
  var seg = function (key, bytes) { return { key: key, bytes: bytes, pct: total > 0 ? bytes / total * 100 : 0 }; };
  return {
    known: true, total: total, free: free, used: used,
    junk: junk, quarantine: quarantine, otherUsed: otherUsed,
    usedPct: used / total * 100,
    segments: [seg('other', otherUsed), seg('junk', junk), seg('quarantine', quarantine), seg('free', free)],
  };
}

// 清理后复扫对比：释放量只认后端真删字节（purged/reclaimed）；
// 磁盘可用变化是实测差值，可能含其他程序的读写，单独标注不冒充本工具释放。
function compareAfter(before, after, result) {
  before = before || {}; after = after || {}; result = result || {};
  var freeDelta = (before.freeBytes != null && after.freeBytes != null)
    ? after.freeBytes - before.freeBytes : null;
  return {
    candidateBefore: num(before.candidateBytes),
    candidateAfter: num(after.candidateBytes),
    candidateDelta: num(before.candidateBytes) - num(after.candidateBytes),
    quarantinedBytes: num(result.quarantinedBytes),
    freedBytes: num(result.freedBytes),           // 后端真删实测；仅隔离时为 0
    freeDelta: freeDelta,                          // 磁盘可用实测变化（可能含其他程序）
    quarantineBefore: num(before.quarantineBytes),
    quarantineAfter: num(after.quarantineBytes),
  };
}

// 隔离结果里可立即真删的（白名单类别），返回隔离路径清单。
function purgeableFromQuarantine(quarantinedItems) {
  var items = (quarantinedItems || []).filter(function (i) {
    return i && i.quarantine_path && PURGEABLE_CATEGORIES.indexOf(i.category) >= 0;
  });
  return {
    items: items,
    paths: items.map(function (i) { return i.quarantine_path; }),
    bytes: items.reduce(function (s, i) { return s + num(i.bytes); }, 0),
  };
}

// 可恢复清单归一：优先 outcome_items（隔离区真实存在），兜底 history 的 quarantine 行。
function normalizeRestorable(rows) {
  return (rows || []).filter(function (r) { return r && (r.dest_path || r.quarantine_path); })
    .map(function (r) {
      return {
        dest_path: String(r.dest_path || r.quarantine_path),
        item_path: String(r.item_path || r.original_path || ''),
        bytes: num(r.bytes),
        at: String(r.at || r.quarantined_at || ''),
      };
    });
}
function restorableFromHistory(rows) {
  return normalizeRestorable((rows || []).filter(function (r) { return r && r.action === 'quarantine'; }));
}

// 理由展示：校验不过的理由不展示，只报实测（大小/最后修改/命中规则）。
function reasonText(item) {
  if (!item) return '';
  if (item.reason_grounded === false) {
    var date = String(item.mtime || '').slice(0, 10);
    return tpl('实测 {size}', { size: formatBytes(item.bytes) }) +
      (date ? ' · ' + tpl('最后修改 {date}', { date: date }) : '') +
      (item.rule_hit ? ' · ' + tpl('命中规则 {rule}', { rule: item.rule_hit }) : '');
  }
  return item.reason || tpl('实测 {size}', { size: formatBytes(item.bytes) });
}

// 错误人话：把后端报错翻成用户能照着做的下一步；不认识的保留原文便于排查。
function humanErrorText(error) {
  var msg = String((error && error.message) || error || '').replace(/^Error:\s*/i, '').trim();
  var rules = [
    [/不是当前扫描候选|已处理/, '这项已经处理过了，或清单过期了。重新扫描一次再选。'],
    [/路径不存在|不可达|隔离条目不存在/, '文件已经不在原来的位置了。重新扫描确认一下。'],
    [/原路径已被占用/, '原来的位置已经有同名文件了。先把那个文件挪开，再恢复。'],
    [/被占用|源文件删除失败/, '文件正被其他程序占用。关掉相关程序，再试一次。'],
    [/白名单/, '这类文件不能立即真删，要等 30 天后走确认制真删。'],
    [/不在隔离区|越界|隔离区自身/, '这条记录不在隔离区里，已拒绝操作，你的文件没被动。'],
    [/无法确定/, '没找到你的用户目录或隔离区位置。这次没动任何文件。'],
    [/command .* not found|unknown command|not allowed/i, '这版还没接通这个功能。你的文件没被动。'],
    [/timeout|timed out|超时/i, '等太久了。这次没确认结果，重新扫描看清单还在不在。'],
    [/manifest/, '隔离记录读不出来了，暂时恢复不了。文件还在隔离区里，没丢。'],
    [/创建隔离目录失败|写 manifest 失败/, '隔离区写不进去（磁盘满或没权限）。先腾一点空间再试。'],
  ];
  for (var i = 0; i < rules.length; i++) if (rules[i][0].test(msg)) return T(rules[i][1]);
  if (!msg) return T('没成功，也没拿到原因。重新扫描再试一次。');
  return tpl('没完成（{msg}）。已完成的部分会在清单和隔离区里如实显示。', { msg: msg });
}

var api = {
  mount: mount,
  CATEGORY_NAMES: CATEGORY_NAMES,
  PURGEABLE_CATEGORIES: PURGEABLE_CATEGORIES,
  GROUP_META: GROUP_META,
  GROUP_ORDER: GROUP_ORDER,
  formatBytes: formatBytes,
  categoryName: categoryName,
  normalizeCandidates: normalizeCandidates,
  classifyGroup: classifyGroup,
  groupCandidates: groupCandidates,
  aggregateByCategory: aggregateByCategory,
  defaultSelection: defaultSelection,
  selectDirect: selectDirect,
  selectionSummary: selectionSummary,
  diskOverview: diskOverview,
  compareAfter: compareAfter,
  purgeableFromQuarantine: purgeableFromQuarantine,
  normalizeRestorable: normalizeRestorable,
  restorableFromHistory: restorableFromHistory,
  reasonText: reasonText,
  humanErrorText: humanErrorText,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.CopernicusCleanup = api;

// ── 挂载与渲染 ────────────────────────────────────────────────────────────────

function mount(root, opts) {
  opts = opts || {};
  var invoke = opts.invoke ||
    (typeof window !== 'undefined' && typeof window.invoke === 'function' ? window.invoke : null);
  if (!root || typeof root.addEventListener !== 'function') {
    throw new Error('CopernicusCleanup.mount 需要一个 DOM 容器');
  }
  if (typeof invoke !== 'function') throw new Error('CopernicusCleanup.mount 需要 opts.invoke');

  var toast = typeof opts.toast === 'function' ? opts.toast
    : (typeof showToast === 'function' ? showToast : function () {});
  var confirmFn = typeof opts.confirm === 'function' ? opts.confirm
    : (typeof confirmInPage === 'function' ? confirmInPage : null);

  var state = {
    phase: 'loading',            // loading | idle | scanning | working
    stage: '',
    error: '',
    notice: '',
    storage: null,               // cmd_get_storage_status 原始结果
    diskKnown: false,
    cleaner: null,               // cmd_cleaner_status 原始结果
    items: [],
    selected: new Set(),
    query: '',
    hasScanned: false,           // 本页是否扫过（否则清单是上次留下的）
    scanSummary: null,
    quarantine: [],
    quarantineTotal: 0,
    quarantineSource: 'outcome',
    result: null,                // 最近一次清理/真删/回收的结果（含复扫对比）
    pendingConfirm: null,        // {action, message} 页内确认条
    elapsed: 0,
    showLimit: { direct: 100, confirm: 100, keep: 100 },
    quarantineLimit: 50,
  };
  var generation = 0;            // 取消扫描/销毁后，迟到的结果一律忽略
  var timer = null;
  var destroyed = false;

  root.innerHTML =
    '<div class="cc">' +
      '<div data-cc="head"></div>' +
      '<div data-cc="status" aria-live="polite"></div>' +
      '<div data-cc="overview"></div>' +
      '<div data-cc="who"></div>' +
      '<div class="cc-toolbar">' +
        '<input class="cc-search" type="search" data-cc-search placeholder="' +
          esc(T('搜索文件路径，快速定位…')) + '" aria-label="' + esc(T('搜索文件路径')) + '">' +
        '<div class="cc-tools" data-cc="tools"></div>' +
      '</div>' +
      '<div data-cc="groups"></div>' +
      '<div data-cc="result" aria-live="polite"></div>' +
      '<div data-cc="quarantine"></div>' +
    '</div>';
  var box = {};
  ['head', 'status', 'overview', 'who', 'tools', 'groups', 'result', 'quarantine'].forEach(function (k) {
    box[k] = root.querySelector('[data-cc="' + k + '"]');
  });

  function candidateBytes() { return state.items.reduce(function (s, i) { return s + i.bytes; }, 0); }
  function snapshot() {
    var ov = diskOverview(state.storage, candidateBytes(),
      state.cleaner ? state.cleaner.quarantine_bytes : 0);
    return {
      candidateBytes: candidateBytes(),
      candidateCount: state.items.length,
      freeBytes: ov.known ? ov.free : null,
      quarantineBytes: state.cleaner ? num(state.cleaner.quarantine_bytes) : 0,
    };
  }

  // ── 数据读取 ──
  async function readStorage() {
    try {
      var st = await invoke('cmd_get_storage_status');
      state.storage = st || null;
      state.diskKnown = diskOverview(st, 0, 0).known;
      if (!state.diskKnown) state.storage = st; // 保留哥白尼自身占用等实测字段
    } catch (_) {
      state.storage = null; state.diskKnown = false; // 退回 cmd_cleaner_status 口径
    }
  }
  async function readCleanerStatus() {
    try { state.cleaner = await invoke('cmd_cleaner_status'); }
    catch (_) { state.cleaner = null; }
  }
  async function readCandidates(keepSelection) {
    var data = await invoke('cmd_list_cleaner_candidates');
    state.items = normalizeCandidates(data);
    if (!keepSelection) state.selected = defaultSelection(state.items);
    else {
      var alive = new Set(state.items.map(function (i) { return i.path; }));
      state.selected = new Set(Array.from(state.selected).filter(function (p) { return alive.has(p); }));
    }
  }
  async function readQuarantine() {
    try {
      var out = await invoke('cmd_list_cleaner_outcome_items',
        { class: 'quarantined', batchKey: null, limit: 200, offset: 0 });
      state.quarantine = normalizeRestorable(out && out.items);
      state.quarantineTotal = num(out && out.total) || state.quarantine.length;
      state.quarantineSource = 'outcome';
    } catch (_) {
      try {
        var rows = await invoke('cmd_list_cleaner_history', { limit: 2000 });
        state.quarantine = restorableFromHistory(rows);
        state.quarantineTotal = state.quarantine.length;
        state.quarantineSource = 'history';
      } catch (_) { state.quarantine = []; state.quarantineTotal = 0; }
    }
  }
  async function refresh() {
    var gen = generation;
    await Promise.all([readStorage(), readCleanerStatus(), readQuarantine()]);
    try { await readCandidates(state.hasScanned); }
    catch (e) { if (gen === generation) state.error = humanErrorText(e); }
    if (gen !== generation || destroyed) return;
    if (state.phase === 'loading') state.phase = 'idle';
    render();
  }

  // ── 扫描（无后端进度/取消：不确定进度 + 已用时；取消=停止等待） ──
  async function scan() {
    if (state.phase === 'scanning' || state.phase === 'working') return;
    var gen = ++generation;
    state.phase = 'scanning'; state.error = ''; state.notice = '';
    state.result = null; state.pendingConfirm = null; state.elapsed = 0;
    state.stage = T('正在扫描 Agent 工作区和你授权过的目录…');
    render();
    timer = setInterval(function () {
      state.elapsed++;
      if (!destroyed && gen === generation) renderStatus();
    }, 1000);
    if (timer && typeof timer.unref === 'function') timer.unref();
    try {
      var summary = await invoke('cmd_cleaner_scan');
      if (gen !== generation || destroyed) return; // 已取消等待：忽略这次结果
      state.stage = T('扫完了，正在整理清单…'); renderStatus();
      await readCandidates(false);
      await Promise.all([readStorage(), readCleanerStatus(), readQuarantine()]);
      if (gen !== generation || destroyed) return;
      state.scanSummary = summary || null;
      state.hasScanned = true;
      state.phase = 'idle';
      var n = summary && summary.candidates != null ? summary.candidates : state.items.length;
      state.notice = n
        ? tpl('扫描完成：发现 {n} 个候选，共 {size}。', { n: n, size: formatBytes(candidateBytes()) }) +
          (summary && summary.skipped_links
            ? ' ' + tpl('跳过 {n} 个链接（不跟随、不清理）。', { n: summary.skipped_links }) : '')
        : T('扫描完成：没发现可清理的垃圾，这片很干净。');
      // 本体同步：后端 scan 不写本体，集成方给了 onScanned 才算真同步。
      if (typeof opts.onScanned === 'function') {
        try { await opts.onScanned(summary); state.notice += ' ' + T('认出的目录已同步进本体。'); }
        catch (_) { state.notice += ' ' + T('本体同步没成功，下一次整理时会补上。'); }
      } else {
        state.notice += ' ' + T('扫描结果已记下，本体会随下一次整理更新。');
      }
    } catch (e) {
      if (gen !== generation || destroyed) return;
      state.phase = 'idle';
      state.error = tpl('扫描失败：{msg}', { msg: humanErrorText(e) });
    } finally {
      if (timer) { clearInterval(timer); timer = null; }
      if (!destroyed && gen === generation) render();
    }
  }
  function cancelScan() {
    if (state.phase !== 'scanning') return;
    generation++; // 迟到结果忽略
    if (timer) { clearInterval(timer); timer = null; }
    state.phase = 'idle';
    state.notice = T('已停止等待这次扫描。后台可能还在扫，扫完的结果下次刷新能看到；扫描不会删任何文件。');
    render();
  }

  async function loadMoreQuarantine() {
    if (state.quarantineSource === 'outcome' &&
        state.quarantine.length < state.quarantineTotal) {
      try {
        var out = await invoke('cmd_list_cleaner_outcome_items',
          { class: 'quarantined', batchKey: null, limit: 200, offset: state.quarantine.length });
        var seen = new Set(state.quarantine.map(function (r) { return r.dest_path; }));
        normalizeRestorable(out && out.items).forEach(function (r) {
          if (!seen.has(r.dest_path)) state.quarantine.push(r);
        });
        state.quarantineTotal = num(out && out.total) || state.quarantineTotal;
      } catch (e) { state.error = humanErrorText(e); }
    }
    state.quarantineLimit += 100;
    render();
  }

  // ── 清理动作 ──
  async function askConfirm(action, message, payload) {
    if (confirmFn) return !!(await confirmFn(message));
    // 确认条必须记住用户看到的那批（paths 快照）：确认期间改勾选/结果变化，
    // 也不能把没确认过的项一起清掉或真删。
    state.pendingConfirm = { action: action, message: message, payload: payload || null };
    render();
    return false; // 等用户点页内确认条，再由 confirmPending 继续
  }
  async function doQuarantine() {
    var sel = selectionSummary(state.items, state.selected);
    if (!sel.count || state.phase === 'working' || state.phase === 'scanning') return;
    var warn = sel.byGroup.keep
      ? ' ' + tpl('里面有 {n} 项是「建议保留」的，确认它们真的不要了。', { n: sel.byGroup.keep }) : '';
    var msg = tpl('清理所选 {n} 项（{size}）？先移入隔离区——隔离区在同一块磁盘上，这一步不释放空间，30 天后真删才真正释放；删错了能从隔离区恢复。',
      { n: sel.count, size: formatBytes(sel.bytes) }) + warn;
    if (!(await askConfirm('quarantine', msg, sel))) return;
    await runQuarantine(sel);
  }
  async function runQuarantine(sel) {
    if (!sel || !sel.paths || !sel.paths.length ||
        state.phase === 'working' || state.phase === 'scanning') return;
    var before = snapshot();
    state.phase = 'working'; state.stage = T('正在移入隔离区…');
    state.error = ''; state.pendingConfirm = null; render();
    try {
      var out = await invoke('cmd_cleaner_quarantine', { paths: sel.paths });
      var purgeable = purgeableFromQuarantine(out && out.items);
      state.result = {
        kind: 'quarantine',
        count: num(out && out.quarantined_count),
        bytes: num(out && out.quarantined_bytes),
        errors: (out && out.errors) || [],
        purgeable: purgeable,
        compare: null,
      };
      toast(tpl('已隔离 {n} 项（{size}），还没释放空间。',
        { n: state.result.count, size: formatBytes(state.result.bytes) }));
      await rescanCompare(before, { quarantinedBytes: state.result.bytes, freedBytes: 0 });
      if (typeof opts.onChanged === 'function') opts.onChanged(state.result);
    } catch (e) {
      state.error = tpl('清理失败：{msg}', { msg: humanErrorText(e) });
    } finally {
      state.phase = 'idle'; if (!destroyed) render();
    }
  }
  async function doPurge() {
    var p = state.result && state.result.purgeable;
    if (!p || !p.paths.length || state.phase === 'working' || state.phase === 'scanning') return;
    var msg = tpl('立即真删隔离区里安全类的 {n} 项（{size}）？这是不可恢复的删除，删完才真正释放空间，恢复不了。',
      { n: p.paths.length, size: formatBytes(p.bytes) });
    if (!(await askConfirm('purge', msg, p))) return;
    await runPurge(p);
  }
  async function runPurge(p) {
    if (!p || !p.paths || !p.paths.length ||
        state.phase === 'working' || state.phase === 'scanning') return;
    var before = snapshot();
    state.phase = 'working'; state.stage = T('正在真删…');
    state.error = ''; state.pendingConfirm = null; render();
    try {
      var out = await invoke('cmd_cleaner_purge', { paths: p.paths });
      var errors = (out && out.errors) || [];
      var failed = new Set(errors.map(function (e) { return e.path; }));
      var remaining = p.items.filter(function (i) { return failed.has(i.quarantine_path); });
      state.result = {
        kind: 'purge',
        count: p.paths.length - errors.length,
        bytes: num(out && out.purged_bytes),
        errors: errors,
        purgeable: purgeableFromQuarantine(remaining),
        compare: null,
      };
      toast(tpl('真删完成，实际释放 {size}。', { size: formatBytes(state.result.bytes) }));
      await rescanCompare(before, { quarantinedBytes: 0, freedBytes: state.result.bytes });
      if (typeof opts.onChanged === 'function') opts.onChanged(state.result);
    } catch (e) {
      state.error = tpl('真删失败：{msg}', { msg: humanErrorText(e) });
    } finally {
      state.phase = 'idle'; if (!destroyed) render();
    }
  }
  async function doReclaim() {
    if (state.phase === 'working' || state.phase === 'scanning') return;
    var msg = T('回收隔离区里超过 30 天的文件？真删后不可恢复，完成后才真正释放磁盘空间。');
    if (!(await askConfirm('reclaim', msg))) return;
    await runReclaim();
  }
  async function runReclaim() {
    if (state.phase === 'working' || state.phase === 'scanning') return;
    var before = snapshot();
    state.phase = 'working'; state.stage = T('正在回收到期隔离文件…');
    state.error = ''; state.pendingConfirm = null; render();
    try {
      var out = await invoke('cmd_cleaner_reclaim_expired');
      state.result = {
        kind: 'reclaim',
        count: num(out && out.reclaimed_count),
        bytes: num(out && out.freed_bytes),
        errors: (out && out.errors) || [],
        purgeable: purgeableFromQuarantine([]),
        compare: null,
      };
      toast(tpl('已回收 {n} 项，实际释放 {size}。',
        { n: state.result.count, size: formatBytes(state.result.bytes) }));
      await rescanCompare(before, { quarantinedBytes: 0, freedBytes: state.result.bytes });
      if (typeof opts.onChanged === 'function') opts.onChanged(state.result);
    } catch (e) {
      state.error = tpl('回收失败：{msg}', { msg: humanErrorText(e) });
    } finally {
      state.phase = 'idle'; if (!destroyed) render();
    }
  }
  async function doRestore(destPath) {
    if (state.phase === 'working' || state.phase === 'scanning') return;
    state.phase = 'working'; state.stage = T('正在恢复…'); state.error = ''; render();
    try {
      var out = await invoke('cmd_cleaner_restore', { paths: [destPath] });
      if (out && num(out.restored) > 0) {
        toast(T('恢复成功，文件放回原处了。'));
        state.notice = T('已恢复到原处。重新扫描后，它可能再次出现在清单里。') +
          (num(out.rebuilt_dirs) ? ' ' + T('原来的文件夹不在了，已重建。') : '');
      } else {
        var err = out && out.errors && out.errors[0];
        state.error = tpl('没恢复成功：{msg}', { msg: humanErrorText(err ? err.error : '') });
      }
      await Promise.all([readStorage(), readCleanerStatus(), readQuarantine()]);
      if (typeof opts.onChanged === 'function') opts.onChanged({ kind: 'restore', restored: num(out && out.restored) });
    } catch (e) {
      state.error = tpl('恢复失败：{msg}', { msg: humanErrorText(e) });
    } finally {
      state.phase = 'idle'; if (!destroyed) render();
    }
  }
  // 清理后复扫对比：重扫候选 + 重读磁盘/隔离区，和清理前快照比。
  async function rescanCompare(before, resultNums) {
    state.stage = T('清理完了，正在复扫对比…'); renderStatus();
    try {
      await invoke('cmd_cleaner_scan');
      await readCandidates(false);
      state.hasScanned = true;
    } catch (e) {
      state.error = tpl('复扫没成功（{msg}），下面只报清理本身的实测结果。', { msg: humanErrorText(e) });
    }
    await Promise.all([readStorage(), readCleanerStatus(), readQuarantine()]);
    if (state.result) state.result.compare = compareAfter(before, snapshot(), resultNums);
  }

  // ── 渲染 ──
  function busy() { return state.phase === 'scanning' || state.phase === 'working'; }

  function renderHead() {
    var scanning = state.phase === 'scanning';
    box.head.innerHTML =
      '<div class="cc-head"><div>' +
        '<h2 class="cc-title">' + esc(T('磁盘清理')) + '</h2>' +
        '<p class="cc-sub">' + esc(T('先看清空间被谁占了，再决定清什么。只扫 Agent 工作区和你授权过的目录，不全盘乱翻。')) + '</p>' +
      '</div><div class="cc-head-actions">' +
        (scanning
          ? '<button class="cc-btn" data-cc-action="cancel-scan">' + esc(T('取消扫描')) + '</button>'
          : '<button class="cc-btn cc-btn-primary" data-cc-action="scan"' +
            (state.phase === 'working' ? ' disabled' : '') + '>' +
            esc(T(state.hasScanned ? '重新扫描' : '扫描垃圾文件')) + '</button>') +
      '</div></div>';
  }

  function renderStatus() {
    var html = '';
    if (state.phase === 'loading') {
      html += '<p class="cc-note">' + esc(T('正在读取磁盘和隔离区状态…')) + '</p>';
    }
    if (state.phase === 'scanning') {
      html += '<div class="cc-progress" role="progressbar" aria-label="' + esc(T('扫描中')) + '">' +
        '<div class="cc-progress-bar"></div></div>' +
        '<p class="cc-note">' + esc(state.stage) + ' ' +
        esc(tpl('已用 {n} 秒。', { n: state.elapsed })) + ' ' +
        esc(T('认出的目录同时同步进本体，不用再单独整理一遍。')) + '</p>';
    } else if (state.phase === 'working') {
      html += '<div class="cc-progress" role="progressbar" aria-label="' + esc(T('处理中')) + '">' +
        '<div class="cc-progress-bar"></div></div>' +
        '<p class="cc-note">' + esc(state.stage) + '</p>';
    }
    if (state.pendingConfirm) {
      html += '<div class="cc-confirm" role="alertdialog" aria-label="' + esc(T('请确认')) + '">' +
        '<p>' + esc(state.pendingConfirm.message) + '</p>' +
        '<div class="cc-confirm-actions">' +
          '<button class="cc-btn cc-btn-primary" data-cc-action="confirm-yes">' + esc(T('确认')) + '</button>' +
          '<button class="cc-btn" data-cc-action="confirm-no">' + esc(T('先不')) + '</button>' +
        '</div></div>';
    }
    if (state.error) html += '<p class="cc-error" role="alert">' + esc(state.error) + '</p>';
    if (state.notice && !busy()) html += '<p class="cc-note">' + esc(state.notice) + '</p>';
    box.status.innerHTML = html;
  }

  function renderOverview() {
    var groups = groupCandidates(state.items);
    var quarBytes = state.cleaner ? num(state.cleaner.quarantine_bytes) : 0;
    var ov = diskOverview(state.storage, candidateBytes(), quarBytes);
    var html = '<section class="cc-card" aria-label="' + esc(T('磁盘概览')) + '">';
    if (ov.known) {
      var segCls = { other: 'cc-seg-other', junk: 'cc-seg-junk', quarantine: 'cc-seg-quar', free: 'cc-seg-free' };
      html += '<div class="cc-disk-bar" role="img" aria-label="' +
        esc(tpl('磁盘共 {total}，已用 {used}，可用 {free}',
          { total: formatBytes(ov.total), used: formatBytes(ov.used), free: formatBytes(ov.free) })) + '">' +
        ov.segments.filter(function (s) { return s.bytes > 0; }).map(function (s) {
          return '<div class="cc-seg ' + segCls[s.key] + '" style="width:' +
            Math.max(0.4, s.pct).toFixed(2) + '%"></div>';
        }).join('') + '</div>' +
        '<p class="cc-disk-line">' +
          esc(tpl('磁盘共 {total} · 已用 {used}（{pct}%）· 可用 {free}',
            { total: formatBytes(ov.total), used: formatBytes(ov.used),
              pct: Math.round(ov.usedPct), free: formatBytes(ov.free) })) +
          (ov.junk ? ' · ' + esc(tpl('其中扫到的垃圾 {size}', { size: formatBytes(ov.junk) })) : '') +
          (ov.quarantine ? ' · ' + esc(tpl('隔离区 {size}', { size: formatBytes(ov.quarantine) })) : '') +
        '</p>';
    } else {
      html += '<p class="cc-disk-line">' +
        esc(T('这台机器的磁盘总量没读出来，下面只显示实测数字，不猜。')) +
        (candidateBytes() ? ' ' + esc(tpl('扫到的垃圾 {size}。', { size: formatBytes(candidateBytes()) })) : '') +
        ' ' + esc(tpl('隔离区占用 {size}。', { size: formatBytes(quarBytes) })) + '</p>';
    }
    if (state.cleaner && state.cleaner.alert_level && state.cleaner.alert_level !== 'none' &&
        state.cleaner.alert_note) {
      html += '<p class="cc-note">' + esc(T(state.cleaner.alert_note)) + '</p>';
    }
    var selfBytes = state.storage
      ? num(state.storage.database_bytes) + num(state.storage.model_bytes) + num(state.storage.vector_bytes)
      : 0;
    if (selfBytes > 0) {
      html += '<p class="cc-note">' + esc(tpl('哥白尼自己占 {size}（资料库、搜索数据和本机模型），这部分不在清理清单里。',
        { size: formatBytes(selfBytes) })) + '</p>';
    }
    html += '<div class="cc-cards">' +
      GROUP_ORDER.map(function (k) {
        var g = groups[k];
        return '<div class="cc-stat"><span>' + esc(T(GROUP_META[k].title)) + '</span>' +
          '<b>' + esc(formatBytes(g.bytes)) + '</b>' +
          '<small>' + esc(tpl('{n} 项', { n: g.count })) + '</small></div>';
      }).join('') +
      '<div class="cc-stat"><span>' + esc(T('隔离区')) + '</span>' +
        '<b>' + esc(formatBytes(quarBytes)) + '</b>' +
        '<small>' + esc(tpl('{n} 项可恢复', { n: state.quarantineTotal })) + '</small></div>' +
      '</div></section>';
    box.overview.innerHTML = html;
  }

  function renderWho() {
    var agg = aggregateByCategory(state.items);
    if (!agg.length) { box.who.innerHTML = ''; return; }
    box.who.innerHTML = '<section class="cc-card" aria-label="' + esc(T('谁占的')) + '">' +
      '<h3 class="cc-h3">' + esc(T('谁占的')) + '</h3>' +
      '<p class="cc-note">' + esc(T('这是扫描范围内扫到的垃圾按类别分的，不是整块磁盘的占用。')) + '</p>' +
      agg.map(function (e) {
        return '<div class="cc-who-row"><span class="cc-who-name">' + esc(categoryName(e.category)) + '</span>' +
          '<span class="cc-who-bar"><i style="width:' + Math.max(1, e.share * 100).toFixed(1) + '%"></i></span>' +
          '<span class="cc-who-num">' + esc(formatBytes(e.bytes)) + ' · ' +
            esc(tpl('{n} 项', { n: e.count })) + ' · ' + Math.round(e.share * 100) + '%</span></div>';
      }).join('') + '</section>';
  }

  function renderTools() {
    var sel = selectionSummary(state.items, state.selected);
    var groups = groupCandidates(state.items);
    box.tools.innerHTML =
      '<button class="cc-btn" data-cc-action="select-direct"' +
        (!groups.direct.count || busy() ? ' disabled' : '') + '>' +
        esc(tpl('全选可直接清（{n} 项）', { n: groups.direct.count })) + '</button>' +
      '<button class="cc-btn" data-cc-action="clear-selection"' +
        (!sel.count || busy() ? ' disabled' : '') + '>' + esc(T('清空勾选')) + '</button>' +
      '<span class="cc-selected">' + (sel.count
        ? esc(tpl('已选 {n} 项 · {size}', { n: sel.count, size: formatBytes(sel.bytes) }))
        : esc(T('还没勾选'))) + '</span>' +
      '<button class="cc-btn cc-btn-primary" data-cc-action="quarantine"' +
        (!sel.count || busy() ? ' disabled' : '') + '>' +
        esc(T('一键清理（先移入隔离区）')) + '</button>';
  }

  function itemRow(item) {
    var checked = state.selected.has(item.path);
    var date = String(item.mtime || '').slice(0, 10);
    return '<label class="cc-item">' +
      '<input type="checkbox" data-cc-path="' + esc(item.path) + '"' +
        (checked ? ' checked' : '') + (busy() ? ' disabled' : '') + '>' +
      '<span class="cc-item-main">' +
        '<span class="cc-item-top"><span class="cc-chip">' + esc(categoryName(item.category)) + '</span>' +
        '<b>' + esc(formatBytes(item.bytes)) + '</b>' +
        (date ? '<small>' + esc(tpl('最后修改 {date}', { date: date })) + '</small>' : '') + '</span>' +
        '<span class="cc-path" title="' + esc(item.path) + '">' + esc(item.path) + '</span>' +
        '<span class="cc-reason">' + esc(reasonText(item)) + '</span>' +
      '</span></label>';
  }

  function renderGroups() {
    if (state.phase === 'loading') { box.groups.innerHTML = ''; return; }
    if (!state.items.length) {
      box.groups.innerHTML = '<section class="cc-card cc-empty">' +
        (state.hasScanned
          ? '<p><b>' + esc(T('很干净')) + '</b></p><p class="cc-note">' +
            esc(T('这次扫描没发现可清理的垃圾。Agent 工作区和你授权过的目录都看过了；其他位置没扫，也不会乱删。')) + '</p>'
          : '<p><b>' + esc(T('还没扫过')) + '</b></p><p class="cc-note">' +
            esc(T('点上面「扫描垃圾文件」，先看清谁占了空间，再决定清什么。扫描只看不动，不删任何文件。')) + '</p>') +
        '</section>';
      return;
    }
    var q = state.query.trim().toLowerCase();
    var visible = q ? state.items.filter(function (i) {
      return (i.path + ' ' + categoryName(i.category) + ' ' + i.reason).toLowerCase().indexOf(q) >= 0;
    }) : state.items;
    var groups = groupCandidates(visible);
    var html = '';
    if (!state.hasScanned) {
      html += '<p class="cc-note">' + esc(T('这是上次扫描留下的清单，可能已经变了。点「重新扫描」更新后再清理。')) + '</p>';
    }
    if (q && !visible.length) {
      html += '<section class="cc-card cc-empty"><p class="cc-note">' +
        esc(tpl('没有路径里带「{q}」的候选。换个词试试，或清空搜索看全部。', { q: state.query.trim() })) +
        '</p></section>';
    }
    GROUP_ORDER.forEach(function (k) {
      var g = groups[k];
      html += '<section class="cc-card" aria-label="' + esc(T(GROUP_META[k].title)) + '">' +
        '<div class="cc-group-head"><h3 class="cc-h3">' + esc(T(GROUP_META[k].title)) + '</h3>' +
        '<span class="cc-group-num">' + esc(tpl('{n} 项 · {size}', { n: g.count, size: formatBytes(g.bytes) })) + '</span></div>' +
        '<p class="cc-note">' + esc(T(GROUP_META[k].hint)) + '</p>';
      if (!g.count) {
        html += '<p class="cc-note">' + esc(T('这一类没有。')) + '</p>';
      } else {
        var limit = state.showLimit[k];
        html += g.items.slice(0, limit).map(itemRow).join('');
        if (g.count > limit) {
          html += '<button class="cc-btn cc-more" data-cc-action="more" data-cc-group="' + k + '">' +
            esc(tpl('只显示了前 {shown} 项，还有 {rest} 项。点这里显示更多，或用搜索定位；「全选可直接清」包含全部。',
              { shown: limit, rest: g.count - limit })) + '</button>';
        }
      }
      html += '</section>';
    });
    box.groups.innerHTML = html;
  }

  function errorList(errors) {
    if (!errors || !errors.length) return '';
    return '<div class="cc-errors"><p>' + esc(tpl('有 {n} 项没处理成，逐项列在这里：', { n: errors.length })) + '</p><ul>' +
      errors.slice(0, 20).map(function (e) {
        return '<li><span class="cc-path">' + esc(e.path || '') + '</span> — ' +
          esc(humanErrorText(e.error || '')) + '</li>';
      }).join('') +
      (errors.length > 20 ? '<li>' + esc(tpl('还有 {n} 项，原因类似。', { n: errors.length - 20 })) + '</li>' : '') +
      '</ul></div>';
  }

  function renderResult() {
    var r = state.result;
    if (!r) { box.result.innerHTML = ''; return; }
    var html = '<section class="cc-card cc-result" aria-label="' + esc(T('清理结果')) + '">';
    if (r.kind === 'quarantine') {
      html += '<p><b>' + esc(tpl('已隔离 {n} 项（{size}）', { n: r.count, size: formatBytes(r.bytes) })) + '</b></p>' +
        '<p class="cc-note">' + esc(T('隔离区在同一块磁盘上，这一步还没释放空间。30 天后真删才真正释放；删错了在下面隔离区里恢复。')) + '</p>';
      if (r.purgeable && r.purgeable.paths.length) {
        html += '<p class="cc-note">' + esc(tpl('其中安全类 {n} 项（{size}）可以马上真删、立刻释放，删了恢复不了。',
          { n: r.purgeable.paths.length, size: formatBytes(r.purgeable.bytes) })) + '</p>' +
          '<button class="cc-btn" data-cc-action="purge"' + (busy() ? ' disabled' : '') + '>' +
          esc(T('立即真删释放空间（安全类）')) + '</button>';
      }
    } else if (r.kind === 'purge' || r.kind === 'reclaim') {
      html += '<p><b>' + esc(tpl('实际释放磁盘空间：{size}', { size: formatBytes(r.bytes) })) + '</b></p>' +
        '<p class="cc-note">' + esc(tpl('真删了 {n} 项，这是后端实测的释放量。', { n: r.count })) + '</p>';
      if (r.purgeable && r.purgeable.paths.length) {
        html += '<button class="cc-btn" data-cc-action="purge"' + (busy() ? ' disabled' : '') + '>' +
          esc(tpl('再试一次真删剩下的 {n} 项', { n: r.purgeable.paths.length })) + '</button>';
      }
    }
    if (r.compare) {
      var c = r.compare;
      html += '<div class="cc-compare"><h3 class="cc-h3">' + esc(T('复扫对比')) + '</h3><ul>' +
        '<li>' + esc(tpl('候选垃圾：{before} → {after}（少了 {delta}）',
          { before: formatBytes(c.candidateBefore), after: formatBytes(c.candidateAfter),
            delta: formatBytes(Math.max(0, c.candidateDelta)) })) + '</li>' +
        '<li>' + esc(tpl('隔离区占用：{before} → {after}',
          { before: formatBytes(c.quarantineBefore), after: formatBytes(c.quarantineAfter) })) + '</li>' +
        (c.freedBytes > 0
          ? '<li>' + esc(tpl('本次真删实际释放：{size}', { size: formatBytes(c.freedBytes) })) + '</li>'
          : '<li>' + esc(T('本次只是隔离，实际释放 0 B；真删后才释放。')) + '</li>') +
        (c.freeDelta != null
          ? '<li>' + esc(tpl('磁盘可用实测变化：{delta}（可能含其他程序的读写）',
              { delta: (c.freeDelta >= 0 ? '+' : '−') + formatBytes(Math.abs(c.freeDelta)) })) + '</li>'
          : '<li>' + esc(T('磁盘可用没读出来，没法对比这一项。')) + '</li>') +
        '</ul></div>';
    }
    html += errorList(r.errors) + '</section>';
    box.result.innerHTML = html;
  }

  function renderQuarantine() {
    var expiredCount = state.cleaner ? num(state.cleaner.expired_count) : 0;
    var expiredBytes = state.cleaner ? num(state.cleaner.expired_bytes) : 0;
    var html = '<section class="cc-card" aria-label="' + esc(T('隔离区')) + '">' +
      '<div class="cc-group-head"><h3 class="cc-h3">' + esc(T('隔离区（可恢复）')) + '</h3>' +
      '<span class="cc-group-num">' + esc(tpl('{n} 项 · {size}',
        { n: state.quarantineTotal,
          size: formatBytes(state.cleaner ? state.cleaner.quarantine_bytes : 0) })) + '</span></div>' +
      '<p class="cc-note">' + esc(T('清理先到这里，30 天内随时恢复；超过 30 天真删后才释放空间。')) + '</p>';
    if (expiredCount > 0) {
      html += '<p class="cc-note">' + esc(tpl('有 {n} 项已超过 30 天（{size}），回收真删能释放空间。',
        { n: expiredCount, size: formatBytes(expiredBytes) })) + '</p>' +
        '<button class="cc-btn" data-cc-action="reclaim"' + (busy() ? ' disabled' : '') + '>' +
        esc(T('删除到期隔离文件')) + '</button>';
    }
    if (!state.quarantine.length) {
      html += '<p class="cc-note">' + esc(T('隔离区是空的。清理后这里能恢复误删的文件。')) + '</p>';
    } else {
      if (state.quarantineSource === 'history') {
        html += '<p class="cc-note">' + esc(T('下面是清理记录；个别可能已经真删或恢复过，点恢复时会如实告诉你。')) + '</p>';
      }
      html += state.quarantine.slice(0, state.quarantineLimit).map(function (r) {
        return '<div class="cc-quar-row"><span class="cc-item-main">' +
          '<span class="cc-path" title="' + esc(r.item_path) + '">' + esc(r.item_path) + '</span>' +
          '<small>' + esc(formatBytes(r.bytes)) +
            (r.at ? ' · ' + esc(tpl('隔离于 {date}', { date: String(r.at).slice(0, 10) })) : '') +
          '</small></span>' +
          '<button class="cc-btn" data-cc-action="restore" data-cc-dest="' + esc(r.dest_path) + '"' +
            (busy() ? ' disabled' : '') + '>' + esc(T('恢复')) + '</button></div>';
      }).join('');
      if (state.quarantineTotal > state.quarantineLimit) {
        html += '<button class="cc-btn cc-more" data-cc-action="quarantine-more">' +
          esc(tpl('只显示了前 {shown} 项，共 {total} 项。点这里显示更多。',
            { shown: Math.min(state.quarantineLimit, state.quarantine.length), total: state.quarantineTotal })) +
          '</button>';
      }
    }
    html += '</section>';
    box.quarantine.innerHTML = html;
  }

  function render() {
    if (destroyed) return;
    renderHead(); renderStatus(); renderOverview(); renderWho();
    renderTools(); renderGroups(); renderResult(); renderQuarantine();
  }

  // ── 事件（委托，搜索框不在重渲染范围内，不丢焦点） ──
  function onClick(event) {
    var target = event.target;
    var btn = target && typeof target.closest === 'function'
      ? target.closest('[data-cc-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.dataset.ccAction;
    if (action === 'scan') scan();
    else if (action === 'cancel-scan') cancelScan();
    else if (action === 'select-direct') { state.selected = selectDirect(state.items, state.selected); state.pendingConfirm = null; render(); }
    else if (action === 'clear-selection') { state.selected = new Set(); state.pendingConfirm = null; render(); }
    else if (action === 'quarantine') doQuarantine();
    else if (action === 'purge') doPurge();
    else if (action === 'reclaim') doReclaim();
    else if (action === 'restore') doRestore(btn.dataset.ccDest);
    else if (action === 'more') { state.showLimit[btn.dataset.ccGroup] += 200; renderGroups(); }
    else if (action === 'quarantine-more') loadMoreQuarantine();
    else if (action === 'confirm-no') { state.pendingConfirm = null; render(); }
    else if (action === 'confirm-yes') {
      var pending = state.pendingConfirm;
      state.pendingConfirm = null;
      if (!pending) return;
      // 只执行确认文案里那批快照，不按当前勾选/结果重算。
      if (pending.action === 'quarantine') runQuarantine(pending.payload);
      else if (pending.action === 'purge') runPurge(pending.payload);
      else if (pending.action === 'reclaim') runReclaim();
    }
  }
  function onChange(event) {
    var t = event.target;
    if (!t || !t.dataset || !t.dataset.ccPath) return;
    if (t.checked) state.selected.add(t.dataset.ccPath);
    else state.selected.delete(t.dataset.ccPath);
    if (state.pendingConfirm) { state.pendingConfirm = null; render(); return; }
    renderTools();
  }
  function onInput(event) {
    var t = event.target;
    if (!t || !t.dataset || !('ccSearch' in t.dataset)) return;
    state.query = t.value || '';
    renderGroups();
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);

  render();
  var ready = refresh().then(function () { if (opts.autoScan && !destroyed) return scan(); });

  return {
    ready: ready,
    refresh: refresh,
    scan: scan,
    cancelScan: cancelScan,
    getState: function () {
      return {
        phase: state.phase, hasScanned: state.hasScanned,
        items: state.items.slice(), selected: Array.from(state.selected),
        diskKnown: state.diskKnown, quarantineTotal: state.quarantineTotal,
        result: state.result,
      };
    },
    destroy: function () {
      destroyed = true; generation++;
      if (timer) { clearInterval(timer); timer = null; }
      if (typeof root.removeEventListener === 'function') {
        root.removeEventListener('click', onClick);
        root.removeEventListener('change', onChange);
        root.removeEventListener('input', onInput);
      }
      root.innerHTML = '';
    },
  };
}
})();
