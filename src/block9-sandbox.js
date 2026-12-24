// Block9 沙箱最小版：任务隔离工作区的权限边界展示 + 危险操作确认 + 审计入口。
// 诚实边界：当前是应用层边界（权限档位 + 路径校验 + 审批闸门 + 审计），
// 没有操作系统级沙箱（Windows AppContainer/Job Object、macOS sandbox 未接通），不冒充隔离。
// 2026-12-22 增量（隔离增强·应用层）：路径词法规范化（.. 穿越/前缀陷阱/UNC/相对
// 路径 fail-closed）、敏感路径二次确认预检、每任务工作区路径规划、网络/限额/
// 快照的「意图 vs 执行」分离标注。预检是前端/应用层闸门，不替代后端校验，
// 更不等于操作系统级隔离；符号链接指向目录外等情况词法层看不见，如实标注。
(function () {
'use strict';
var T = function (s) { return typeof uiText === 'function' ? uiText(s) : s; };
var HE = function (e) { return typeof humanError === 'function' ? humanError(e) : String(e); };
function riskLabel(r) {
  return { L0: T('只查看'), L1: T('低风险'), L2: T('需要你确认'), L3: T('重要操作·二次确认') }[r] || T('风险未知');
}
function auditEventLabel(event) {
  return {
    approval_requested: T('请求审批'), approval_approved: T('审批通过'),
    approval_rejected: T('审批拒绝'), approval_timeout_rejected: T('超时没答应，没做'),
    approval_reapplied: T('重新申请'), memory_confirmed_fresh: T('确认记忆还对'),
    memory_import_pending: T('搬来记忆等确认'), memory_import_accepted: T('存下搬来的记忆'),
    memory_import_rejected: T('不要搬来的记忆'), access_grant_created: T('给助手授权'),
    access_grant_revoked: T('收回授权'), access_grant_used: T('助手用了授权'),
    access_grant_denied: T('没授权，已拒绝'), ontology_imported: T('导入本体'),
    ontology_import_undone: T('撤销导入本体'), task_finished: T('任务结束'),
  }[event] || T('操作记录');
}
var TIERS = {
  read_only:   { label: '只读',       canWrite: false, scope: '只能看，不能改任何文件；执行会被后端拒绝' },
  workspace:   { label: '授权目录内', canWrite: true,  scope: '只能改你授权的那个目录，目录外的目标路径会被后端拦下' },
  full_access: { label: '完全访问',   canWrite: true,  scope: '不限目录：本地进程没有操作系统级沙箱隔离，每次执行都强制最高风险二次确认' }
};
function classifyTier(tier) {
  var info = TIERS[tier];
  if (info) return { label: T(info.label), canWrite: info.canWrite, scope: T(info.scope) };
  return { label: T('未知档位（{tier}）').replace('{tier}', String(tier || T('空'))), canWrite: false, scope: T('档位不认识时按最严处理：不给写权限') };
}
// 一个 Agent 的目录边界：可写 / 只读 / 不限，全部来自后端真实登记，不编造路径。
function boundaryForAdapter(a) {
  a = a || {};
  var tier = a.permission_tier || 'read_only';
  var dir = a.work_dir || a.workspace || '';
  var info = classifyTier(tier);
  var writable = [], readonly = [], warning = '';
  if (tier === 'workspace') {
    if (dir) writable.push(dir); else warning = T('还没登记授权目录：登记前不能在目录内协作');
    readonly.push(T('授权目录以外的所有位置（只读/不可改，目标路径会被后端校验拦截）'));
  } else if (tier === 'full_access') {
    writable.push(T('不限目录（完全访问）'));
    warning = T('完全访问没有操作系统级沙箱隔离，靠审批闸门和审计兜底');
  } else {
    readonly.push(dir || T('登记的工作目录'));
    readonly.push(T('其余位置一律不可写'));
  }
  return { name: a.name || T('未命名 Agent'), tier: tier, tierLabel: info.label, scope: info.scope,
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

// ── 隔离增强（应用层预检，OS 沙箱仍未接通） ─────────────────────────────
// 敏感段/文件名：命中即要求二次确认（workspace/full_access 都一样），不静默放行。
var SENSITIVE_SEGMENTS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker'];
var SENSITIVE_FILES = ['id_rsa', 'id_ed25519', '.env', 'credentials', '.netrc'];
function isSensitivePath(p) {
  var parts = String(p || '').replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);
  return parts.some(function (seg) {
    return SENSITIVE_SEGMENTS.indexOf(seg) >= 0 || SENSITIVE_FILES.indexOf(seg) >= 0
      || seg.indexOf('.env.') === 0 || /^id_(rsa|ed25519|ecdsa)/.test(seg);
  });
}
// 词法规范化：只处理 . / .. / 分隔符，不碰文件系统，看不见符号链接（如实标注）。
// 返回 { ok, normalized, isAbsolute, isUnc, drive, reason }；空/含 NUL 直接拒绝。
function normalizePathLexical(p) {
  if (typeof p !== 'string' || !p.trim() || p.indexOf('\0') >= 0) {
    return { ok: false, normalized: '', isAbsolute: false, isUnc: false, drive: '', reason: T('路径为空或含非法字符') };
  }
  var raw = p.trim().replace(/\\/g, '/');
  var isUnc = raw.indexOf('//') === 0;
  var drive = '';
  var dm = raw.match(/^([a-zA-Z]):(\/.*)?$/);
  if (dm) { drive = dm[1].toLowerCase() + ':'; raw = dm[2] || '/'; }
  else if (/^[a-zA-Z]:/.test(raw)) { // C:foo 驱动器相对路径，语义含糊，拒绝
    return { ok: false, normalized: '', isAbsolute: false, isUnc: false, drive: '', reason: T('驱动器相对路径不接受，请用完整路径') };
  }
  var isAbsolute = isUnc || !!drive || raw.indexOf('/') === 0;
  var out = [];
  raw.split('/').forEach(function (seg) {
    if (!seg || seg === '.') return;
    if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!isAbsolute) out.push('..'); return; }
    out.push(seg);
  });
  var prefix = isUnc ? '//' : (drive ? drive + '/' : (isAbsolute ? '/' : ''));
  return { ok: true, normalized: prefix + out.join('/'), isAbsolute: isAbsolute,
           isUnc: isUnc, drive: drive, reason: '' };
}
// 组件级包含判断：/a/barbaz 不在 /a/bar 内；Windows 盘符路径大小写不敏感。
function isPathWithin(child, parent) {
  var c = normalizePathLexical(child), par = normalizePathLexical(parent);
  if (!c.ok || !par.ok || !c.isAbsolute || !par.isAbsolute) return false;
  if (c.drive !== par.drive || c.isUnc !== par.isUnc) return false;
  var fold = function (n) { return n.drive || n.isUnc ? n.normalized.toLowerCase() : n.normalized; };
  var cp = fold(c).split('/').filter(Boolean), pp = fold(par).split('/').filter(Boolean);
  if (pp.length > cp.length) return false;
  return pp.every(function (seg, i) { return cp[i] === seg; });
}
// 写前预检：decision = allow / confirm / deny。allow 也只是应用层放行，
// osSandbox 恒 false；后端 ensure_targets_within_workspace 仍是最终闸门。
function preflightWrite(input) {
  input = input || {};
  var tier = input.tier || 'read_only';
  var target = normalizePathLexical(input.targetPath || '');
  var base = { tier: tier, osSandbox: false, enforcement: 'app_layer_only',
               normalizedTarget: target.normalized };
  var deny = function (r) { return Object.assign({}, base, { decision: 'deny', reasons: [r] }); };
  var needConfirm = function (rs) { return Object.assign({}, base, { decision: 'confirm', reasons: rs }); };
  if (!TIERS[tier]) return deny(T('档位不认识，按最严处理：不给写权限'));
  if (tier === 'read_only') return deny(T('只读档位不能写任何文件'));
  if (!target.ok) return deny(target.reason);
  if (!target.isAbsolute) return deny(T('目标必须是完整路径，相对路径去向不明，一律拒绝'));
  var sensitive = isSensitivePath(target.normalized);
  if (tier === 'workspace') {
    if (!input.workDir) return deny(T('还没登记授权目录'));
    var wd = normalizePathLexical(input.workDir);
    if (!wd.ok || !wd.isAbsolute) return deny(T('授权目录必须是完整路径'));
    if (!isPathWithin(target.normalized, wd.normalized)) {
      return deny(T('目标在授权目录之外（含 .. 穿越后落在外面）'));
    }
    if (sensitive) return needConfirm([T('目标在授权目录内，但命中敏感路径（密钥/凭据类），需二次确认')]);
    return Object.assign({}, base, { decision: 'allow',
      reasons: [T('目标在授权目录内（词法校验；符号链接指向目录外时词法层看不见，靠后端校验兜底）')] });
  }
  // full_access：不限目录，但每次都要二次确认，敏感/UNC 再加一条理由。
  var reasons = [T('完全访问不限目录且没有操作系统级沙箱，每次执行都需二次确认')];
  if (sensitive) reasons.push(T('目标命中敏感路径（密钥/凭据类）'));
  if (target.isUnc) reasons.push(T('目标是网络共享路径（UNC）'));
  return needConfirm(reasons);
}
// 每任务工作区路径规划：与后端 sanitize 同口径。只规划路径；自动绑定执行
// 与回收未接通（手动建区走 cmd_ensure_task_workspace），不冒充已隔离运行。
function taskWorkspacePlan(taskId, baseDir) {
  var id = String(taskId == null ? '' : taskId).trim();
  if (!id) return { ok: false, reason: T('缺任务 id') };
  var safe = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!/[a-zA-Z0-9]/.test(safe)) return { ok: false, reason: T('任务 id 清洗后无可用字符') };
  var base = normalizePathLexical(baseDir || '');
  if (!base.ok || !base.isAbsolute) return { ok: false, reason: T('数据目录必须是完整路径') };
  return { ok: true, taskId: id, dirName: safe,
           path: base.normalized.replace(/\/$/, '') + '/task-workspaces/' + safe,
           autoBindWired: false, autoRecycleWired: false,
           note: T('路径已规划；执行自动绑定与做完回收未接通') };
}
// 策略意图 vs 执行：意图写清、执行如实标未接通，避免把愿望当隔离。
function policyForTier(tier) {
  var info = classifyTier(tier);
  return {
    tier: TIERS[tier] ? tier : 'read_only', tierLabel: info.label, canWrite: info.canWrite,
    network: { intent: 'deny_by_default', enforced: false, note: T('网络隔离未接通：目前没有按任务联网开关') },
    limits: { cpu: null, memory: null, disk: null, enforced: false, note: T('资源限额未接通：没有按任务封顶') },
    snapshot: { intent: 'snapshot_before_write', enforced: false, note: T('写前快照未接通：不能一键回滚到改前') },
    osSandbox: { enforced: false, note: T('操作系统级沙箱未接通：本地进程仍以你的账号权限运行') }
  };
}

