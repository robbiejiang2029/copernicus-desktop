// 连接状态文案审计：连接器卡片与通道卡片原把后端状态码（ready/empty/
// error/permission_changed…）原样上屏，智能体卡片最近任务同样回显
// 英文任务状态——傻瓜用户看不懂。现统一人话、未知说状态未知。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');

const index = read('src/index.html');
// 抽出 connectionStatusLabel 真跑（uiText 桩=原样返回中文键）
const m = index.match(/function connectionStatusLabel\(status, readyKey\) \{[\s\S]*?\n\}/);
ok(!!m, 'index.html 有 connectionStatusLabel');
const uiText = s => s;
const connectionStatusLabel = eval('(' + m[0].replace('function connectionStatusLabel', 'function') + ')');
const ALL = ['ready', 'empty', 'synced', 'syncing', 'not_tested',
  'permission_limited', 'permission_changed', 'auth_failed', 'error', 'disconnected'];
for (const s of ALL) {
  const a = connectionStatusLabel(s);
  ok(a && a !== s && !/^[a-z_]+$/.test(a), `${s} 人话文案: ${a}`);
}
ok(connectionStatusLabel('ready') === '已连接', '连接器 ready=已连接');
ok(connectionStatusLabel('ready', '仅认证通过') === '仅认证通过',
  '通道 ready 仍如实说仅认证通过，不冒充已同步');
ok(connectionStatusLabel('empty') === '连上了，没找到内容', 'empty 不冒充已连接有内容');
ok(connectionStatusLabel('weird_new_status') === '状态未知', '未知状态不回显原码');
ok(connectionStatusLabel('') === '状态未知' && connectionStatusLabel(null) === '状态未知',
  '空状态也说状态未知');

// 三处原样上屏已清
ok(!index.includes('${config.item_count} ${uiText(\'项\')} · ${config.status}'),
  '连接器卡片不再原样显示 config.status');
ok(index.includes("connectionStatusLabel(config.status, '仅认证通过')"),
  '通道卡片走 connectionStatusLabel 且保留仅认证通过口径');
ok(!index.includes('${agent.latest_task.status}'),
  '智能体卡片最近任务不再原样显示英文状态');
ok(index.includes('taskLabel(agent.latest_task.status)'),
  '最近任务走 taskLabel 人话');
for (const s of ['completed', 'stopped', 'paused']) {
  ok(index.includes(`${s}:uiText(`), `taskLabel 覆盖 ${s}`);
}

// 新文案键七语言齐全（字典每条 7 列）
const lang = read('src/languages.js');
for (const k of ['连上了，没找到内容', '正在同步', '还没测试', '权限变了，需重新确认', '连接有问题']) {
  const line = lang.split('\n').find(l => l.includes(`"${k}":`));
  ok(!!line && (line.match(/","/g) || []).length >= 6, `字典键 ${k} 七语言齐全`);
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
