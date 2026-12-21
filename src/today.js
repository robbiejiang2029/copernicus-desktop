const dayInput = document.getElementById('day-input');
const dayItems = document.getElementById('day-items');
const drafts = new Map();
let draftSpace;
let todayRequest = 0;
const progressDialog = document.getElementById('progress-dialog');
const projectSelect = document.getElementById('progress-project');
const projectName = document.getElementById('progress-name');
const projectResult = document.getElementById('progress-result');
const projectNext = document.getElementById('progress-next');
const progressList = document.getElementById('progress-list');
let progressEntries = [];
let editorVersion = 0;

async function editProgress(selectedId = '') {
  const version = ++editorVersion;
  try {
    const projects = await invoke('cmd_list_ontology', {kind:'project'});
    if (version !== editorVersion) return;
    projectSelect.replaceChildren(new Option(uiText('新建项目'),''));
    const known = new Map(progressEntries.map(item => [item.id,item.label]));
    for (const item of projects) {
      if (item.space === draftSpace) known.set(item.id,item.label);
    }
    for (const [id,label] of known) projectSelect.add(new Option(label,id));
    projectSelect.value = selectedId;
    projectSelect.onchange();
    progressDialog.showModal();
    (selectedId ? projectNext : projectName).focus();
  } catch (error) { showToast(uiText('打开项目失败：') + humanError(error)); }
}

projectSelect.onchange = () => {
  const entry = progressEntries.find(item => item.id === projectSelect.value);
  projectName.hidden = !!projectSelect.value;
  projectName.required = !projectName.hidden;
  projectName.value = '';
  projectResult.value = entry?.result || '';
  projectNext.value = entry?.next_step || '';
  document.getElementById('progress-error').textContent = '';
};

document.getElementById('progress-form').onsubmit = async event => {
  event.preventDefault();
  const version = editorVersion;
  const update = {
    id: projectSelect.value || null, space: draftSpace,
    label: projectSelect.value ? projectSelect.selectedOptions[0].text : projectName.value,
    result: projectResult.value, next_step: projectNext.value
  };
  event.submitter.disabled = true;
  try {
    await invoke('cmd_save_project_progress', {update});
    if (version !== editorVersion) return;
    progressDialog.close();
    await refreshToday();
    showToast(uiText('已保存项目进度'));
  } catch (error) {
    if (version === editorVersion) document.getElementById('progress-error').textContent = humanError(error);
  } finally { event.submitter.disabled = false; }
};

