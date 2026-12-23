const locales = ['zh-CN','zh-TW','en','ja','ko','de','fr','es'];
const localeNames = ['简体中文','繁體中文','English','日本語','한국어','Deutsch','Français','Español'];
const rootElement = document.documentElement;
function uiText(key) {
  const column = locales.indexOf(rootElement.lang) - 1;
  // 精确键优先：带前导空格的片段键（如 ' 次 · 未设上限'）trim 后查不到会漏译（六轮截图抓到）
  const exact = translations[key]?.[column];
  if (exact) return exact;
  const value = translations[key.trim()]?.[column];
  return value ? key.replace(key.trim(), () => value) : key;
}

// 错误说人话（界面六轮 C3/L4）：原始报错（Rust/网络/Error: mock）不直接上屏，
// 按类型映射成「发生了什么 + 下一步怎么办」；后端已写好的人话中文原样保留；
// 原始信息进 console 供报障，不丢。
function humanError(error) {
  const raw = String((error && error.message) || error || '').trim();
  if (raw) console.error('[copernicus]', raw);
  const rules = [
    [/还没连接 AI 模型|no model connected|model not connected/i,
     '还没连接 AI 模型。先连接一个模型，再继续。'],
    [/\b429\b|rate limit|quota|额度|限流|too many requests/i,
     '用得太频繁或额度用完了。等一会儿再试，或去设置里看看额度。'],
    [/already running|正在运行|已在执行|in progress/i,
     '这件事已经在做了，不用重复点。等它做完再看。'],
    [/cancelled|canceled|已取消|被取消/i,
     '已经取消了，没有继续执行。'],
    [/model.*(not found|not downloaded|missing)|模型不存在|没有这个模型|模型未下载/i,
     '本机 AI 还没准备好。等它启动完再试，或去设置里连接云端模型。'],
    [/mock|__TAURI__|invoke|后端未就绪|后端通道不可用|后端命令不可用|not ready/i,
     '本机后端还没就绪。稍等几秒再试；一直这样就重启哥白尼。'],
    [/permission denied|unauthorized|forbidden|\b401\b|\b403\b|没有权限|无权限|未授权/i,
     '没有权限做这件事。可以去设置里检查授权，授权后再试。'],
    [/no space|disk full|空间不足|磁盘已满/i,
     '磁盘空间不够了。先清理一些空间，再试一次。'],
    [/resource busy|being used|locked|占用|锁定/i,
     '文件正被别的程序占用。关掉占用它的程序，再试一次。'],
    [/already exists|已存在/i,
     '已经有同名的了，换个名字或先处理已有的。'],
    [/not found|no such file|enoent|不存在|找不到/i,
     '找不到要用的文件或记录，可能已被移动或删除。刷新一下再试。'],
    [/network|fetch|timeout|timed out|econn|connection|连接失败|连接被|无法连接|11434|ollama/i,
     '没连上需要的服务。检查网络，或确认本机 AI 已启动，再试一次。'],
    [/invalid|parse|格式|解析失败/i,
     '这份内容格式不对，换一份或检查后再试。'],
  ];
  for (const [pattern, key] of rules) if (pattern.test(raw)) return uiText(key);
  // 后端已写好的人话（短中文、无技术痕迹）原样给用户，不二次加工。
  if (/[\u4e00-\u9fff]/.test(raw) && raw.length <= 90 &&
      !/Error:|panic|\.rs:\d|:\d+:\d+|[A-Za-z]:\\|\/(usr|home|Users)\//.test(raw)) return raw;
  return uiText('这一步没成功，稍后再试一次。');
}
window.humanError = humanError;

function setAppearance() {
  const theme = localStorage.getItem('copernicus.theme') === 'silver' ? 'silver' : 'mint';
  rootElement.dataset.theme = theme;
  document.querySelectorAll('[data-choice]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.choice === theme));
  });
}
function chooseTheme(theme) {
  localStorage.setItem('copernicus.theme', theme);
  setAppearance();
}
setAppearance();
const staticLabels = [];
function detectSystemLanguage() {
  // 未配置时跟随系统语言，用户不用手动找设置（哲学⑧：能配置好的默认配置好）。
  const raw = (navigator.languages && navigator.languages[0]) || navigator.language || '';
  const tag = String(raw).toLowerCase();
  if (!tag) return 'zh-CN';
  if (tag.startsWith('zh')) return /tw|hk|mo|hant/.test(tag) ? 'zh-TW' : 'zh-CN';
  const base = tag.split('-')[0];
  return locales.includes(base) ? base : 'zh-CN';
}
function setLanguage() {
  const stored = localStorage.getItem('copernicus.language');
  rootElement.lang = locales.includes(stored) ? stored : detectSystemLanguage();
  for (const update of staticLabels) update();
  for (const select of document.querySelectorAll('#language,#settings-language')) select.value = rootElement.lang;
  window.dispatchEvent(new Event('languagechange-ui'));
}
setLanguage();
window.addEventListener('storage', event => {
  if (event.key === 'copernicus.theme') setAppearance();
  if (event.key === 'copernicus.language') setLanguage();
});
document.addEventListener('DOMContentLoaded', () => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const key = node.data.trim();
    if (!Object.hasOwn(translations,key) || node.parentElement.closest('script,textarea,output,#day-items,#progress-list,#chat-messages,#fs-chat-messages,#cloud-list,#default-model,#progress-project,#ontology-browser,#indexed-roots,#task-modal-body')) continue;
    const source = node.data;
    staticLabels.push(() => { node.data = source.replace(key, () => uiText(key)); });
  }
  for (const el of document.querySelectorAll('[placeholder],[title],[aria-label]')) {
    for (const attr of ['placeholder','title','aria-label']) {
      const key = el.getAttribute(attr);
      if (key && Object.hasOwn(translations,key)) staticLabels.push(() => el.setAttribute(attr,uiText(key)));
    }
  }
  for (const select of document.querySelectorAll('#language,#settings-language')) {
    locales.forEach((code,i) => select.add(new Option(localeNames[i],code)));
    select.onchange = () => {
      localStorage.setItem('copernicus.language', select.value);
      setLanguage();
    };
  }
  document.getElementById('theme-flip')?.addEventListener('click', () =>
    chooseTheme(rootElement.dataset.theme === 'mint' ? 'silver' : 'mint'));
  document.querySelectorAll('[data-choice]').forEach(button => {
    button.onclick = () => chooseTheme(button.dataset.choice);
  });
  setAppearance();
  setLanguage();
});

