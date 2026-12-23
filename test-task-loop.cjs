// 任务闭环回归：卡片显示目标、成果产物与验证记录展示真实路径文本、
// 暂停/停止/接管按钮接真实命令、离线设备任务恢复被拒提示透传。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const languages = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8');
const backend = fs.readFileSync(`${__dirname}/src-tauri/src/daemon.rs`, 'utf8');
const commands = fs.readFileSync(`${__dirname}/src-tauri/src/lib.rs`, 'utf8');

const start = html.indexOf('function renderInto(');
const end = html.indexOf('function fmtTime(');
assert.ok(start > 0 && end > start, '任务区源码切片失败');
const code = html.slice(start, end);

const taskList = { innerHTML: '' };
const taskBody = { textContent: '' };
const taskModal = { style: {} };
const notices = [];
const calls = [];
let confirmStop = true;
let resumeFailure = null;

const tasks = [
  { id: 't-writing', title: '写作任务', employee: 'majordomo', status: 'running', created_at: 'now', goal: '写一篇发布稿', paused: 0, artifact_path: null, artifact_kind: null },
  { id: 't-paused', title: '被暂停的任务', employee: 'majordomo', status: 'running', created_at: 'now', goal: '整理周报', paused: 1, artifact_path: null, artifact_kind: null },
  { id: 't-done', title: '已完成任务', employee: 'it', status: 'done', created_at: 'now', goal: '检查代码项目', paused: 0, artifact_path: '/repo/out.md', artifact_kind: 'markdown' },
  { id: 't-cancelled', title: '手动停止的任务', employee: 'secretary', status: 'cancelled', created_at: 'now', goal: null, paused: 0, artifact_path: null, artifact_kind: null }
];

const context = vm.createContext({
  uiText: key => key,
  humanError: e => String((e && e.message) || e), // 六轮：真函数在 preferences.js，这里透传保断言口径
  ontologySpaceRefreshSeq: 0,
  document: {
    getElementById(id) {
      return id === 'fs-task-list' ? taskList : id === 'task-modal-body' ? taskBody : taskModal;
    }
  },
  confirmInPage: async () => confirmStop,
  showToast: message => notices.push(message),
  esc: value => String(value),
  escAttr: value => String(value).replaceAll('"', '&quot;'),
  fmtTime: value => value,
  async invoke(command, args) {
    calls.push([command, args]);
    if (command === 'cmd_get_tasks') return tasks;
    if (command === 'cmd_get_task_detail') {
      const task = tasks.find(t => t.id === args.id);
      if (args.id === 't-done') {
        return { id: args.id, title: task.title, status: 'done', paused: false, goal: task.goal,
          verification: [{ method: 'UTF-8 校验', result: '通过', at: '2026-12-17T10:00:00+08:00' }],
          artifact_path: '/repo/out.md', artifact_kind: 'markdown', result: '已完成' };
      }
      return { id: args.id, title: task.title, status: task.status, paused: !!task.paused, goal: task.goal,
        verification: [], artifact_path: null, artifact_kind: null, result: '' };
    }
    if (command === 'cmd_pause_task' || command === 'cmd_stop_task' || command === 'cmd_takeover_task') return null;
    if (command === 'cmd_resume_task') {
      if (resumeFailure) throw resumeFailure;
      return null;
    }
    throw new Error(`Unexpected command: ${command}`);
  }
});
vm.runInContext(code, context);