function renderProgress(entries) {
  progressEntries = entries;
  progressList.replaceChildren();
  for (const item of entries.slice(0,3)) {
    const card = document.createElement('article');
    const heading = document.createElement('h3');
    heading.textContent = item.label;
    const result = document.createElement('p');
    result.textContent = item.result;
    const next = document.createElement('strong');
    next.textContent = uiText('下一步 · ') + item.next_step;
    const actions = document.createElement('div');
    actions.className = 'row';
    function action(label, onClick, primary = false) {
      const button = document.createElement('button');
      button.className = primary ? 'btn btn-primary' : 'btn';
      button.textContent = label;
      button.onclick = onClick;
      actions.append(button);
    }
    action(uiText('继续 →'), () => {
      const parts = [uiText('继续「') + item.label + '」'];
      if (item.result) parts.push(uiText('已完成：') + item.result);
      parts.push(uiText('下一步：') + item.next_step);
      const prompt = parts.join('\n');
      if (!dayInput.value.includes(prompt)) dayInput.value = [dayInput.value,prompt].filter(Boolean).join('\n');
      dayInput.focus();
      dayInput.scrollIntoView({block:'center'});
    }, true);
    action(uiText('更新进度'), () => editProgress(item.id));
    action(item.updated_files ? item.updated_files + uiText(' 份资料重新索引') : uiText('查看来源'), async () => {
      const version = todayRequest;
      switchView('library');
      await filterOntology('project');
      if (currentView !== 'library' || version !== todayRequest) return;
      await showOntologyEvidence(item.id);
      if (currentView === 'library') document.getElementById('ontology-evidence').scrollIntoView({block:'center'});
    });
    const time = document.createElement('time');
    time.textContent = new Date(item.saved_at).toLocaleString(document.documentElement?.lang || 'zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    actions.append(time);
    card.append(heading,result,next,actions);
    progressList.append(card);
  }
}

function changeDraftSpace(mode) {
  const space = mode === 'life' ? 'life' : 'work';
  if (space !== draftSpace) {
    editorVersion++;
    todayRequest++;
    if (progressDialog.open) progressDialog.close();
    renderProgress([]);
    for (const id of ['day-input', 'chat-input', 'fs-chat-input']) {
      const field = document.getElementById(id);
      if (draftSpace) drafts.set(draftSpace + id, field.value);
      field.value = drafts.get(space + id) || '';
    }
    draftSpace = space;
  }
  dayInput.placeholder = {
    life: uiText('今天有哪些事需要我记住？'),
    work: uiText('说说你想做的事，或接着上次的工作…'),
    coding: uiText('想实现什么功能？也可以贴一段报错…'),
    video: uiText('描述你想做的视频，或贴一段旁白…')
  }[mode];
  const inspectCode = document.getElementById('inspect-code-project');
  if (inspectCode) inspectCode.hidden = mode !== 'coding';
  const codeReport = document.getElementById('code-project-report');
  if (codeReport && mode !== 'coding') codeReport.hidden = true;
}

function openLibrary(section) {
  switchView('library');
  const sources = section === 'sources';
  if (!sources) filterOntology(section);
  const fold = document.getElementById('sources-fold');
  if (fold) fold.open = true;
  document.getElementById(sources ? 'sources' : 'knowledge').scrollIntoView({block:'start'});
  if (sources) document.getElementById('index-path').focus({preventScroll:true});
}

function dayRow(label, title, action, open) {
  const button = document.createElement('button');
  for (const [tag, text] of [['span',label], ['strong',title], ['small',action + '  →']]) {
    const part = document.createElement(tag);
    part.textContent = text;
    button.append(part);
  }
  button.title = title;
  button.onclick = open;
  dayItems.append(button);
}

// Today 引导区：下半屏不再空白。四张卡全部读真实数据；读不到/为零就诚实说空状态，不编造、不冒充已连接。
const guideIcons = {
  approvals: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg>',
  connect: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  cleaner: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>',
  folder: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'
};
function guideCard(icon, title, body, actionLabel, onClick) {
  const card = document.createElement('article');
  card.className = 'guide-card';
  const head = document.createElement('div');
  head.className = 'guide-head';
  head.innerHTML = guideIcons[icon];
  const h = document.createElement('h3');
  h.textContent = title;
  head.append(h);
  const p = document.createElement('p');
  p.textContent = body;
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.textContent = actionLabel;
  btn.onclick = onClick;
  card.append(head, p, btn);
  return card;
}
function renderGuide({ approvals, connectors, cleanerCount, failed = {} }) {
  // 失败态不冒充空状态（界面六轮 T2）：读不到就说读不到+给重试，
  // 不能告诉已连接的用户「还没连接」、有待拍板却显示「没有」。
  const failBody = () => uiText('暂时读不到，不代表没有。点重试再看。');
  const guide = document.getElementById('day-guide');
  if (!guide) return;
  guide.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = uiText('从这里接着做');
  const grid = document.createElement('div');
  grid.className = 'guide-grid';
  grid.append(
    guideCard('approvals', uiText('待你拍板'),
      failed.approvals ? failBody() : approvals > 0 ? approvals + ' ' + uiText('项等你决定') : uiText('没有待拍板事项'),
      failed.approvals ? uiText('重试') : uiText('去看看'), failed.approvals ? refreshToday : () => {
        switchView('panel');
        loadApprovals();
        document.getElementById('approval-list-panel')?.scrollIntoView({block:'nearest'});
      }),
    guideCard('connect', uiText('连接邮箱和日历'),
      failed.connectors ? failBody() : connectors > 0 ? connectors + ' ' + uiText('个连接已配置') : uiText('还没有连接邮箱和日历'),
      failed.connectors ? uiText('重试') : uiText('去连接'), failed.connectors ? refreshToday : () => {
        switchView('settings');
        const group = document.getElementById('settings-group-connect');
        if (group) group.open = true;
        document.getElementById('connector-preset-catalog')?.scrollIntoView({block:'center'});
      }),
    guideCard('cleaner', uiText('AI 智能清理 Agent 产生的垃圾'),
      failed.cleaner ? failBody() : cleanerCount > 0 ? cleanerCount + ' ' + uiText('项候选等你确认') : uiText('还没有扫描结果，先扫一遍看看'),
      failed.cleaner ? uiText('重试') : uiText('去清理'), failed.cleaner ? refreshToday : () => {
        switchView('settings');
        const group = document.getElementById('settings-group-privacy');
        if (group) group.open = true;
        document.getElementById('cleaner-section')?.scrollIntoView({block:'center'});
      }),
    guideCard('folder', uiText('连接文件夹建本体'),
      uiText('选一个文件夹，哥白尼在本机整理成你的本体'),
      uiText('去连接文件夹'), () => openLibrary('sources'))
  );
  guide.append(heading, grid);
}

async function refreshToday() {
  const mode = workMode; // 全局变量（顶栏场景下拉已删除，见 55888cb）
  changeDraftSpace(mode);
  const request = ++todayRequest;
  dayItems.replaceChildren();
  renderSky();
  const [messages, tasks, approvals, progress, carryover, nightly, connectors, cleaner] = await Promise.allSettled([
    invoke('cmd_get_messages'), invoke('cmd_get_tasks'), invoke('cmd_get_pending_approvals'),
    invoke('cmd_project_progress'), invoke('cmd_get_day_carryover'), invoke('cmd_get_nightly_status'),
    invoke('cmd_list_connector_configs'), invoke('cmd_list_cleaner_candidates')
  ]);
  if (request !== todayRequest || mode !== workMode) return;
  renderProgress(progress.value || []);
  const cleanerItems = cleaner.value?.items || cleaner.value || [];
  renderGuide({
    approvals: approvals.value?.length || 0,
    connectors: connectors.value?.length || 0,
    cleanerCount: Array.isArray(cleanerItems) ? cleanerItems.length : 0,
    failed: {
      approvals: approvals.status === 'rejected',
      connectors: connectors.status === 'rejected',
      cleaner: cleaner.status === 'rejected'
    }
  });
  // 连接引导：还没有任何连接器时，今天页给出唯一的入口（哲学⑧：不用去设置页里翻）
  if (connectors.status === 'fulfilled' && !(connectors.value || []).length) {
    dayRow(uiText('连接'), uiText('把日历、邮箱接入哥白尼，成果进对话与本体'), uiText('去连接'), () => {
      switchView('settings');
      const group = document.getElementById('settings-group-connect');
      if (group) group.open = true;
      document.getElementById('connector-preset-catalog')?.scrollIntoView({block:'center'});
    });
  }
  // 跨天续做（V3.0 路线图承诺）：昨天开始前未完成的任务，专门入口 + 一次确认后恢复（恢复属副作用，哲学⑥）
  const carry = carryover.value || [];
  if (carry.length) {
    const head = document.createElement('p');
    head.style.cssText = 'font-size:12px;font-weight:700;margin:6px 0 2px;color:var(--muted)';
    head.textContent = uiText('之前没做完的事') + `（${carry.length}）`;
    dayItems.append(head);
    for (const task of carry.slice(0, 3)) {
      const label = task.paused ? uiText('暂停中') : taskLabel(task.status);
      const button = document.createElement('button');
      for (const [tag, text] of [['span', label], ['strong', task.title], ['small', uiText('继续') + '  →']]) {
        const part = document.createElement(tag);
        part.textContent = text;
        button.append(part);
      }
      button.title = task.title;
      button.onclick = async () => {
        if (!confirm(uiText('恢复后任务将按原指令继续执行。继续？'))) return;
        try {
          await invoke('cmd_resume_task', { id: task.id });
          showToast(uiText('任务已恢复，原指令不变'));
          await refreshToday();
        } catch (error) {
          showToast(uiText('恢复失败：') + humanError(error));
        }
      };
      dayItems.append(button);
    }
  }
  // 夜间发现：夜间整理产生了待处理的本体建议
  if (nightly.value?.open_suggestions > 0) {
    dayRow(uiText('夜间发现'), nightly.value.open_suggestions + uiText(' 条本体整理建议'), uiText('查看'), () => {
      switchView('library');
      const fold = document.getElementById('nightly-suggestions-fold');
      if (fold) fold.open = true;
      document.getElementById('nightly-suggestions-fold')?.scrollIntoView({block:'center'});
    });
  }
  if (approvals.value?.length) {
    dayRow(uiText('待确认'), approvals.value.length + uiText(' 项操作等待你决定'), uiText('查看'), () => {
      switchView('panel');
      loadApprovals();
      document.getElementById('approval-list-panel').scrollIntoView({block:'nearest'});
    });
  }
  const last = messages.value?.slice().reverse().find(m => m.role === 'user');
  if (last) dayRow(uiText('上次对话'), last.content, uiText('继续对话'), () => {
    switchView('panel');
    const chat = document.getElementById('chat-messages');
    chat.scrollTop = chat.scrollHeight;
    document.getElementById('chat-input').focus();
  });
  for (const task of (tasks.value || []).slice(0, 3 - dayItems.childElementCount)) {
    dayRow(taskLabel(task.status), task.title, uiText('查看任务'), () => showTaskResult(task.id));
  }
  if ([messages,tasks,approvals,progress,carryover,nightly,connectors,cleaner].some(item => item.status === 'rejected')) {
    dayRow(uiText('加载失败'), uiText('部分记录暂时无法读取'), uiText('重试'), refreshToday);
  } else if (!dayItems.childElementCount && !progressEntries.length) {
    const example = {
      work:uiText('把下面的会议记录整理成决定、负责人和截止时间：'),
      life:uiText('帮我安排一个轻松的周末，出发地是'),
      coding:uiText('帮我分析这个错误，先给出最小复现步骤：'),
      video:uiText('把下面的文案拆成 30 秒短片分镜，标出每个镜头的时长：')
    }[mode];
    dayRow(uiText('试一试'), example, uiText('填写内容'), () => {
      dayInput.value += (dayInput.value ? '\n' : '') + example;
      dayInput.focus();
    });
  }
}

const compose = document.getElementById('day-compose');
compose.onsubmit = event => {
  event.preventDefault();
  if (!dayInput.value.trim()) return dayInput.focus();
  switchView('panel');
  sendChat('day-input', 'chat-messages');
  document.getElementById('chat-input').focus();
};
dayInput.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    compose.requestSubmit();
  }
};

function renderSky() {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 5 ? uiText('夜深了') : hour < 11 ? uiText('早上好') : hour < 14 ? uiText('中午好') : hour < 18 ? uiText('下午好') : uiText('晚上好');
  document.getElementById('day-greeting').textContent = greeting + uiText('，从哪里开始？');
  document.getElementById('day-date').textContent = now.toLocaleDateString(document.documentElement?.lang || 'zh-CN',{month:'long',day:'numeric',weekday:'long'});
}
setInterval(renderSky,60000);

globalThis.addEventListener?.('languagechange-ui', () => {
  const mode = workMode;
  changeDraftSpace(mode);
  if (currentView === 'today') refreshToday();
  if (projectSelect.options.length && !projectSelect.options[0].value) projectSelect.options[0].text = uiText('新建项目');
});