var NOT_WIRED = [
  '操作系统级沙箱未接通：Windows AppContainer / Job Object、macOS sandbox 都还没接，本地进程仍以你的账号权限运行',
  '每任务独立隔离目录未接通：手动建区命令已有（cmd_ensure_task_workspace），但执行时自动绑定隔离目录、做完自动回收还没接；现在仍按 Agent 授权目录划边界',
  '网络隔离未接通：任务能不能联网，目前没有按任务开关',
  '资源限额未接通：CPU / 内存 / 磁盘占用没有按任务封顶',
  '写前快照未接通：改文件前没有自动快照，靠审批和审计追溯，不能一键回滚到改前'
];
var api = { TIERS: TIERS, classifyTier: classifyTier, boundaryForAdapter: boundaryForAdapter,
            isDangerous: isDangerous, summarize: summarize, NOT_WIRED: NOT_WIRED,
            SENSITIVE_SEGMENTS: SENSITIVE_SEGMENTS, isSensitivePath: isSensitivePath,
            normalizePathLexical: normalizePathLexical, isPathWithin: isPathWithin,
            preflightWrite: preflightWrite, taskWorkspacePlan: taskWorkspacePlan,
            policyForTier: policyForTier };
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
                 : '<span class="b9-muted">' + T('无') + '</span>') + '</div>';
}
function render(adapters, approvals, audits, err) {
  var body = $('#b9s-body'); if (!body) return;
  var s = summarize(adapters, approvals, audits);
  var html = '<p class="b9-banner">' + T('先说清：这不是操作系统级沙箱。现在的边界是应用层的——权限档位、目录路径校验、危险操作先经你确认、全程留审计。本地进程仍以你的账号权限运行，完全访问档位尤其要慎用。') + '</p>';
  if (err) html += '<p class="b9-muted">' + esc(T('部分数据读取失败：') + HE(err)) + esc(T('。下面只展示读到的真实数据，不补造。')) + '</p>';
  html += '<section class="b9-card"><h3>' + T('边界总览') + '</h3><div class="b9-row"><span>' + T('已登记 Agent') + '</span><strong>' + T('{n} 个').replace('{n}', s.agents) + '</strong></div>'
    + '<div class="b9-row"><span>' + T('能改文件的') + '</span><strong>' + T('{n} 个').replace('{n}', s.writableAgents) + '</strong></div>'
    + '<div class="b9-row"><span>' + T('完全访问（不限目录）') + '</span><strong>' + T('{n} 个').replace('{n}', s.fullAccessAgents) + '</strong></div>'
    + '<div class="b9-row"><span>' + T('等你确认的操作') + '</span><strong>' + T('{n} 件').replace('{n}', s.pendingApprovals) + (s.dangerousApprovals ? T('（其中高风险 {n} 件）').replace('{n}', s.dangerousApprovals) : '') + '</strong></div></section>';
  html += '<section class="b9-card"><h3>' + T('每个 Agent 的隔离工作区') + '</h3>'
    + (adapters.length ? adapters.map(function (a) {
        var b = boundaryForAdapter(a);
        return '<div class="b9-agent"><div class="b9-row"><strong>' + esc(b.name) + '</strong>'
          + '<span class="b9-tag' + (b.tier === 'full_access' ? ' b9-danger' : '') + '">' + esc(b.tierLabel) + (b.enabled ? '' : T(' · 已停用')) + '</span></div>'
          + '<p class="b9-muted">' + esc(b.scope) + '</p>'
          + dirList(T('可写'), b.writable, 'b9-write') + dirList(T('只读'), b.readonly, 'b9-read')
          + (b.warning ? '<p class="b9-warn">' + esc(b.warning) + '</p>' : '') + '</div>';
      }).join('')
      : '<p class="b9-muted">' + T('还没登记任何 Agent。登记后这里逐个展示它的可写/只读目录。') + '</p>')
    + '</section>';
  html += '<section class="b9-card"><h3>' + T('危险操作确认') + '</h3>'
    + (approvals.length ? approvals.map(function (a) {
        var danger = isDangerous(a);
        return '<div class="b9-agent' + (danger ? ' b9-agent-danger' : '') + '"><div class="b9-row"><strong>' + esc(a.action || T('待确认操作')) + '</strong>'
          + '<span class="b9-tag' + (danger ? ' b9-danger' : '') + '">' + esc(riskLabel(a.risk)) + (danger && a.risk !== 'L3' ? T(' 高风险，需二次确认') : '') + '</span></div>'
          + '<p class="b9-muted">' + esc(a.employee || '') + ' · ' + esc(a.detail || '') + '</p>'
          + '<div class="b9-row"><button data-b9-approve="' + esc(a.id) + '">' + T('批准') + '</button>'
          + '<button class="b9-ghost" data-b9-reject="' + esc(a.id) + '">' + T('拒绝') + '</button></div>'
          + '<p class="b9-muted" id="b9s-msg-' + esc(a.id) + '"></p></div>';
      }).join('')
      : '<p class="b9-muted">' + T('没有等你确认的操作。危险操作出现时会先停在这里，你点了才执行。') + '</p>')
    + '</section>';
  html += '<section class="b9-card"><div class="b9-row"><h3>' + T('审计入口') + '</h3><button class="b9-ghost" id="b9s-refresh">' + T('刷新') + '</button></div>'
    + (audits.length ? audits.slice(0, 10).map(function (e) {
        return '<div class="b9-row b9-audit"><span>' + esc(auditEventLabel(e.event)) + ' · ' + esc(e.detail || '') + '</span><span class="b9-muted">' + esc(riskLabel(e.risk)) + ' ' + esc(e.created_at || '') + '</span></div>';
      }).join('')
      : '<p class="b9-muted">' + T('暂无审计记录，或审计读取失败（如上）。') + '</p>')
    + '<p class="b9-muted">' + T('完整审计在主界面「最近审计」里；这里是沙箱视角的快捷入口，只读展示，不改记录。') + '</p></section>';
  var pol = policyForTier('workspace');
  html += '<section class="b9-card"><h3>' + T('写前预检规则（应用层增强）') + '</h3><ul class="b9-list">'
    + '<li>' + T('只读/未知档位：一律拒绝写；相对路径、驱动器相对路径：一律拒绝（去向不明）。') + '</li>'
    + '<li>' + T('授权目录内：目标经 .. 穿越规范化后仍须落在目录内，目录外拒绝；前缀同名目录不算在内。') + '</li>'
    + '<li>' + T('敏感路径（.ssh/.aws/.env/私钥等）：即使在授权目录内，也要二次确认。') + '</li>'
    + '<li>' + T('完全访问：不限目录，每次二次确认；网络共享路径额外提醒。') + '</li>'
    + '<li>' + T('词法校验看不见符号链接指向目录外，最终以后端路径校验为准；这仍不是操作系统级沙箱。') + '</li>'
    + '<li>' + T('网络策略意图：默认不联网，但') + esc(T(pol.network.note)) + T('；限额与写前快照同理，意图不等于已执行。') + '</li>'
    + '</ul></section>';
  html += '<section class="b9-card"><h3>' + T('还没接通的（不冒充）') + '</h3><ul class="b9-list">'
    + NOT_WIRED.map(function (n) { return '<li>' + esc(T(n)) + '</li>'; }).join('') + '</ul></section>';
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
        btn.textContent = approved ? T('确认批准？再点一次') : T('确认拒绝？再点一次');
        if (msg) msg.textContent = T('再点一次才生效，点错了关掉面板即可，不会执行。');
        return;
      }
      btn.disabled = true; btn.textContent = T('处理中…');
      invokeCmd('cmd_resolve_approval', { id: id, approved: approved, confirmed: true })
        .then(function () { if (msg) msg.textContent = approved ? T('已批准，后端会继续执行并写审计。') : T('已拒绝，不会执行，已写审计。'); setTimeout(load, 800); })
        .catch(function (e) { btn.disabled = false; btn.dataset.confirm = ''; btn.textContent = approved ? T('批准') : T('拒绝'); if (msg) msg.textContent = T('处理失败：') + HE(e); });
    };
  });
}
function load() {
  var body = $('#b9s-body'); if (body) body.innerHTML = '<p class="b9-muted">' + T('加载中…') + '</p>';
  var settled = function (p) { return p.then(function (v) { return { v: v || [] }; }, function (e) { return { v: [], e: String(e) }; }); };
  Promise.all([settled(invokeCmd('cmd_list_cli_adapters')), settled(invokeCmd('cmd_get_pending_approvals')), settled(invokeCmd('cmd_get_audit_logs'))])
    .then(function (r) {
      var err = r.map(function (x) { return x.e; }).filter(Boolean).join('；');
      render(r[0].v, r[1].v, r[2].v, err);
    });
}
function mount() {
  if ($('#b9s-fab')) return;
  var b = document.createElement('button'); b.id = 'b9s-fab'; var fabLabel = function () { b.textContent = typeof uiText === 'function' ? uiText('任务隔离') : '任务隔离'; }; fabLabel(); window.addEventListener('languagechange-ui', fabLabel);
  var p = document.createElement('div'); p.id = 'b9s-panel'; p.hidden = true;
  var shell = function () {
    p.innerHTML = '<div class="b9-row"><h2>' + T('任务隔离 · 能碰什么') + '</h2><button class="b9-ghost" id="b9s-close">' + T('关闭') + '</button></div><div id="b9s-body">' + T('加载中…') + '</div>';
    p.querySelector('#b9s-close').onclick = function () { p.hidden = true; };
  };
  shell();
  document.body.append(b, p);
  b.onclick = function () { p.hidden = false; load(); };
  window.addEventListener('languagechange-ui', function () { shell(); if (!p.hidden) load(); });
}
document.addEventListener('DOMContentLoaded', mount);
if (document.readyState !== 'loading') mount();
})();