(async () => {
  const lastCall = name => {
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i][0] === name) return calls[i][1];
    return null;
  };

  await context.loadTasks();

  // 目标在卡片上可见；已停止状态有本地化标签。
  assert.match(taskList.innerHTML, /目标：写一篇发布稿/);
  assert.match(taskList.innerHTML, /目标：整理周报/);
  assert.match(taskList.innerHTML, /已停止/);
  assert.match(taskList.innerHTML, /暂停中/);

  // 进行中的任务有暂停/停止/接管三个真实入口；暂停中的任务显示恢复。
  const writingCard = taskList.innerHTML.slice(
    taskList.innerHTML.indexOf('t-writing'),
    taskList.innerHTML.indexOf('t-paused')
  );
  assert.match(writingCard, /pauseOrResumeTask\(event,this\.closest\('\.task-item'\)\.dataset\.taskId,this\.dataset\.paused==='1'\)/);
  assert.match(writingCard, /data-paused="0"/);
  assert.match(writingCard, /stopTask\(event,this\.closest\('\.task-item'\)\.dataset\.taskId\)/);
  assert.match(writingCard, /takeoverTask\(event,this\.closest\('\.task-item'\)\.dataset\.taskId\)/);
  const pausedCard = taskList.innerHTML.slice(
    taskList.innerHTML.indexOf('t-paused'),
    taskList.innerHTML.indexOf('t-done')
  );
  assert.match(pausedCard, /data-paused="1"/);

  // 已完成任务：有移除、无暂停/停止/接管。
  const doneCard = taskList.innerHTML.slice(taskList.innerHTML.indexOf('t-done'), taskList.innerHTML.indexOf('t-cancelled'));
  assert.match(doneCard, />移除<\/button>/);
  assert.doesNotMatch(doneCard, /stopTask|takeoverTask|pauseOrResumeTask/);

  // 暂停按钮走真实命令 cmd_pause_task 并刷新。
  calls.length = 0;
  await context.pauseOrResumeTask({ stopPropagation() {} }, 't-writing', false);
  assert.equal(JSON.stringify(lastCall('cmd_pause_task')), JSON.stringify({ id: 't-writing' }));
  assert.match(notices.at(-1), /任务已暂停/);

  // 恢复按钮走 cmd_resume_task；被设备派发闸门拒绝时如实提示，不报成功。
  resumeFailure = '设备离线，不能派发任务';
  await context.pauseOrResumeTask({ stopPropagation() {} }, 't-paused', true);
  assert.equal(JSON.stringify(lastCall('cmd_resume_task')), JSON.stringify({ id: 't-paused' }));
  assert.match(notices.at(-1), /设备离线，不能派发任务/);
  resumeFailure = null;
  await context.pauseOrResumeTask({ stopPropagation() {} }, 't-paused', true);
  assert.match(notices.at(-1), /任务已恢复，原指令不变/);

  // 停止：确认后走 cmd_stop_task；取消确认不调用。
  confirmStop = false;
  await context.stopTask({ stopPropagation() {} }, 't-writing');
  assert.equal(lastCall('cmd_stop_task'), null);
  confirmStop = true;
  await context.stopTask({ stopPropagation() {} }, 't-writing');
  assert.equal(JSON.stringify(lastCall('cmd_stop_task')), JSON.stringify({ id: 't-writing' }));
  assert.match(notices.at(-1), /任务已停止/);

  // 接管走 cmd_takeover_task。
  await context.takeoverTask({ stopPropagation() {} }, 't-writing');
  assert.equal(JSON.stringify(lastCall('cmd_takeover_task')), JSON.stringify({ id: 't-writing' }));
  assert.match(notices.at(-1), /任务已转为人工接管/);

  // 详情：目标、真实成果路径（文本展示，无假“打开”按钮）、验证记录齐全。
  taskBody.textContent = '';
  await context.showTaskResult('t-done');
  assert.match(taskBody.textContent, /目标：检查代码项目/);
  assert.match(taskBody.textContent, /成果产物：\/repo\/out\.md/);
  assert.match(taskBody.textContent, /Markdown 文稿/);
  assert.match(taskBody.textContent, /验证记录：/);
  assert.match(taskBody.textContent, /UTF-8 校验：通过/);
  assert.doesNotMatch(taskBody.textContent, /打开文件|在文件夹中显示/);

  // 后端接线存在：闭环命令注册、状态闸门与审计事件真实落地。
  for (const command of ['cmd_set_task_goal', 'cmd_record_task_verification', 'cmd_attach_task_artifact',
    'cmd_pause_task', 'cmd_resume_task', 'cmd_stop_task', 'cmd_takeover_task', 'cmd_bind_task_device',
    'cmd_get_task_detail']) {
    assert.match(commands, new RegExp(`daemon::${command}`), `${command} 未注册`);
  }
  assert.match(backend, /task_goal_set/);
  assert.match(backend, /task_verification_recorded/);
  assert.match(backend, /task_artifact_attached/);
  assert.match(backend, /task_paused/);
  assert.match(backend, /task_resumed/);
  assert.match(backend, /task_stopped/);
  assert.match(backend, /task_taken_over/);
  assert.match(backend, /task_device_bound/);
  assert.match(backend, /task_dispatch_rejected/);
  assert.match(backend, /ensure_device_dispatchable/);
  assert.match(backend, /"cancelled"/);

  // languages.js 全量校验：所有值数组长度为 7。
  const translations = new Function(`${languages}; return translations;`)();
  const bad = Object.entries(translations).filter(([, v]) => !Array.isArray(v) || v.length !== 7);
  assert.deepEqual(bad, []);
  for (const key of ['目标', '暂停中', '恢复', '接管', '已停止', '成果产物', '验证记录',
    'Markdown 文稿', '代码', '视频制作材料', '日历报告', '邮件报告']) {
    assert.ok(translations[key], `缺少 8 语言键：${key}`);
  }

  console.log('test-task-loop: all assertions passed');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
