// Block9 沙箱最小版：任务隔离工作区的权限边界展示 + 危险操作确认 + 审计入口。
// 诚实边界：当前是应用层边界（权限档位 + 路径校验 + 审批闸门 + 审计），
// 没有操作系统级沙箱（Windows AppContainer/Job Object、macOS sandbox 未接通），不冒充隔离。
(function () {
'use strict';
var TIERS = {
  read_only:   { label: '只读',       canWrite: false, scope: '只能看，不能改任何文件；执行会被后端拒绝' },
  workspace:   { label: '授权目录内', canWrite: true,  scope: '只能改你授权的那个目录，目录外的目标路径会被后端拦下' },
  full_access: { label: '完全访问',   canWrite: true,  scope: '不限目录：本地进程没有操作系统级沙箱隔离，每次执行都强制最高风险二次确认' }
};
function classifyTier(tier) {
  return TIERS[tier] || { label: '未知档位（' + String(tier || '空') + '）', canWrite: false, scope: '档位不认识时按最严处理：不给写权限' };
}
// 一个 Agent 的目录边界：可写 / 只读 / 不限，全部来自后端真实登记，不编造路径。
function boundaryForAdapter(a) {
  a = a || {};
  var tier = a.permission_tier || 'read_only';
  var dir = a.work_dir || a.workspace || '';
  var info = classifyTier(tier);
  var writable = [], readonly = [], warning = '';
  if (tier === 'workspace') {
    if (dir) writable.push(dir); else warning = '还没登记授权目录：登记前不能在目录内协作';
    readonly.push('授权目录以外的所有位置（只读/不可改，目标路径会被后端校验拦截）');
  } else if (tier === 'full_access') {
    writable.push('不限目录（完全访问）');
    warning = '完全访问没有操作系统级沙箱隔离，靠审批闸门和审计兜底';
  } else {
    readonly.push(dir || '登记的工作目录');
    readonly.push('其余位置一律不可写');
  }
  return { name: a.name || '未命名 Agent', tier: tier, tierLabel: info.label, scope: info.scope,
           writable: writable, readonly: readonly, warning: warning,
           enabled: a.enabled !== false && !a.disabled, osSandbox: false };
}
// 危险操作判定：L3 或后端标记 needs_double_confirm 的，必须页面内二次确认。
function isDangerous(approval) {
  if (!approval) return false;
  return approval.risk === 'L3' || approval.needs_double_confirm === true;
}
function summarize(adapters, approvals, audits) {
  adapters = adapters || []; approvals = approvals || []; audits = audits || [];
  return {
    agents: adapters.length,
    writableAgents: adapters.filter(function (a) { return classifyTier(a.permission_tier).canWrite && a.enabled !== false && !a.disabled; }).length,
    fullAccessAgents: adapters.filter(function (a) { return a.permission_tier === 'full_access'; }).length,
    pendingApprovals: approvals.length,
    dangerousApprovals: approvals.filter(isDangerous).length,
    auditEntries: audits.length,
    osSandboxWired: false
  };
}
var NOT_WIRED = [
  '操作系统级沙箱未接通：Windows AppContainer / Job Object、macOS sandbox 都还没接，本地进程仍以你的账号权限运行',
  '每任务独立隔离目录未接通：现在是按 Agent 授权目录划边界，还没有一个任务一个临时目录、做完自动回收',
  '网络隔离未接通：任务能不能联网，目前没有按任务开关',
  '资源限额未接通：CPU / 内存 / 磁盘占用没有按任务封顶',
  '写前快照未接通：改文件前没有自动快照，靠审批和审计追溯，不能一键回滚到改前'
];
var api = { TIERS: TIERS, classifyTier: classifyTier, boundaryForAdapter: boundaryForAdapter,
            isDangerous: isDangerous, summarize: summarize, NOT_WIRED: NOT_WIRED };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof document === 'undefined') return;
if (typeof window !== 'undefined') window.CopernicusSandbox = api;

var $ = function (s) { return document.querySelector(s); };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
  return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
function invokeCmd(c, a) {
  if (typeof invoke !== 'function') return Promise.reject(new Error('后端通道不可用'));
  return invoke(c, a);
}
function dirList(title, dirs, cls) {
  return '<div class="b9-dirs"><span class="b9-tag ' + cls + '">' + title + '</span>' +
    (dirs.length ? dirs.map(function (d) { return '<code>' + esc(d) + '</code>'; }).join('')
                 : '<span class="b9-muted">无</span>') + '</div>';
}
function render(adapters, approvals, audits, err) {
  var body = $('#b9s-body'); if (!body) return;
  var s = summarize(adapters, approvals, audits);
  var html = '<p class="b9-banner">先说清：这不是操作系统级沙箱。现在的边界是应用层的——权限档位、目录路径校验、危险操作先经你确认、全程留审计。本地进程仍以你的账号权限运行，完全访问档位尤其要慎用。</p>';
  if (err) html += '<p class="b9-muted">部分数据读取失败：' + esc(err) + '。下面只展示读到的真实数据，不补造。</p>';
  html += '<section class="b9-card"><h3>边界总览</h3><div class="b9-row"><span>已登记 Agent</span><strong>' + s.agents + ' 个</strong></div>'
    + '<div class="b9-row"><span>能改文件的</span><strong>' + s.writableAgents + ' 个</strong></div>'
    + '<div class="b9-row"><span>完全访问（不限目录）</span><strong>' + s.fullAccessAgents + ' 个</strong></div>'
    + '<div class="b9-row"><span>等你确认的操作</span><strong>' + s.pendingApprovals + ' 件' + (s.dangerousApprovals ? '（其中高风险 ' + s.dangerousApprovals + ' 件）' : '') + '</strong></div></section>';
  html += '<section class="b9-card"><h3>每个 Agent 的隔离工作区</h3>'
    + (adapters.length ? adapters.map(function (a) {
        var b = boundaryForAdapter(a);
        return '<div class="b9-agent"><div class="b9-row"><strong>' + esc(b.name) + '</strong>'
          + '<span class="b9-tag' + (b.tier === 'full_access' ? ' b9-danger' : '') + '">' + esc(b.tierLabel) + (b.enabled ? '' : ' · 已停用') + '</span></div>'
          + '<p class="b9-muted">' + esc(b.scope) + '</p>'
          + dirList('可写', b.writable, 'b9-write') + dirList('只读', b.readonly, 'b9-read')
          + (b.warning ? '<p class="b9-warn">' + esc(b.warning) + '</p>' : '') + '</div>';
      }).join('')
      : '<p class="b9-muted">还没登记任何 Agent。登记后这里逐个展示它的可写/只读目录。</p>')
    + '</section>';
  html += '<section class="b9-card"><h3>危险操作确认</h3>'
    + (approvals.length ? approvals.map(function (a) {
        var danger = isDangerous(a);
        return '<div class="b9-agent' + (danger ? ' b9-agent-danger' : '') + '"><div class="b9-row"><strong>' + esc(a.action || '待确认操作') + '</strong>'
          + '<span class="b9-tag' + (danger ? ' b9-danger' : '') + '">' + esc(a.risk || '') + (danger ? ' 高风险，需二次确认' : '') + '</span></div>'
          + '<p class="b9-muted">' + esc(a.employee || '') + ' · ' + esc(a.detail || '') + '</p>'
          + '<div class="b9-row"><button data-b9-approve="' + esc(a.id) + '">批准</button>'
          + '<button class="b9-ghost" data-b9-reject="' + esc(a.id) + '">拒绝</button></div>'
          + '<p class="b9-muted" id="b9s-msg-' + esc(a.id) + '"></p></div>';
      }).join('')
      : '<p class="b9-muted">没有等你确认的操作。危险操作出现时会先停在这里，你点了才执行。</p>')
    + '</section>';
  html += '<section class="b9-card"><div class="b9-row"><h3>审计入口</h3><button class="b9-ghost" id="b9s-refresh">刷新</button></div>'
    + (audits.length ? audits.slice(0, 10).map(function (e) {
        return '<div class="b9-row b9-audit"><span>' + esc(e.event) + ' · ' + esc(e.detail || '') + '</span><span class="b9-muted">' + esc(e.risk || '') + ' ' + esc(e.created_at || '') + '</span></div>';
      }).join('')
      : '<p class="b9-muted">暂无审计记录，或审计读取失败（如上）。</p>')
    + '<p class="b9-muted">完整审计在主界面「最近审计」里；这里是沙箱视角的快捷入口，只读展示，不改记录。</p></section>';
  html += '<section class="b9-card"><h3>还没接通的（不冒充）</h3><ul class="b9-list">'
    + NOT_WIRED.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></section>';
  body.innerHTML = html;
  var refresh = $('#b9s-refresh'); if (refresh) refresh.onclick = load;
  body.querySelectorAll('[data-b9-approve],[data-b9-reject]').forEach(function (btn) {
    btn.onclick = function () {
      var id = btn.getAttribute('data-b9-approve') || btn.getAttribute('data-b9-reject');
      var approved = btn.hasAttribute('data-b9-approve');
      var msg = document.getElementById('b9s-msg-' + id);
      // 页面内二次确认：第一次点只变文案，第二次点才真执行。
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        btn.textContent = approved ? '确认批准？再点一次' : '确认拒绝？再点一次';
        if (msg) msg.textContent = '再点一次才生效，点错了关掉面板即可，不会执行。';
        return;
      }
      btn.disabled = true; btn.textContent = '处理中…';
      invokeCmd('cmd_resolve_approval', { id: id, approved: approved, confirmed: true })
        .then(function () { if (msg) msg.textContent = approved ? '已批准，后端会继续执行并写审计。' : '已拒绝，不会执行，已写审计。'; setTimeout(load, 800); })
        .catch(function (e) { btn.disabled = false; btn.dataset.confirm = ''; btn.textContent = approved ? '批准' : '拒绝'; if (msg) msg.textContent = '处理失败：' + e; });
    };
  });
}
function load() {
  var body = $('#b9s-body'); if (body) body.innerHTML = '<p class="b9-muted">加载中…</p>';
  var settled = function (p) { return p.then(function (v) { return { v: v || [] }; }, function (e) { return { v: [], e: String(e) }; }); };
  Promise.all([settled(invokeCmd('cmd_list_cli_adapters')), settled(invokeCmd('cmd_get_pending_approvals')), settled(invokeCmd('cmd_get_audit_logs'))])
    .then(function (r) {
      var err = r.map(function (x) { return x.e; }).filter(Boolean).join('；');
      render(r[0].v, r[1].v, r[2].v, err);
    });
}
function mount() {
  if ($('#b9s-fab')) return;
  var b = document.createElement('button'); b.id = 'b9s-fab'; var fabLabel = function () { b.textContent = typeof uiText === 'function' ? uiText('任务沙箱') : '任务沙箱'; }; fabLabel(); window.addEventListener('languagechange-ui', fabLabel);
  var p = document.createElement('div'); p.id = 'b9s-panel'; p.hidden = true;
  p.innerHTML = '<div class="b9-row"><h2>任务沙箱 · 权限边界</h2><button class="b9-ghost" id="b9s-close">关闭</button></div><div id="b9s-body">加载中…</div>';
  document.body.append(b, p);
  b.onclick = function () { p.hidden = false; load(); };
  p.querySelector('#b9s-close').onclick = function () { p.hidden = true; };
}
document.addEventListener('DOMContentLoaded', mount);
if (document.readyState !== 'loading') mount();
})();
