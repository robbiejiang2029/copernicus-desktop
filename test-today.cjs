const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

test('Today isolates pending requests and restores only same-space drafts', async () => {
  const element = () => ({
    children: [], value: '',
    append(child) { this.children.push(child); },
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
    document: { getElementById, createElement: element },
    ResizeObserver: class { observe() {} },
    setInterval() {},
    invoke(command) {
      if (command === 'cmd_get_messages') return new Promise(resolve => requests.push(resolve));
      return Promise.resolve([]);
    }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/src/today.js', 'utf8'), context);
  const mode = getElementById('work-mode');
  mode.value = 'coding';
  const old = context.refreshToday();
  const input = getElementById('day-input');
  input.value = '工作草稿';
  mode.value = 'life';
  const current = context.refreshToday();
  assert.equal(input.value, '');
  requests[1]([{role:'user',content:'生活问题'}]);
  await current;
  requests[0]([{role:'user',content:'工作问题'}]);
  await old;
  const items = getElementById('day-items').children;
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '生活问题');
  context.changeDraftSpace('coding');
  assert.equal(input.value, '工作草稿');
});
