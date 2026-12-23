const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const code = html.slice(
  html.indexOf('function renderInto('),
  html.indexOf('function fmtTime(')
);
const taskList = { innerHTML: '' };
const taskBody = { textContent: '' };
const taskModal = { style: {} };
let allowDelete = true;
const deleted = [];
const notices = [];

const context = vm.createContext({
  uiText: key => key,
  ontologySpaceRefreshSeq: 0,
  document: {
    getElementById(id) {
      return id === 'fs-task-list' ? taskList : id === 'task-modal-body' ? taskBody : taskModal;
    }
  },
  confirmInPage: async () => allowDelete,
  showToast: message => notices.push(message),
  esc: value => String(value),
  escAttr: value => String(value).replaceAll('"', '&quot;'),
  fmtTime: value => value,
  async invoke(command, args) {
    if (command === 'cmd_get_tasks') {
      return [
        { id: 'done-id', title: '已完成', employee: 'it', status: 'done', created_at: 'now' },
        { id: 'failed-id', title: '失败记录', employee: 'secretary', status: 'failed', created_at: 'now' },
        { id: 'running-id', title: '正在处理', employee: 'majordomo', status: 'running', created_at: 'now' },
        { id: 'waiting-id', title: '待确认', employee: 'it', status: 'waitapproval', created_at: 'now' }
      ];
    }
    if (command === 'cmd_delete_task') {
      deleted.push(args.id);
      return;
    }
    throw new Error(`Unexpected command: ${command}`);
  }
});
vm.runInContext(code, context);

(async () => {
  await context.loadTasks();
  assert.equal(taskList.innerHTML.split('>移除</button>').length - 1, 2);
  assert.match(taskList.innerHTML, /等你确认/);
  assert.doesNotMatch(taskList.innerHTML, /电脑资料助手|日程与沟通助手|数字员工/);

  let propagationStopped = false;
  allowDelete = false;
  await context.deleteTask({ stopPropagation() { propagationStopped = true; } }, 'failed-id', '失败记录');
  assert.equal(propagationStopped, true);
  assert.deepEqual(deleted, []);

  allowDelete = true;
  await context.deleteTask({ stopPropagation() {} }, 'failed-id', '失败记录');
  assert.deepEqual(deleted, ['failed-id']);
  assert.match(notices.at(-1), /已从任务记录中移除/);
  console.log('Task history UI regression passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
