// 傻瓜化 P1 回归：原生弹窗清零、页内确认、点选/粘贴一段码、发送/派活人话解释。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = rel => fs.readFileSync(`${__dirname}/${rel}`, 'utf8');
const html = read('src/index.html');

// 1. 静态：src 里不再有原生 prompt/confirm 调用（confirmInPage/askInPage 不算）。
for (const rel of ['src/index.html', 'src/block5.js', 'src/block6.js', 'src/cloud.js',
                   'src/today.js', 'src/foolproof.js']) {
  assert(!/\b(prompt|confirm)\s*\(/.test(read(rel)), `${rel} 仍有原生弹窗调用`);
}
// 9 处手输 prompt 全部改走 askInPage（合并目标有点选+粘贴两个分支），
// 28 处 confirm 全部改走 confirmInPage。
const count = (rel, needle) => read(rel).split(needle).length - 1;
assert.equal(count('src/index.html', 'askInPage(') + count('src/block6.js', 'askInPage('), 10);
assert.equal(['src/index.html', 'src/block5.js', 'src/block6.js', 'src/cloud.js', 'src/today.js']
  .reduce((n, rel) => n + count(rel, 'confirmInPage('), 0), 28);
// 白名单参数与合并目标是点选、授权目录是点选文件夹，不是换个框继续手输。
assert(html.includes("choices: [{ value: '', label: uiText('不带参数，直接运行') }]"), '白名单参数应点选');
assert(html.includes("invoke('cmd_pick_index_directory')"), '授权目录应点选文件夹');
assert(html.includes('candidates.slice(0,50).map'), '合并目标应点选同类型对象');
assert(html.includes('foolproof.js?v=1.0.0') && html.includes('foolproof.css?v=1.0.0'), 'index 应加载 foolproof');

// 2. 新文案键齐全且 7 语都有译文。
const langCtx = vm.createContext({ document: { documentElement: { lang: 'en' } } });
vm.runInContext(read('src/languages.js') + '\n;this.__t = translations;', langCtx);
const NEW_KEYS = [
  '发送：只是聊天问答，助手直接回你，不会动手改文件',
  '派活：把这句话变成一件要办的事，助手会去执行；删文件、花钱这类要紧事会先问你',
  '发送＝聊天问答，马上回你，不动手改文件', '派活＝交给助手去办，会建任务，要紧的事先问你',
  '确定', '粘贴', '粘贴没成功，在框里按 Ctrl+V（Mac 按 ⌘V）也可以',
  '点一个就行，不用打字', '点一个现成的说法填好，可以再改；也可以自己写一句',
  '把一整段粘贴进来就行，不用一个字一个字打', '不带参数，直接运行',
  '选一个参数，点一下就行', '选一个要合并到的对象，点一下就行',
  '点选一个文件夹就行，不用手输路径', '更正资料中显示的名称',
  '就这样，按这个办', '写得好，继续', '没说清，补充依据再交', '方向不对，换个做法',
  '时间不对', '这件事已经办完了', '漏了一件重要的事', '不是我的事',
  '整理我桌面上的文件', '看看今天有什么安排', '帮我写一封邮件'
];
for (const key of NEW_KEYS) {
  const entry = langCtx.__t[key];
  assert(entry && entry.length === 7 && entry.every(v => v && v.trim()), `语言键缺失或译文不全：${key}`);
}

// 3. 行为：最小 DOM 桩跑 foolproof.js 本体。
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null;
    this.className = ''; this.dataset = {}; this.style = {}; this.attrs = {};
    this.listeners = {}; this._text = ''; this.value = ''; this.disabled = false;
    this.hidden = false; this.offsetParent = {};
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  append(...els) { for (const el of els) { el.parentElement = this; this.children.push(el); } }
  after(el) {
    const p = this.parentElement; el.parentElement = p;
    p.children.splice(p.children.indexOf(this) + 1, 0, el);
  }
  before(el) {
    const p = this.parentElement; el.parentElement = p;
    p.children.splice(p.children.indexOf(this), 0, el);
  }
  remove() {
    const p = this.parentElement;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  focus() { documentStub.activeElement = this; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchEvent(event) { for (const fn of this.listeners[event.type] || []) fn(event); return true; }
  closest(tag) { let el = this; while (el && el.tagName !== tag.toUpperCase()) el = el.parentElement; return el; }
  matchesOne(sel) {
    sel = sel.trim();
    const notDisabled = sel.includes(':not([disabled])');
    sel = sel.replace(':not([disabled])', '');
    if (notDisabled && this.disabled) return false;
    const attr = sel.match(/\[([\w-]+)([*]?=)?(?:"([^"]*)")?\]/);
    if (attr) {
      const value = attr[1] === 'class' ? this.className : this.attrs[attr[1]];
      if (value === undefined || value === null) return false;
      if (attr[2] === '*=' && !String(value).includes(attr[3])) return false;
      if (attr[2] === '=' && String(value) !== attr[3]) return false;
      sel = sel.replace(attr[0], '');
    }
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
    if (sel.includes('.')) {
      const [tag, cls] = sel.split('.');
      return this.tagName === tag.toUpperCase() && this.className.split(/\s+/).includes(cls);
    }
    return !sel || this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = el => { for (const c of el.children) { out.push(c); walk(c); } };
    walk(this);
    if (sel.startsWith(':scope > ')) {
      const inner = sel.slice(9);
      return this.children.filter(c => c.matchesOne(inner));
    }
    const parts = sel.split(/\s+/);
    if (parts.length > 1) {
      let scope = [this];
      for (const part of parts) {
        const next = [];
        for (const base of scope) {
          const all = []; const w = el => { for (const c of el.children) { all.push(c); w(c); } };
          w(base);
          next.push(...all.filter(el => el.matchesOne(part)));
        }
        scope = next;
      }
      return scope;
    }
    return out.filter(el => sel.split(',').some(one => el.matchesOne(one)));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const documentStub = {
  body: new El('body'), activeElement: null, listeners: {},
  createElement: tag => new El(tag),
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn);
  },
  getElementById(id) { return this.body.querySelectorAll('button,div,form,textarea,p,span')
    .find(el => el.id === id) || null; },
  querySelector(sel) { return this.body.querySelector(sel); }
};
class EventStub { constructor(type) { this.type = type; } }
const windowStub = { listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } };
const sandbox = vm.createContext({
  window: windowStub, document: documentStub, Event: EventStub, console,
  navigator: { clipboard: { readText: async () => '  PASTED-CODE  ' } },
  uiText: key => key
});
vm.runInContext(read('src/foolproof.js'), sandbox);
const buttons = () => documentStub.body.querySelectorAll('button');
const clickText = text => {
  const btn = buttons().find(b => b.textContent === text);
  assert(btn, `找不到按钮：${text}（现有：${buttons().map(b => b.textContent).join('/')}）`);
  return btn.onclick();
};

(async () => {
  // 页内确认：确定=true，取消=false，Esc=false。
  let p = windowStub.confirmInPage('删掉它？');
  clickText('确定'); assert.equal(await p, true);
  p = windowStub.confirmInPage('删掉它？');
  clickText('取消'); assert.equal(await p, false);
  p = windowStub.confirmInPage('删掉它？');
  for (const fn of documentStub.listeners.keydown || []) fn({ key: 'Escape', preventDefault() {} });
  assert.equal(await p, false);

  // 点选：点候选直接返回其值；取消返回 null。
  p = windowStub.askInPage({ title: '选一个', choices: [{ value: '', label: '不带参数，直接运行' }, { value: '--fast', label: '--fast' }] });
  clickText('--fast'); assert.equal(await p, '--fast');
  p = windowStub.askInPage({ title: '选一个', choices: [{ value: 'a', label: '甲' }] });
  clickText('取消'); assert.equal(await p, null);

  // 点选现成说法填好 + 一键粘贴一整段 + 确定提交；空着不能提交。
  p = windowStub.askInPage({ title: '写什么', multiline: true, chips: ['时间不对', '不是我的事'] });
  const okBtn = buttons().find(b => b.textContent === '确定');
  assert.equal(okBtn.disabled, true, '空内容不应可提交');
  clickText('时间不对');
  assert.equal(okBtn.disabled, false);
  await clickText('粘贴');
  clickText('确定');
  assert.equal(await p, '时间不对\nPASTED-CODE');

  // 发送/派活人话解释：三处输入区都有小字，按钮悬停说清区别，重复调用不叠加。
  const mk = (tag, id, parent) => { const el = new El(tag); if (id) el.setAttribute('id', id); parent.append(el); return el; };
  const panel = mk('div', null, documentStub.body);
  const row = mk('div', 'chat-input-row', panel);
  mk('button', 'chat-send', row); mk('button', 'chat-dispatch', row);
  const fsWrap = mk('div', null, documentStub.body);
  const fsRow = mk('div', null, fsWrap);
  mk('textarea', 'fs-chat-input', fsRow); mk('button', 'fs-chat-send', fsRow); mk('button', 'fs-chat-dispatch', fsRow);
  const form = mk('form', 'day-compose', documentStub.body);
  const tools = mk('div', null, form); tools.className = 'day-tools';
  const dayDispatch = mk('button', null, tools);
  dayDispatch.setAttribute('onclick', "dispatchTask('day-input','chat-messages')");
  mk('button', 'day-send', tools);

  windowStub.explainSendDispatch();
  windowStub.explainSendDispatch();
  const hints = documentStub.body.querySelectorAll('p')
    .filter(el => el.className === 'fp-send-hint');
  assert.equal(hints.length, 3, '三处输入区各一行说明且不叠加');
  for (const hint of hints) {
    assert(hint.textContent.includes('发送＝聊天问答'), hint.textContent);
    assert(hint.textContent.includes('派活＝交给助手去办'), hint.textContent);
  }
  assert(documentStub.getElementById('chat-send').title.includes('不会动手改文件'));
  assert(documentStub.getElementById('chat-dispatch').title.includes('要紧事会先问你'));
  assert(dayDispatch.title.includes('要紧事会先问你'), '首页派活按钮也要有解释');

  console.log('test-foolproof-p1: all assertions passed');
})().catch(error => { console.error(error); process.exit(1); });
