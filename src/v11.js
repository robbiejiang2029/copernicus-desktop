// 1.1 极简三栏外壳 v2（人化布局改造，依据 布局与交互问题清单_v1.1三栏_2026-12-24.md）：
// 左栏是真的通讯录——智能体一行一个、群聊一行一个，对话/常用工具排前；
// 启动首屏回到「今天」，磁盘清理降级为常用工具（不置顶、不冒充联系人）；
// 待审批数角标移到右栏「等我拍板」标题旁，左栏不再借微信红点说治理的事；
// 右栏更名「动态」，折叠展开状态记住；旧「全屏工作台」双外壳退役，v11 即唯一外壳。
// 只重组现有 DOM 与入口，不删功能：旧 dock 按钮仍收进右栏「更多功能」。
(function () {
  const T = s => (typeof uiText === 'function' ? uiText(s) : s);
  const tpl = (s, vars) => { let o = T(s); Object.keys(vars || {}).forEach(k => { o = o.split('{' + k + '}').join(String(vars[k])); }); return o; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : (s || ''));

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

    // ── 左栏头：通讯 + 「+」（加智能体，不再挂「新建任务」的羊头） ──
    const lh = el('div', 'v11-rail-head');
    const lt = el('span', null, T('通讯')); lt.id = 'v11-left-title';
    const plus = el('button', 'v11-icon-btn', '+'); plus.title = T('新建智能体');
    plus.setAttribute('aria-label', T('新建智能体'));
    plus.onclick = openAgentEditor;
    lh.append(lt, plus);
    const search = el('input'); search.id = 'v11-search'; search.type = 'search';
    search.placeholder = T('搜人、智能体、任务…');
    const list = el('div'); list.id = 'v11-conversations';
    const searchEmpty = el('div', 'v11-search-empty'); searchEmpty.hidden = true;
    left.append(lh, search, list, searchEmpty);

    // ── 动态通讯录：数据来自真实后端（智能体/群聊），渲染成一行一个实体 ──
    const contacts = { agents: [], chats: [] };
    const toolRows = {};       // 有对应视图的行，选中态跟随 switchView
    const agentRows = [];      // 智能体/群聊行，点击后短暂高亮自身
    let chatSubEl = null, todaySubEl = null, ontoSubEl = null;
    // AI 助手简报缓存（cmd_assistant_mail_brief）：基于本体的邮箱/日历提醒与分析
    const mailInsights = { email_reminder: null, email_analysis: null, calendar_reminder: null, calendar_analysis: null, generated_by: 'none', model: '' };

    function addRow(opts) {
      // opts: { group, view, avatar, avatarTool, name, sub, go, subEl(out) }
      const b = el('button', 'v11-conv');
      if (opts.group) b.dataset.group = opts.group;
      if (opts.view) b.dataset.view = opts.view;
      if (opts.avatar) {
        const av = el('span', opts.avatarTool ? 'v11-avatar v11-avatar-tool' : 'v11-avatar', T(opts.avatar));
        b.append(av);
      }
      const main = el('span', 'v11-conv-main');
      const name = el('span', 'v11-conv-name', T(opts.name));
      const sub = el('span', 'v11-conv-sub');
      if (opts.sub) sub.textContent = T(opts.sub);
      main.append(name, sub); b.append(main);
      if (opts.subRef) opts.subRef(sub);
      b.onclick = () => {
        if (!opts.view) { agentRows.forEach(r => r.classList.remove('active')); b.classList.add('active'); }
        opts.go();
      };
      if (opts.view) toolRows[opts.view] = b;
      else agentRows.push(b);
      list.append(b);
      return b;
    }

    function addGroupLabel(key, group) {
      const g = el('div', 'v11-group-label', T(key)); g.dataset.group = group;
      list.append(g); return g;
    }
    // 组内小节标：多智能体下的「协作管理」「群组」，比组标低一级
    function addSubLabel(key, group) {
      const g = el('div', 'v11-group-label v11-sub-label', T(key)); g.dataset.group = group;
      list.append(g); return g;
    }

    function renderContacts() {
      list.textContent = '';
      agentRows.length = 0;
      // ── 多智能体（Patchat）：对话 + 协作管理 + 群组 ──
      addGroupLabel('多智能体', 'agents');
      // 对话：和管家的对话是第一个实体；副文案放最近一句话（真消息，不是口号）
      addRow({ view: 'panel', avatar: '聊', name: '对话', go: () => switchView('panel'), subRef: n => { chatSubEl = n; } });
      refreshChatSub();
      // 协作管理：智能体一行一个，头像取名字首字，副文案是职责（真实数据）
      addSubLabel('协作管理', 'agents');
      if (!contacts.agents.length) {
        const emptyBtn = el('button', 'v11-empty', T('还没有智能体，点上面的 + 创建一个'));
        emptyBtn.dataset.group = 'agents';
        emptyBtn.onclick = openAgentEditor;
        list.append(emptyBtn);
      } else {
        contacts.agents.forEach(a => {
          addRow({ group: 'agents', avatar: (a.name || '?').slice(0, 1), name: a.name,
            sub: trunc(a.responsibility, 22), go: () => { switchView('panel'); focusChatInput(); } });
        });
      }
      // 群组：有才显示小节，一行一个，副文案是轮次与状态（真实数据）
      if (contacts.chats.length) {
        addSubLabel('群组', 'chats');
        contacts.chats.forEach(c => {
          addRow({ group: 'chats', avatar: '群', name: trunc(c.goal, 20),
            sub: T('第') + c.round + T('轮 · ') + (c.status === 'ended' ? T('已结束') : T('进行中')),
            go: () => { switchView('panel'); openGroupChatById(c.id); } });
        });
      }
      // ── 邮箱智能：基于本体的最新提醒与分析（cmd_connector_insights 真实数据，
      //    JOIN ontology_nodes 按当前空间取已导入的 EML/ICS）──
      // 每类只显示最新一条：有提醒的文件提醒文案优先；同一文件既是分析又有提醒时合并成一行，
      // 不重复占位。没有数据给可点空态直达连接设置，不画假行。
      addGroupLabel('邮箱智能', 'mail');
      renderMailInsights();
      // ── 常用：页面与工具，不再冒充联系人（不置顶；工具头像用灰底，和「人」区分开） ──
      addGroupLabel('常用', 'tools');
      addRow({ group: 'tools', view: 'today', avatar: '今', avatarTool: true, name: '今天',
        go: () => switchView('today'), subRef: n => { todaySubEl = n; } });
      refreshTodaySub();
      addRow({ group: 'tools', view: 'library', avatar: '体', avatarTool: true, name: '我的本体',
        go: () => switchView('library'), subRef: n => { ontoSubEl = n; } });
      refreshOntologySub();
      addRow({ group: 'tools', view: 'cleaner', avatar: '清', avatarTool: true, name: '磁盘清理',
        go: () => window.openCleaner() });
      paintActive();
      applyFilter();
    }

    function openAgentEditor() {
      switchView('settings');
      // 双 rAF：设置视图真正可见后再定位；同视图重复进入时 rAF 也可靠触发滚动。
      // agents-section 藏在 settings-group-ai 折叠组内，折叠状态 scrollIntoView
      // 静默无效（实机复验实锤）——先展开所在折叠组，再滚动定位。
      // 不用 scrollIntoView 一锤定音：b0b4584 实机复验显示落点上方仍残留上一节
      // Agent 标题——改手动对齐最近可滚动祖先，并在异步渲染沉降后再校一次。
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const fold = document.getElementById('settings-group-ai');
        if (fold && !fold.open) fold.open = true;
        alignAgentsSection();
        document.getElementById('agent-name')?.focus({ preventScroll: true });
      }));
      // 沉降校准：设置页异步渲染（智能体模板/列表回填）可能在首次对齐后把目标
      // 上方内容撑高，补一次对齐保证落点稳定停在「智能体管理」顶。视图已切走时
      // 元素 rect 全为 0，delta 为 0，不会误滚。
      setTimeout(alignAgentsSection, 350);
    }
    function alignAgentsSection() {
      const sec = document.getElementById('agents-section');
      if (!sec) return;
      let scroller = null;
      for (let el = sec.parentElement; el; el = el.parentElement) {
        const oy = getComputedStyle(el).overflowY;
        if (oy === 'auto' || oy === 'scroll') { scroller = el; break; }
      }
      if (scroller) {
        // 手动对齐：目标顶边贴齐滚动容器顶边，上一节标题不残留
        scroller.scrollTop += sec.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      } else {
        sec.scrollIntoView({ block: 'start' });
      }
    }
    function focusChatInput() {
      requestAnimationFrame(() => document.getElementById('chat-input')?.focus({ preventScroll: true }));
    }
    function openGroupChatById(id) {
      if (typeof window.openGroupChat === 'function') window.openGroupChat(id);
    }
    // 邮箱智能真实落点：洞察行点击进连接设置（那里能看到数据来源文件夹）；
    // 空态可点同一路径——没有数据就带用户去连，不假装有洞察。
    function openConnectorSettings() {
      switchView('settings');
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.getElementById('settings-group-connect')?.scrollIntoView({ block: 'start' });
      }));
    }
    function addInsightRow(group, avatar, title, sub) {
      addRow({ group, avatar, avatarTool: true, name: title, sub: trunc(sub, 26), go: openConnectorSettings });
    }
    function renderMailInsights() {
      const brief = mailInsights;
      // 后端如实返回 none（没有已入本体的邮件/日历数据）→ 可点空态直达连接设置
      if (!brief || brief.generated_by === 'none' ||
          (!brief.email_reminder && !brief.email_analysis && !brief.calendar_reminder && !brief.calendar_analysis)) {
        const emptyBtn = el('button', 'v11-empty', T('连接邮箱或日历后，这里会显示基于本体的提醒与分析'));
        emptyBtn.dataset.group = 'mail';
        emptyBtn.onclick = openConnectorSettings;
        list.append(emptyBtn);
        return;
      }
      // 生成方式如实标注：AI（模型名）或本机规则兜底，不冒充 AI 分析
      const source = brief.generated_by === 'ai'
        ? (brief.model ? tpl('AI · {m}', { m: brief.model }) : 'AI')
        : T('本机规则（未连 AI）');
      if (brief.email_reminder || brief.email_analysis) {
        addSubLabel('邮箱', 'mail');
        if (brief.email_reminder) addInsightRow('mail', '邮', brief.email_reminder, source);
        if (brief.email_analysis) addInsightRow('mail', '邮', brief.email_analysis, source);
      }
      if (brief.calendar_reminder || brief.calendar_analysis) {
        addSubLabel('日历', 'mail');
        if (brief.calendar_reminder) addInsightRow('mail', '历', brief.calendar_reminder, source);
        if (brief.calendar_analysis) addInsightRow('mail', '历', brief.calendar_analysis, source);
      }
    }

    // 邮箱快捷动作（帮我写邮件/排日程）的真实落点：右栏秘书草稿表单。
    // 右栏收起先展开；折叠组打开、类型选中、光标落到输入框——一键可用，不再三层翻找。
    function openSecretaryDraft(kind) {
      const kindSel = document.getElementById('secretary-kind');
      const fold = kindSel && kindSel.closest('details.panel-fold');
      if (!fold) return;
      if (app.classList.contains('right-collapsed')) setRight(true);
      fold.open = true;
      kindSel.value = kind === 'schedule' ? 'schedule' : 'email';
      fold.scrollIntoView({ block: 'start' });
      document.getElementById('secretary-request')?.focus({ preventScroll: true });
    }

    // 发起群聊快捷动作的真实落点：右栏「几个助手一起商量」的建群表单
    // （目标 + 成员勾选，提交走真实 cmd_start_group_chat，本函数不造群）。
    // 右栏收起先展开；折叠组打开、切到建群视图、光标进目标输入框。
    function openGroupComposerReal() {
      const home = document.getElementById('group-chat-home');
      const fold = home && home.closest('details.panel-fold');
      if (!fold) return;
      if (app.classList.contains('right-collapsed')) setRight(true);
      fold.open = true;
      if (typeof window.openGroupComposer === 'function') window.openGroupComposer();
      document.getElementById('group-goal')?.focus({ preventScroll: true });
    }

    // 副文案一律真实数据：读不到就留空，不编口号
    async function refreshChatSub() {
      if (!chatSubEl) return;
      try {
        const msgs = await invoke('cmd_get_messages');
        const last = Array.isArray(msgs) ? msgs[msgs.length - 1] : null;
        chatSubEl.textContent = last && last.content ? trunc(String(last.content).replace(/\s+/g, ' ').trim(), 24) : '';
      } catch (_) { chatSubEl.textContent = ''; }
    }
    async function refreshTodaySub() {
      if (!todaySubEl) return;
      try {
        const r = await invoke('cmd_get_morning_report');
        const n = Number(r && r.pending_approvals) || 0, m = Number(r && r.running_tasks) || 0;
        todaySubEl.textContent = (n || m) ? tpl('{n} 待拍板 · {m} 进行中', { n, m }) : '';
      } catch (_) { todaySubEl.textContent = ''; }
    }
    async function refreshOntologySub() {
      if (!ontoSubEl) return;
      try {
        const s = await invoke('cmd_ontology_stats');
        const n = Number(s && s.total) || 0;
        ontoSubEl.textContent = n ? tpl('{n} 条资料', { n }) : '';
      } catch (_) { ontoSubEl.textContent = ''; }
    }
    // 邮箱智能数据：后端 cmd_assistant_mail_brief——AI 基于本体里的真实邮件/日历
    // 给提醒与分析；未连 AI 退回本机规则并如实标注；TTL 缓存在后端，前端只管渲染
    async function loadMailBrief() {
      try {
        const brief = await invoke('cmd_assistant_mail_brief');
        if (brief && typeof brief === 'object') Object.assign(mailInsights, brief);
        else mailInsights.generated_by = 'none';
      } catch (_) {
        mailInsights.generated_by = 'none';
        mailInsights.email_reminder = mailInsights.email_analysis = null;
        mailInsights.calendar_reminder = mailInsights.calendar_analysis = null;
      }
      renderContacts();
    }
    loadMailBrief();

    // 智能体/群聊数据变化（设置里保存/删除、群聊开新局）→ 左栏跟着长；
    // 邮箱/日历简报后端有 TTL 缓存，跟着一起刷不会打爆模型
    document.addEventListener('copernicus:contacts-changed', () => { loadContacts(); loadMailBrief(); });
    async function loadContacts() {
      const space = (typeof agentSpace === 'function' ? agentSpace() : 'work');
      try { contacts.agents = (await invoke('cmd_list_smart_agents', { space })) || []; } catch (_) { contacts.agents = []; }
      try { contacts.chats = (await invoke('cmd_list_group_chats', { space })) || []; } catch (_) { contacts.chats = []; }
      renderContacts();
    }
    loadContacts();

    // 搜索接任务全文：placeholder 写着「搜人、智能体、任务」，这轮把「任务」兑现——
    // 命中标题或目标即列出真实任务行（cmd_get_tasks），点击走既有 showTaskResult
    // 证据路径，不造新查看器（真实能力才进入产品界面，哲学⑪）。
    const taskIndex = { tasks: [], loaded: false };
    async function loadSearchTasks() {
      try {
        const ts = await invoke('cmd_get_tasks');
        taskIndex.tasks = Array.isArray(ts) ? ts : [];
      } catch (_) { taskIndex.tasks = []; }
      taskIndex.loaded = true;
      if (search.value.trim()) applyFilter();
    }
    search.addEventListener('focus', loadSearchTasks);
    loadSearchTasks();

    // 搜索接真数据：过滤的就是上面这些真实行；没结果给空态，不再整栏变白板
    search.oninput = applyFilter;
    function applyFilter() {
      const q = search.value.trim().toLowerCase();
      let visible = 0;
      const groupHasVisible = {};
      list.querySelectorAll('.v11-conv,.v11-empty').forEach(r => {
        const hit = !q || r.textContent.toLowerCase().includes(q);
        r.style.display = hit ? '' : 'none';
        if (hit) { visible++; groupHasVisible[r.dataset.group] = true; }
      });
      // 任务全文命中行：动态渲染在列表末尾（真实任务，标题+目标全文匹配）；
      // 没有搜索词就不渲染（不占位）；旧命中行先清掉再重建，不残留。
      list.querySelectorAll('.v11-task-hit,.v11-task-hits-label').forEach(r => r.remove());
      if (q) {
        const hits = taskIndex.tasks
          .filter(t => ((t.title || '') + ' ' + (t.goal || '')).toLowerCase().includes(q))
          .slice(0, 8);
        if (hits.length) {
          const g = el('div', 'v11-group-label v11-task-hits-label', T('任务'));
          g.dataset.group = 'taskhits';
          list.append(g);
          hits.forEach(t => {
            const b = el('button', 'v11-conv v11-task-hit');
            b.dataset.taskId = t.id;
            const main = el('span', 'v11-conv-main');
            main.append(el('span', 'v11-conv-name', trunc(t.title, 24)));
            if (t.goal) main.append(el('span', 'v11-conv-sub', trunc(String(t.goal).replace(/\s+/g, ' ').trim(), 26)));
            b.append(main);
            b.onclick = () => { if (typeof showTaskResult === 'function') showTaskResult(t.id); };
            list.append(b);
            visible++; groupHasVisible.taskhits = true;
          });
        }
      }
      list.querySelectorAll('.v11-group-label').forEach(g => {
        g.style.display = groupHasVisible[g.dataset.group] ? '' : 'none';
      });
      searchEmpty.hidden = !(q && !visible);
      if (!searchEmpty.hidden) searchEmpty.textContent = tpl('没找到「{q}」', { q: search.value.trim() });
    }

    // ── 右栏：动态（审批/任务/晨报/通知/工具），固定贴右、可折叠成竖条 ──
    const rh = el('div', 'v11-rail-head');
    const rt = el('span', null, T('动态')); rt.id = 'v11-right-title';
    const toggle = el('button', 'v11-icon-btn', '›'); toggle.title = T('折叠动态');
    toggle.setAttribute('aria-label', T('折叠动态'));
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

    // 待审批数：角标搬到「等我拍板」标题旁——治理的事在治理的地方说，不借微信红点
    const badge = el('span', 'v11-badge'); badge.id = 'v11-approval-badge';
    const sidebarTitle = sidebar && sidebar.querySelector('.section-title');
    if (sidebarTitle) sidebarTitle.append(badge);
    const approvalList = document.getElementById('approval-list-panel');
    if (approvalList && badge) {
      const sync = () => {
        const n = approvalList.querySelectorAll('[data-ok],button').length;
        badge.textContent = n || '';
        badge.classList.toggle('show', n > 0);
      };
      new MutationObserver(sync).observe(approvalList, { childList: true, subtree: true });
      sync();
    }

    // 折叠组：展开状态记住（copernicus.v11.folds），首次默认展开任务进度与最近做过
    if (sidebar) {
      const foldsKey = 'copernicus.v11.folds';
      const folds = [...sidebar.querySelectorAll('details.panel-fold')];
      let foldState = null;
      try { foldState = JSON.parse(localStorage.getItem(foldsKey) || 'null'); } catch (_) { foldState = null; }
      const defaults = { 3: true, 5: true }; // 任务进度 / 最近做过什么
      folds.forEach((d, i) => {
        d.open = foldState ? !!foldState[i] : !!defaults[i];
        d.addEventListener('toggle', () => {
          try {
            const cur = JSON.parse(localStorage.getItem(foldsKey) || '{}');
            cur[i] = d.open; localStorage.setItem(foldsKey, JSON.stringify(cur));
          } catch (_) {}
        });
      });
    }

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

    // openCleaner 改走中间清理屏（顶栏/dock/左栏常用同一入口）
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

    // 双外壳退役：设置里「全屏工作台」卡片藏掉——v11 就是全屏外壳，不再给旧壳留门
    const fsCard = document.getElementById('card-fullscreen');
    if (fsCard) fsCard.style.display = 'none';

    // 选中态跟随中间视图；fullscreen 一律落对话（旧工作台不再可达）
    const origSwitch = window.switchView;
    window.switchView = function (v) {
      if (v === 'fullscreen') v = 'panel';
      origSwitch(v);
      if (v === 'cleaner') { if (typeof loadCleanerStatus === 'function') loadCleanerStatus(); refreshOverview(); }
      paintActive(v);
    };
    function paintActive(forced) {
      const cur = document.querySelector('#v11-center > .view.active');
      const v = forced || (cur && cur.id.startsWith('view-') ? cur.id.slice(5) : null);
      Object.entries(toolRows).forEach(([id, r]) => r.classList.toggle('active', id === v));
    }

    // 对话副文案跟随最新一条消息（真摘要，不编话术）
    const chatBox = document.getElementById('chat-messages');
    if (chatBox) new MutationObserver(refreshChatSub).observe(chatBox, { childList: true, subtree: true, characterData: true });

    // 外壳静态标签切语言即时换：动态行整体重渲染（数据仍在，标签跟语言走）
    const relabelShell = () => {
      lt.textContent = T('通讯');
      plus.title = T('新建智能体'); plus.setAttribute('aria-label', T('新建智能体'));
      search.placeholder = T('搜人、智能体、任务…');
      renderContacts();
      rt.textContent = T('动态');
      toggle.title = T('折叠动态'); toggle.setAttribute('aria-label', T('折叠动态'));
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
      coreScreens.forEach(s => { try { if (s.ctl && s.ctl.destroy) s.ctl.destroy(); } catch (_) {} s.ctl = null; });
      mountCore();
    });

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
        opts: { ...coreOpts, onOpenCleaner: () => window.openCleaner(), onConnectModel: () => switchView('settings'),
                onOpenSecretary: openSecretaryDraft, onOpenGroupComposer: openGroupComposerReal }, ctl: null },
    ];
    const mountCore = () => coreScreens.forEach(s => {
      try { if (s.mod() && s.host) s.ctl = s.mod().mount(s.host, s.opts); } catch (_) { s.ctl = null; }
    });
    mountCore();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