// 版本号显示（2026-12-22 robbie：界面中间加版本号）：顶栏正中徽标 +
// 设置页脚，数值都从后端打包元数据读（cmd_get_app_version），前端不写死；
// 读不到就不显示，绝不冒充一个版本号。index.html 太大走 API 补丁不便，
// 徽标由这里创建、样式在 design-system 样式表。
document.addEventListener('DOMContentLoaded', async () => {
  const topbar = document.getElementById('topbar');
  if (!topbar) return;
  const badge = document.createElement('span');
  badge.id = 'app-version';
  badge.hidden = true;
  topbar.append(badge);
  let version = '';
  try {
    version = await window.__TAURI__.core.invoke('cmd_get_app_version');
  } catch (_) { return; }
  if (!version) return;
  const label = () => {
    badge.textContent = 'v' + version;
    badge.title = uiText('当前版本 v') + version;
    badge.setAttribute('aria-label', uiText('当前版本 v') + version);
  };
  label();
  badge.hidden = false;
  // 设置「关于」里的版本号：中文原文与各语言译文里都写着一个旧版本号，
  // 一律换成后端真实版本；切语言后静态文案会重置，所以每次切语言再换一遍
  // （界面八轮：此前只换中文 0.6.0，切回中文或看英文都会显示错版本）。
  const applyAbout = () => {
    document.querySelectorAll('p').forEach(el => {
      if (/Copernicus \d+\.\d+\.\d+/.test(el.textContent)) {
        el.textContent = el.textContent.replace(/Copernicus \d+\.\d+\.\d+/, 'Copernicus ' + version);
      }
    });
  };
  applyAbout();
  window.addEventListener('languagechange-ui', () => { label(); applyAbout(); });
});

