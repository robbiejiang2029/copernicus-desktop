// 真连连接器欠账：后端 cmd_test_connector_config 在文件夹为空时
// status=empty 仍返回成功，前端四处一律报「已连接/测试通过」是假话；
// 两处「测试」按钮还没有 catch，失败零反馈（迷惑点算 bug）。
// 修：统一 testConnectorAndReport 按 status 如实播报、失败给人话。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

const html = fs.readFileSync(path.join(__dirname, 'src/index.html'), 'utf8').replace(/\r\n/g, '\n');
const langs = fs.readFileSync(path.join(__dirname, 'src/languages.js'), 'utf8');

// 抽出 helper 本体真跑（不是只查字符串）
const m = html.match(/async function testConnectorAndReport\(config\) \{[\s\S]*?\n\}/);
ok(!!m, 'helper exists in index.html');

async function run() {
  const toasts = [];
  let invokeImpl = async () => ({ status: 'ready', item_count: 3 });
  const invoke = (...a) => invokeImpl(...a);
  const showToast = t => toasts.push(t);
  const uiText = t => t;
  const humanError = e => String(e && e.message || e);
  const testConnectorAndReport = await eval(`(async function(invoke, showToast, uiText, humanError) { ${m[0]}; return testConnectorAndReport; })`)(invoke, showToast, uiText, humanError);

  let r = await testConnectorAndReport({ id: '1', name: '日历' });
  ok(r && r.status === 'ready' && toasts.at(-1) === '日历 已连接 · 3 项', 'ready reports connected with real count');

  invokeImpl = async () => ({ status: 'empty', item_count: 0 });
  r = await testConnectorAndReport({ id: '1', name: '日历' });
  ok(r && r.status === 'empty' && !toasts.at(-1).includes('已连接') && toasts.at(-1).includes('没找到'), 'empty never claims connected');

  invokeImpl = async () => { throw new Error('权限不够'); };
  r = await testConnectorAndReport({ id: '1', name: '日历' });
  ok(r && r.status === 'failed' && r.error.includes('权限不够') && toasts.at(-1).includes('连接失败'), 'failure gives human feedback with reason kept');

  invokeImpl = async () => ({ status: 'ready' });
  r = await testConnectorAndReport({ id: '1', name: '邮箱' });
  ok(toasts.at(-1) === '邮箱 已连接', 'missing count does not fabricate a number');

  // 四处调用点都走 helper，不再裸 invoke 后报已连接
  ok(!/cmd_test_connector_config'[^)]*\);\s*showToast\(`[^`]*已连接/.test(html), 'no bare invoke-then-connected toast left');
  ok((html.match(/testConnectorAndReport\(/g) || []).length >= 5, 'all four call sites use helper');
  ok(html.includes("tested.status === 'empty'"), 'editor/autoscan branch on empty');

  // 三条新文案七语言齐全
  for (const key of ['文件夹能打开，但没找到日历/邮件文件，先确认选对了文件夹',
                     '已保存，但没找到日历/邮件文件，先确认选对了文件夹']) {
    const line = langs.split('\n').find(l => l.includes(`"${key}"`));
    ok(!!line && (line.match(/", "/g) || []).length >= 6, `i18n 7 langs: ${key.slice(0, 12)}…`);
  }

  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
}
run();
