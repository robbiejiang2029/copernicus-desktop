// 真实清理欠账：页内确认条原先在点「确认」时按当前勾选重算，用户在确认条
// 显示期间改勾选，实际隔离的就不是确认文案里那批（件数/大小对不上）。
// 修：确认条存 paths 快照、改勾选作废确认条、purge 补 scanning 守卫、
// run* 重入/空批守卫。行为测试：假 DOM + 假后端。
const fs = require('fs');
const path = require('path');
const C = require('./src/core-cleanup.js');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };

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
  toggle(p, checked) { this.listeners.change({ target: { dataset: { ccPath: p }, checked } }); }
}
function makeBackend() {
  const calls = [];
  const candidates = [
    { path: '/home/u/a.tmp', category: 'temp', bytes: 100, risk: 'safe', checked: true, reason: '临时文件', status: 'found' },
    { path: '/home/u/big.mov', category: 'large', bytes: 900, risk: 'needs_confirm', checked: false, reason: '大文件', status: 'found' },
  ];
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case 'cmd_get_storage_status': return { volume_total_bytes: 10000, volume_free_bytes: 5000, database_bytes: 0, model_bytes: 0, vector_bytes: 0 };
      case 'cmd_cleaner_status': return { quarantine_bytes: 0, expired_bytes: 0, expired_count: 0, retention_days: 30, alert_level: 'none', alert_note: '' };
      case 'cmd_cleaner_scan': return { batch_id: 'b1', candidates: candidates.length, total_bytes: 1000, safe_bytes: 0, skipped_links: 0, roots: 1 };
      case 'cmd_list_cleaner_candidates': return { items: candidates.map(c => ({ ...c })), total_bytes: 0, prechecked_bytes: 0 };
      case 'cmd_cleaner_quarantine': return { batch_id: 'q1', quarantined_count: args.paths.length,
        quarantined_bytes: 100, items: args.paths.map(p => ({ original_path: p, quarantine_path: '/trash/' + p.split('/').pop(), bytes: 100, category: 'temp', risk: 'safe' })), errors: [] };
      case 'cmd_list_cleaner_outcome_items': return { items: [], total: 0, offset: args.offset, limit: args.limit };
      case 'cmd_list_cleaner_history': return [];
      default: throw new Error('unknown command ' + cmd);
    }
  };
  return { invoke, calls };
}

(async () => {
  // 确认条显示后改勾选 → 确认条作废，点确认不执行任何清理
  {
    const be = makeBackend(); const root = new FakeRoot();
    const ctl = C.mount(root, { invoke: be.invoke, toast: () => {} }); // 无 confirm → 页内确认条
    await ctl.ready; await flush();
    root.click('quarantine'); await flush();
    ok(root.html().includes('清理所选 1 项'), '确认条文案是当时勾选的 1 项');
    root.toggle('/home/u/big.mov', true); await flush();
    ok(!root.html().includes('清理所选'), '改勾选后确认条作废（须重新确认）');
    root.click('confirm-yes'); await flush();
    ok(!be.calls.some(([c]) => c === 'cmd_cleaner_quarantine'), '作废后点确认不清理未确认的那批');
    // 重新走确认：这次文案含 2 项，确认后隔离的正是这 2 项
    root.click('quarantine'); await flush();
    ok(root.html().includes('清理所选 2 项'), '重新确认文案更新为 2 项');
    root.click('confirm-yes'); await flush();
    const q = be.calls.find(([c]) => c === 'cmd_cleaner_quarantine');
    ok(!!q && q[1].paths.length === 2 && q[1].paths.includes('/home/u/big.mov'),
      '确认后隔离的正是确认文案那批快照');
    ctl.destroy();
  }
  // 全选/清空同样作废确认条（静态核对三处入口）
  const js = fs.readFileSync(path.join(__dirname, 'src/core-cleanup.js'), 'utf8').replace(/\r\n/g, '\n');
  ok(js.includes("state.pendingConfirm = { action: action, message: message, payload: payload || null }"),
    '确认条存 payload 快照');
  ok(js.includes('runQuarantine(pending.payload)') && js.includes('runPurge(pending.payload)'),
    '确认只执行快照，不按当前状态重算');
  ok(!js.includes('runQuarantine(selectionSummary(state.items, state.selected))'),
    '旧的重算路径已移除');
  ok((js.match(/state\.pendingConfirm = null; render\(\); \}/g) || []).length >= 2,
    '全选/清空作废确认条');
  ok(js.includes("if (!p || !p.paths.length || state.phase === 'working' || state.phase === 'scanning') return;"),
    '真删补 scanning 守卫（扫描中不能真删）');
  ok((js.match(/state\.phase === 'working' \|\| state\.phase === 'scanning'\) return;/g) || []).length >= 4,
    'run* 重入守卫齐全');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