// Block5 loader (index.html too large to patch via API)
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='block5.css';document.head.append(l);const j=document.createElement('script');j.src='block5.js';document.body.append(j);});
// Block6 loader
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='block6.css';document.head.append(l);const j=document.createElement('script');j.src='block6.js';document.body.append(j);});
// Block7 loader
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='block7.css';document.head.append(l);const j=document.createElement('script');j.src='block7.js';document.body.append(j);});

// Block8 loader
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='block8.css';document.head.append(l);const j=document.createElement('script');j.src='block8.js';document.body.append(j);});
// token 计量层 + 连接器 OAuth 骨架（2026-12-22）：token-meter 供预算面板用；
// connector-oauth 只是规格骨架库，四家连接器尚未接通，不挂假入口。
['token-meter','connector-oauth'].forEach(n=>document.addEventListener('DOMContentLoaded',()=>{const j=document.createElement('script');j.src=n+'.js';document.body.append(j);}));
// Block9 loaders: remote / sandbox / budget
['block9-remote','block9-sandbox','block9-budget'].forEach(n=>document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href=n+'.css';document.head.append(l);const j=document.createElement('script');j.src=n+'.js';document.body.append(j);}));
// 本体导出导入+职业模板 loader
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='ontology-port.css';document.head.append(l);const j=document.createElement('script');j.src='ontology-port.js';document.body.append(j);});
// 手机同步口最小版 loader（导入分享包/导出分享文件，诚实标注非实时同步）
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='mobile-sync.css';document.head.append(l);const j=document.createElement('script');j.src='mobile-sync.js';document.body.append(j);});
// UI overlap fix loader (settings/library)
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='ui-fix.css';document.head.append(l);});
// 设计系统 v1 最后加载：统一间距/字号/圆角/按钮层级（2026-12-21 UX 统一提升）
document.addEventListener('DOMContentLoaded',()=>{const l=document.createElement('link');l.rel='stylesheet';l.href='design-system.css';document.head.append(l);});

