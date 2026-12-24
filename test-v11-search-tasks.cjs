// test-v11-search-tasks.cjs —— 左栏搜索接任务全文（兑现 placeholder 里「搜…任务」的承诺）。
// 守纪律的硬断言：
// 1) 索引只来自真实后端 cmd_get_tasks，读不到就空数组（不编造任务）；
// 2) 命中=标题+目标全文匹配（不只见标题），上限 8 条防刷屏；
// 3) 命中行必须带 data-task-id 且点击走既有 showTaskResult 证据路径（不造新查看器，哲学⑪）；
// 4) 没有搜索词就不渲染任务行（不占位、无假入口）；旧命中行每次重建不残留；
// 5) 「任务」组标键在 languages.js 八语言全齐（配 test-task-loop 双保险）。
// 读文件先 CRLF 归一化为 LF（铁律）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const translations = eval(read('src/languages.js').replace('const translations =', '(').replace(/;\s*$/, ')'));

let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

const v11 = read('src/v11.js');

// ── 索引来源：真实数据 ──
ok(/invoke\('cmd_get_tasks'\)/.test(v11), '任务索引来自真实后端 cmd_get_tasks');
ok(/taskIndex\.tasks = Array\.isArray\(ts\) \? ts : \[\];/.test(v11), '返回非数组时如实落空数组');
ok(/catch \(_\) \{ taskIndex\.tasks = \[\]; \}/.test(v11), '后端读不到时如实落空（不编造任务）');
ok(/search\.addEventListener\('focus', loadSearchTasks\);/.test(v11), '搜索框聚焦时刷新任务索引');
ok(/loadSearchTasks\(\);/.test(v11), '外壳启动即加载任务索引');

// ── 匹配与渲染纪律 ──
ok(/\(\(t\.title \|\| ''\) \+ ' ' \+ \(t\.goal \|\| ''\)\)\.toLowerCase\(\)\.includes\(q\)/.test(v11),
  '命中=标题+目标全文匹配（不只搜标题）');
ok(/\.slice\(0, 8\);/.test(v11), '命中上限 8 条防刷屏');
ok(/classList\.add\('v11-task-hits-label'\)/.test(v11) ||
   /el\('div', 'v11-group-label v11-task-hits-label'/.test(v11), '任务组标有专属样式钩子');
ok(/g\.dataset\.group = 'taskhits';/.test(v11), '任务组标挂 taskhits 分组（随命中显隐）');
ok(/b\.dataset\.taskId = t\.id;/.test(v11), '命中行携带真实 data-task-id');
ok(/if \(typeof showTaskResult === 'function'\) showTaskResult\(t\.id\);/.test(v11),
  '点击走既有 showTaskResult 证据路径（不造新查看器）');
ok(/list\.querySelectorAll\('\.v11-task-hit,\.v11-task-hits-label'\)\.forEach\(r => r\.remove\(\)\);/.test(v11),
  '旧命中行每次重建先清掉（不残留旧结果）');
{
  const applyStart = v11.indexOf('function applyFilter');
  const seg = v11.slice(applyStart, applyStart + 2600);
  ok(/if \(q\) \{/.test(seg), '没有搜索词不渲染任务行（不占位）');
  ok(seg.indexOf('if (q) {') < seg.indexOf("querySelectorAll('.v11-group-label')"),
    '任务命中行在组标显隐计算前加入（组标跟命中走）');
}

// ── 证据路径与承诺文案真实存在 ──
const html = read('src/index.html');
ok(/async function showTaskResult\(id\) \{/.test(html), 'index.html 有全局 showTaskResult（点击落点真实存在）');
ok(/搜人、智能体、任务…/.test(v11), '搜索 placeholder 承诺文案未被弱化（本轮兑现它）');

// ── i18n：任务组标键八语言齐 ──
ok(translations['任务'] && Array.isArray(translations['任务']) && translations['任务'].length === 7,
  '「任务」键存在且补齐 7 个非中文语言（共 8 语言）');
ok(!translations['任务'].some(t => !t || !String(t).trim()), '「任务」各语言译文非空');
ok(typeof translations['没找到「{q}」'] !== 'undefined', '空态文案键仍在（未删既有键）');

console.log('\n共 ' + passed + ' 项断言全部通过');
