const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

test('Today isolates pending requests and restores only same-space drafts', async () => {
  const element = () => ({
    children: [], value: '',
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    get childElementCount() { return this.children.length; }
  });
  const fields = new Map();
  function getElementById(id) {
    if (!fields.has(id)) fields.set(id, element());
    return fields.get(id);
  }
  const requests = [];
  const context = vm.createContext({
  uiText: key => key,
    workMode: 'work',
    document: { getElementById, createElement: element },
    ResizeObserver: class { observe() {} },
    setInterval() {},
    invoke(command) {
      if (command === 'cmd_get_messages') return new Promise(resolve => requests.push(resolve));
      return Promise.resolve([]);
    }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/src/today.js', 'utf8'), context);
  context.workMode = 'coding';
  const old = context.refreshToday();
  const input = getElementById('day-input');
  input.value = '工作草稿';
  context.workMode = 'life';
  const current = context.refreshToday();
  assert.equal(input.value, '');
  requests[1]([{role:'user',content:'生活问题'}]);
  await current;
  requests[0]([{role:'user',content:'工作问题'}]);
  await old;
  const items = getElementById('day-items').children;
  // 无连接器时 today 有连接引导行 + 上次对话行（2026-12-18 连接流程入口）
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '把日历、邮箱接入哥白尼，成果进对话与本体');
  assert.equal(items[1].title, '生活问题');
  context.changeDraftSpace('coding');
  assert.equal(input.value, '工作草稿');
  input.focus = () => {};
  input.scrollIntoView = () => {};
  context.renderProgress([{id:'p', label:'灯塔', result:'第三版', next_step:'核对日期', updated_files:2, saved_at:'2026-12-14T10:00:00Z'}]);
  const card = getElementById('progress-list').children[0];
  assert.equal(card.children[0].textContent, '灯塔');
  assert.equal(card.children[1].textContent, '第三版');
  assert.equal(card.children[2].textContent, '下一步 · 核对日期');
  assert.equal(card.children[3].children[2].textContent, '2 份资料重新索引');
  const resume = card.children[3].children[0];
  resume.onclick();
  resume.onclick();
  assert.equal(input.value, '工作草稿\n继续「灯塔」\n已完成：第三版\n下一步：核对日期');
  context.changeDraftSpace('life');
  assert.equal(getElementById('progress-list').children.length, 0);
});

test('Today project progress uses the persisted backend contract', () => {
  const today = fs.readFileSync(__dirname + '/src/today.js', 'utf8');
  const commands = fs.readFileSync(__dirname + '/src-tauri/src/lib.rs', 'utf8');
  assert.match(today, /invoke\('cmd_project_progress'\)/);
  assert.match(today, /invoke\('cmd_save_project_progress', \{update\}\)/);
  assert.match(today, /item\.updated_files/);
  assert.match(commands, /brain::cmd_project_progress/);
  assert.match(commands, /brain::cmd_save_project_progress/);
});