// 全界面审计+第四轮：全部悬浮入口收进底部居中 dock，不再竖排/屏外压住各页内容
document.addEventListener('DOMContentLoaded', () => {
  const dock = document.createElement('nav');
  dock.id = 'fab-dock';
  const dockLabel = () => dock.setAttribute('aria-label', uiText('快捷入口'));
  dockLabel();
  window.addEventListener('languagechange-ui', dockLabel);
  document.body.append(dock);
  // AI 清理升一级入口（界面七轮）：dock 首位主按钮，直达清理区，
  // 不再埋在设置折叠组深处；顶栏 pill-cleaner 是同一入口的另一处。
  const cleanerBtn = document.createElement('button');
  cleanerBtn.id = 'cleaner-fab';
  cleanerBtn.className = 'dock-primary';
  cleanerBtn.onclick = () => { if (typeof openCleaner === 'function') openCleaner(); };
  dock.append(cleanerBtn);
  // dock 精简分组（傻瓜化 P0）：10 颗平铺看花眼。常看的 5 颗留一排
  // （AI 清理/认识我/等我拍板/夜里整理/帮我发消息），不常用的 5 颗
  // （任务隔离/用量花费/其他设备/导出备份/手机文件）收进「更多」展开的第二排，
  // 入口一个不少、只是默认不占地方。按钮仍是 dock 子元素，原点击与本地化不变。
  const moreBtn = document.createElement('button');
  moreBtn.id = 'dock-more';
  moreBtn.setAttribute('aria-expanded', 'false');
  const groupLabel = document.createElement('div');
  groupLabel.className = 'dock-group-label';
  groupLabel.setAttribute('aria-hidden', 'true');
  const setExpanded = expanded => {
    dock.classList.toggle('dock-expanded', expanded);
    moreBtn.setAttribute('aria-expanded', String(expanded));
    relabel();
    requestAnimationFrame(measure);
  };
  moreBtn.onclick = () => setExpanded(!dock.classList.contains('dock-expanded'));
  document.addEventListener('click', event => {
    if (dock.classList.contains('dock-expanded') && !dock.contains(event.target)) setExpanded(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dock.classList.contains('dock-expanded')) {
      setExpanded(false);
      moreBtn.focus();
    }
  });
  // dock 入口文案跟随界面语言（各模块动态创建，静态翻译 walker 扫不到，这里集中本地化）
  const dockKeys = { 'b6-fab': '等我拍板', 'b7-fab': '夜里整理' };
  const relabel = () => {
    moreBtn.textContent = uiText(dock.classList.contains('dock-expanded') ? '收起' : '更多');
    groupLabel.textContent = uiText('不常用的都在这儿');
    cleanerBtn.textContent = uiText('AI 清理');
    cleanerBtn.title = uiText('AI 智能清理 Agent 产生的垃圾');
    cleanerBtn.setAttribute('aria-label', uiText('AI 智能清理 Agent 产生的垃圾'));
    for (const [id, key] of Object.entries(dockKeys)) {
      const b = document.getElementById(id);
      if (b) b.textContent = uiText(key);
    }
    const b5 = document.getElementById('b5-fab');
    if (b5) {
      if (!b5.dataset.variant) {
        b5.dataset.variant = /先认识我|先認識我|know me first|まず私|먼저 나|zuerst kennenlernen|d’abord à me|Conóceme primero/i.test(b5.textContent) ? 'first' : 'normal';
      }
      b5.textContent = uiText(b5.dataset.variant === 'first' ? '先认识我' : '认识我');
    }
  };
  window.addEventListener('languagechange-ui', relabel);
  const move = () => {
    const primary = ['b5-fab','b6-fab','b7-fab','b8-fab'];
    const secondary = ['b9s-fab','b9-fab','b9r-fab','op-fab','ms-fab'];
    [...primary, ...secondary].forEach(id => {
      const b = document.getElementById(id);
      if (b && b.parentElement !== dock) dock.append(b);
    });
    for (const id of secondary) {
      const b = document.getElementById(id);
      if (!b) continue;
      b.classList.add('dock-secondary');
      // 点开某个不常用入口后 dock 收回一排，不挡它打开的面板
      if (!b.dataset.dockCollapse) {
        b.dataset.dockCollapse = '1';
        b.addEventListener('click', () => setExpanded(false));
      }
    }
    if (dock.firstElementChild !== cleanerBtn) dock.prepend(cleanerBtn);
    // 顺序固定：常用一排 + 更多 + 分组标签 + 不常用一排（键盘顺序与视觉一致）；
    // 顺序已对就不动 DOM，免得轮询重排打断点击。
    const desired = [cleanerBtn,
      ...primary.map(id => document.getElementById(id)).filter(Boolean),
      moreBtn, groupLabel,
      ...secondary.map(id => document.getElementById(id)).filter(Boolean)];
    const current = [...dock.children];
    if (current.length !== desired.length || desired.some((el, i) => current[i] !== el)) {
      desired.forEach(el => dock.append(el));
    }
    relabel();
  };
  // dock 实测高度写进 CSS 变量（界面六轮 G1）：英文/窄屏 dock 变高时，
  // 各页底部留白跟着实测走，不再靠写死 124/148px 猜。
  const measure = () => {
    const h = dock.getBoundingClientRect().height;
    if (h > 0) document.documentElement.style.setProperty('--dock-h', Math.ceil(h) + 'px');
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(dock);
  window.addEventListener('resize', measure);
  window.addEventListener('languagechange-ui', () => requestAnimationFrame(measure));
  move(); measure();
  const timer = setInterval(() => { move(); measure(); if (dock.children.length >= 10 && dock.querySelectorAll('.dock-secondary').length >= 5) clearInterval(timer); }, 300);
  setTimeout(() => { clearInterval(timer); measure(); }, 10000);
});
