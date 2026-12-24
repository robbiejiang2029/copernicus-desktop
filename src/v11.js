// 1.1 极简三栏外壳（只开发不发布，版本号不动）：
// 左栏通讯/多智能体（像微信，置顶磁盘清理+我的本体）· 中间任务区 ·
// 右栏产出物固定贴右可折叠 · 右上角唯一设置入口 · 无底部 dock。
// 只重组现有 DOM 与入口，不删功能：旧 dock 按钮收进右栏「更多功能」，
// 清理从设置折叠组升为中间一屏，审批/任务/晨报等收进右栏。
(function () {
  const T = s => (typeof uiText === 'function' ? uiText(s) : s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  function build() {
    const app = document.getElementById('app');
    if (!app || app.classList.contains('v11')) return;
    app.classList.add('v11');

    // ── 三栏骨架：现有 view 全部进中间任务区 ──
    const left = el('aside'); left.id = 'v11-left';
    const center = el('div'); center.id = 'v11-center';
    const right = el('aside'); right.id = 'v11-right';
    const topbar = document.getElementById('topbar');
    [...app.children].forEach(n => { if (n !== topbar) center.append(n); });
    app.append(left, center, right);

    // ── 左栏：搜索 + 置顶双核心 + 通讯/多智能体列表 + 单个「+」 ──
    const lh = el('div', 'v11-rail-head');
    const lt = el('span', null, T('通讯')); lt.id = 'v11-left-title';
    const plus = el('button', 'v11-icon-btn', '+'); plus.title = T('新建任务');
    plus.setAttribute('aria-label', T('新建任务'));
    plus.onclick = () => { switchView('panel'); document.getElementById('chat-input')?.focus(); };
    lh.append(lt, plus);
    const search = el('input'); search.id = 'v11-search'; search.type = 'search';
    search.placeholder = T('搜人、智能体、任务…');
    const list = el('div'); list.id = 'v11-conversations';
    left.append(lh, search, list);

    const entries = [
      { id: 'cleaner', pin: true, avatar: '清', name: '磁盘清理', sub: '看空间、扫垃圾、一键清理', go: () => window.openCleaner() },
      { id: 'library', pin: true, avatar: '体', name: '我的本体', sub: '它有多懂你，长到哪了', go: () => switchView('library') },
      { id: 'today', avatar: '今', name: '今天', sub: '今天要做的事', go: () => switchView('today') },
      { id: 'panel', avatar: '聊', name: '助手与多智能体', sub: '对话、派活、群聊协作', go: () => switchView('panel'), badge: true },
    ];
    const rows = {};
    const rowParts = [];
    let groupLabel = null;
    for (const e of entries) {
      if (e.id === 'today') { groupLabel = el('div', 'v11-group-label', T('通讯与任务')); list.append(groupLabel); }
      const b = el('button', 'v11-conv'); b.dataset.view = e.id;
      const main = el('span', 'v11-conv-main');
      const name = el('span', 'v11-conv-name');
      const nameLabel = el('span', null, T(e.name)); name.append(nameLabel);
      let pin = null;
      if (e.pin) { pin = el('span', 'v11-pin', T('置顶')); name.append(pin); }
      const sub = el('span', 'v11-conv-sub', T(e.sub));
      const avatar = el('span', 'v11-avatar', T(e.avatar));
      main.append(name, sub);
      b.append(avatar, main);
      rowParts.push({ e, nameLabel, sub, avatar, pin });
      if (e.badge) { const bd = el('span', 'v11-badge'); bd.id = 'v11-approval-badge'; b.append(bd); }
      b.onclick = e.go;
      rows[e.id] = b; list.append(b);
    }
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      list.querySelectorAll('.v11-conv').forEach(r => {
        r.style.display = !q || r.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    };

    // ── 右栏：产出物，固定贴右、可折叠成竖条 ──
    const rh = el('div', 'v11-rail-head');
    const rt = el('span', null, T('产出物')); rt.id = 'v11-right-title';
    const toggle = el('button', 'v11-icon-btn', '›'); toggle.title = T('折叠产出物');
    toggle.setAttribute('aria-label', T('折叠产出物'));
    const setRight = open => {
      app.classList.toggle('right-collapsed', !open);
      app.classList.toggle('right-open', open);
      toggle.textContent = open ? '›' : '‹';
      try { localStorage.setItem('copernicus.v11.right', open ? '1' : '0'); } catch (_) {}
    };
    toggle.onclick = () => setRight(app.classList.contains('right-collapsed') || !app.classList.contains('right-open') && innerWidth <= 1150);
    rh.append(rt, toggle);
    const rbody = el('div'); rbody.id = 'v11-right-body';
    right.append(rh, rbody);
    let saved = null;
    try { saved = localStorage.getItem('copernicus.v11.right'); } catch (_) {}
    if (saved === '0') setRight(false);

    // 审批/任务进度/晨报/本体概览/审计：原 panel-sidebar 整体进右栏，不再占中间
    const sidebar = document.getElementById('panel-sidebar');
    if (sidebar) rbody.append(sidebar);
    // 旧底部 dock 的全部入口收进右栏折叠组（入口一个不少，不再悬浮堆叠）
    const more = el('details', 'v11-fold');
    const moreSummary = el('summary', null, T('更多功能'));
    more.append(moreSummary);
    const dockSlot = el('div'); dockSlot.id = 'v11-dock-slot';
    more.append(dockSlot); rbody.append(more);
    const adoptDock = () => {
      const dock = document.getElementById('fab-dock');
      if (dock && dock.parentElement !== dockSlot) dockSlot.append(dock);
      return !!dock;
    };
    if (!adoptDock()) { const t = setInterval(() => { if (adoptDock()) clearInterval(t); }, 300); setTimeout(() => clearInterval(t), 15000); }

    // ── 清理升为中间一屏：概览 + 原清理区（从设置里搬出） ──
    const cleanerView = el('main', 'view'); cleanerView.id = 'view-cleaner';
    const overview = el('section');
    overview.innerHTML =
      '<h1 style="font-size:20px"></h1><p style="color:var(--muted);font-size:12px;margin-top:4px"></p>' +
      '<div class="v11-disk-bar"><div class="v11-disk-used"></div><div class="v11-disk-junk"></div><div class="v11-disk-free"></div></div>' +
      '<div id="v11-disk-line" style="font-size:12px;color:var(--muted)"></div>' +
      '<div class="v11-cards">' +
      '<div class="v11-card"><span></span><b id="v11-safe-bytes">—</b></div>' +
      '<div class="v11-card"><span></span><b id="v11-confirm-bytes">—</b></div>' +
      '<div class="v11-card"><span></span><b id="v11-free-bytes">—</b></div></div>' +
      '<p id="v11-scan-ontology" style="font-size:12px;color:var(--muted)"></p>';
    const overviewTitle = overview.querySelector('h1');
    const overviewIntro = overview.querySelector('p');
    const cardLabels = ['可直接清理', '需你确认', '磁盘可用'];
    const cardSpans = [...overview.querySelectorAll('.v11-card span')];
    const paintOverviewLabels = () => {
      overviewTitle.textContent = T('磁盘清理');
      overviewIntro.textContent = T('先看清空间被谁占了，再决定清什么。扫描同时更新你的本体，不用再单独跑一次。');
      cardSpans.forEach((sp, i) => sp.textContent = T(cardLabels[i]));
    };
    paintOverviewLabels();
    cleanerView.append(overview);
    const cleanerSection = document.getElementById('cleaner-section');
    if (cleanerSection) cleanerView.append(cleanerSection);
    center.append(cleanerView);

    const fmt = n => (typeof formatBytes === 'function' ? formatBytes(n) : String(n));
    async function refreshOverview() {
      // 磁盘总/可用来自后端实测；读不到就如实留空，不编数字
      try {
        const st = await invoke('cmd_get_storage_status');
        const total = st.volume_total_bytes || 0, free = st.volume_free_bytes || 0;
        if (total > 0) {
          const junk = [...document.querySelectorAll('#cleaner-list input[type=checkbox]')]
            .reduce((s, b) => s + Number(b.dataset.bytes || 0), 0);
          const used = Math.max(0, total - free - junk);
          overview.querySelector('.v11-disk-used').style.width = (used / total * 100) + '%';
          overview.querySelector('.v11-disk-junk').style.width = (junk / total * 100) + '%';
          overview.querySelector('.v11-disk-free').style.width = (free / total * 100) + '%';
          document.getElementById('v11-disk-line').textContent =
            `${T('磁盘共')} ${fmt(total)} · ${T('已用')} ${fmt(total - free)} · ${T('可用')} ${fmt(free)}` +
            (junk ? ` · ${T('其中扫到的垃圾')} ${fmt(junk)}` : '');
          document.getElementById('v11-free-bytes').textContent = fmt(free);
        }
      } catch (_) {}
      const boxes = [...document.querySelectorAll('#cleaner-list input[type=checkbox]')];
      if (boxes.length) {
        const safe = boxes.filter(b => b.dataset.risk === 'safe').reduce((s, b) => s + Number(b.dataset.bytes || 0), 0);
        const confirm = boxes.filter(b => b.dataset.risk !== 'safe').reduce((s, b) => s + Number(b.dataset.bytes || 0), 0);
        document.getElementById('v11-safe-bytes').textContent = fmt(safe);
        document.getElementById('v11-confirm-bytes').textContent = fmt(confirm);
        document.getElementById('v11-scan-ontology').textContent =
          T('这次扫描认出的目录与文件已同步进本体，点左栏「我的本体」能看到它长了什么。');
        if (typeof loadOntologyStats === 'function') loadOntologyStats();
      }
    }
    const summary = document.getElementById('cleaner-scan-summary');
    if (summary) new MutationObserver(refreshOverview).observe(summary, { childList: true, characterData: true, subtree: true });

    // openCleaner 改走中间清理屏（顶栏/dock/左栏置顶同一入口）
    window.openCleaner = function () {
      switchView('cleaner');
      if (typeof loadCleanerStatus === 'function') loadCleanerStatus();
      refreshOverview();
      document.getElementById('cleaner-scan-button')?.focus({ preventScroll: true });
    };

    // ── 设置唯一入口：语言/主题收进设置页，顶栏只留齿轮 ──
    let settingsLangTitle = null;
    const settingsBody = document.getElementById('settings-body');
    const lang = document.getElementById('language');
    const theme = document.getElementById('theme-flip');
    if (settingsBody && (lang || theme)) {
      const sec = el('section', 'settings-section');
      settingsLangTitle = el('h2', null, T('语言与外观'));
      sec.append(settingsLangTitle);
      const row = el('div', 'row');
      if (lang) row.append(lang);
      if (theme) row.append(theme);
      sec.append(row);
      settingsBody.prepend(sec);
    }

    // 左栏选中态跟随中间视图；等我拍板红点跟随审批列表
    const origSwitch = window.switchView;
    let booted = false;
    window.switchView = function (v) {
      // 启动首屏落清理（boot 的 today/fullscreen 只此一次改道，之后用户点哪去哪）
      if (!booted && (v === 'today' || v === 'fullscreen')) { booted = true; v = 'cleaner'; }
      else if (v !== 'cleaner') booted = true;
      origSwitch(v);
      if (v === 'cleaner') { if (typeof loadCleanerStatus === 'function') loadCleanerStatus(); refreshOverview(); }
      Object.entries(rows).forEach(([id, r]) => r.classList.toggle('active', id === v));
    };
    const approvalList = document.getElementById('approval-list-panel');
    const badge = document.getElementById('v11-approval-badge');
    if (approvalList && badge) {
      const sync = () => {
        const n = approvalList.querySelectorAll('[data-ok],button').length;
        badge.textContent = n || '';
        badge.classList.toggle('show', n > 0);
      };
      new MutationObserver(sync).observe(approvalList, { childList: true, subtree: true });
      sync();
    }


    // ── 双核心+日常对话做透：清理/本体/对话新一屏挂载，旧区收进折叠不删功能 ──
    const coreConfirm = msg => new Promise(res => {
      const bar = el('div', 'v11-confirm-bar');
      bar.append(el('span', null, msg));
      const ok = el('button', 'v11-confirm-ok', T('确认'));
      const no = el('button', null, T('取消'));
      ok.onclick = () => { bar.remove(); res(true); };
      no.onclick = () => { bar.remove(); res(false); };
      bar.append(ok, no); document.body.append(bar); ok.focus();
    });
    const coreOpts = { invoke, toast: m => showToast(m), confirm: coreConfirm };
    const folds = [];
    const foldOld = (view, label) => {
      if (!view) return null;
      const host = el('div', 'v11-core-host'); view.prepend(host);
      const fold = el('details', 'v11-fold');
      const summary = el('summary', null, T(label)); fold.append(summary);
      folds.push({ summary, label });
      [...view.children].forEach(n => { if (n !== host) fold.append(n); });
      view.append(fold); return host;
    };
    // 三屏文案在挂载时按当前语言渲染；切语言后销毁重挂，不然整屏停在旧语言。
    const coreScreens = [
      { mod: () => window.CopernicusCleanup, host: foldOld(cleanerView, '旧清理区（保留）'), opts: coreOpts, ctl: null },
      { mod: () => window.CopernicusOntology, host: foldOld(document.getElementById('view-library'), '资料库（保留）'), opts: coreOpts, ctl: null },
      { mod: () => window.CopernicusChat, host: foldOld(document.getElementById('view-panel'), '多智能体与群聊（保留）'),
        opts: { ...coreOpts, onOpenCleaner: () => window.openCleaner(), onConnectModel: () => switchView('settings') }, ctl: null },
    ];
    const mountCore = () => coreScreens.forEach(s => {
      try { if (s.mod() && s.host) s.ctl = s.mod().mount(s.host, s.opts); } catch (_) { s.ctl = null; }
    });
    mountCore();
    // 外壳静态标签（左/右栏、搜索、置顶行、概览、设置标题）切语言即时换，不用重启
    const relabelShell = () => {
      lt.textContent = T('通讯');
      plus.title = T('新建任务'); plus.setAttribute('aria-label', T('新建任务'));
      search.placeholder = T('搜人、智能体、任务…');
      if (groupLabel) groupLabel.textContent = T('通讯与任务');
      rowParts.forEach(r => {
        r.nameLabel.textContent = T(r.e.name);
        r.sub.textContent = T(r.e.sub);
        r.avatar.textContent = T(r.e.avatar);
        if (r.pin) r.pin.textContent = T('置顶');
      });
      rt.textContent = T('产出物');
      toggle.title = T('折叠产出物'); toggle.setAttribute('aria-label', T('折叠产出物'));
      moreSummary.textContent = T('更多功能');
      paintOverviewLabels();
      if (settingsLangTitle) settingsLangTitle.textContent = T('语言与外观');
      const onto = document.getElementById('v11-scan-ontology');
      if (onto && onto.textContent) onto.textContent =
        T('这次扫描认出的目录与文件已同步进本体，点左栏「我的本体」能看到它长了什么。');
      refreshOverview();
    };
    window.addEventListener('languagechange-ui', () => {
      relabelShell();
      folds.forEach(f => { f.summary.textContent = T(f.label); });
      coreScreens.forEach(s => { try { if (s.ctl && s.ctl.destroy) s.ctl.destroy(); } catch (_) {} s.ctl = null; });
      mountCore();
    });

    // 打开先落双核心第一主角：磁盘清理一屏
    window.openCleaner();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
