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
