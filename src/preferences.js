const locales = ['zh-CN','zh-TW','en','ja','ko','de','fr','es'];
const localeNames = ['简体中文','繁體中文','English','日本語','한국어','Deutsch','Français','Español'];
const rootElement = document.documentElement;
function uiText(key) {
  const column = locales.indexOf(rootElement.lang) - 1;
  const value = translations[key.trim()]?.[column];
  return value ? key.replace(key.trim(), () => value) : key;
}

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

// Footer version follows the release version (index.html is too large to patch via API).
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('p').forEach(el => {
    if (el.textContent.includes('Copernicus 0.6.0')) {
      el.textContent = el.textContent.replace('Copernicus 0.6.0', 'Copernicus 0.6.1');
    }
  });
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
  // dock 三入口文案跟随界面语言（block5/6/7 动态创建，静态翻译 walker 扫不到，这里集中本地化）
  const dockKeys = { 'b6-fab': '审批箱 · 任务区', 'b7-fab': '夜间沉淀 · 成长' };
  const relabel = () => {
    for (const [id, key] of Object.entries(dockKeys)) {
      const b = document.getElementById(id);
      if (b) b.textContent = uiText(key);
    }
    const b5 = document.getElementById('b5-fab');
    if (b5) {
      if (!b5.dataset.variant) {
        b5.dataset.variant = /零配置|零設定|zero setup|設定なし|설정 없이|Ohne Einrichtung|sans réglage|sin configurar/i.test(b5.textContent) ? 'first' : 'normal';
      }
      b5.textContent = uiText(b5.dataset.variant === 'first' ? '零配置开始 · 认识我' : '认识我 · 清理看板');
    }
  };
  window.addEventListener('languagechange-ui', relabel);
  const move = () => {
    ['b5-fab','b6-fab','b7-fab','b8-fab','b9s-fab','b9-fab','b9r-fab','op-fab','ms-fab'].forEach(id => {
      const b = document.getElementById(id);
      if (b && b.parentElement !== dock) dock.append(b);
    });
    relabel();
  };
  move();
  const timer = setInterval(() => { move(); if (dock.children.length >= 9) clearInterval(timer); }, 300);
  setTimeout(() => clearInterval(timer), 10000);
});
