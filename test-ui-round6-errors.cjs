// 界面六轮 C3/L4/T2：错误说人话 + 失败态不冒充空状态
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const pref = read('src/preferences.js'), html = read('src/index.html'),
  today = read('src/today.js'), lang = read('src/languages.js');

// humanError 行为：抽函数本体，用 uiText=恒等（zh-CN 口径）跑
const body = pref.slice(pref.indexOf('function humanError'), pref.indexOf('window.humanError'));
const humanError = new Function('uiText', 'console', body + ';return humanError;')(k => k, { error() {} });
assert(humanError(new Error('Error: mock')).includes('后端还没就绪'), 'mock -> backend not ready');
assert(humanError('Permission denied (os error 13)').includes('没有权限'), 'permission');
assert(humanError('No such file or directory').includes('找不到'), 'not found');
assert(humanError('error sending request: connection refused 127.0.0.1:11434').includes('没连上'), 'network');
assert(humanError('database is locked').includes('占用'), 'locked');
assert(humanError('还没连接 AI 模型，请先连接').includes('还没连接 AI 模型'), 'backend human zh passthrough');
assert(!humanError('panicked at src/daemon.rs:123:4').includes('daemon.rs'), 'panic raw not shown');
assert(!humanError('something weird happened').includes('weird'), 'unknown en not shown raw');
assert(humanError('').includes('没成功'), 'empty -> generic');

// 全站不再把原始 error 上屏（errorText 原始串只做 includes 逻辑判断）
assert(!/showToast\(String\(error\)\)/.test(html), 'no showToast(String(error))');
assert(!/textContent = String\(error\)/.test(html), 'no textContent=String(error)');
assert(!/uiText\('[^']*：'\) \+ error/.test(html), 'no prefix+raw error in index');
assert(!/uiText\('[^']*：'\) \+ error/.test(today), 'no prefix+raw error in today');
assert(html.includes("const errorText = String(error); // 原始串只做逻辑判断，不上屏"), 'errorText kept for logic only');
assert(html.includes("appendOptimisticMessage('assistant', humanError(error))"), 'chat failure humanized');

// T2：今天页失败卡说读不到+重试，不显示假空状态；连接引导只在确认未连接时出现
assert(today.includes('failed.approvals ? failBody()'), 'approvals fail card');
assert(today.includes('failed.connectors ? failBody()'), 'connectors fail card');
assert(today.includes('failed.cleaner ? failBody()'), 'cleaner fail card');
assert(today.includes("connectors.status === 'fulfilled' && !(connectors.value || []).length"), 'connect row only when known empty');
assert(today.includes('connectors,cleaner].some'), 'load-failed row includes cleaner');

// 人话条目 7 语言齐全
for (const k of ['本机后端还没就绪。稍等几秒再试；一直这样就重启哥白尼。',
  '没有权限做这件事。可以去设置里检查授权，授权后再试。',
  '找不到要用的文件或记录，可能已被移动或删除。刷新一下再试。',
  '没连上需要的服务。检查网络，或确认本机 AI 已启动，再试一次。',
  '这一步没成功，稍后再试一次。', '暂时读不到，不代表没有。点重试再看。']) {
  const line = lang.split('\n').find(l => l.includes(JSON.stringify(k)));
  assert(line, 'entry exists: ' + k);
  assert.strictEqual((line.match(/", "/g) || []).length >= 6, true, '7 langs: ' + k);
}
console.log('test-ui-round6-errors ok');
