// 扫描/连接状态文案审计：后端 scan_status 是中文原串、连接状态与
// 权限档位未知时原回显英文原码，非中文界面漏中文、傻瓜用户看不懂。
// 现统一走字典白名单，未知如实说状态未知/访问范围未知。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');

const index = read('src/index.html');
const uiText = s => s;
// 抽 CONNECTION_STATE_LABELS + 三个 helper 真跑
const labels = index.match(/const CONNECTION_STATE_LABELS = \{[\s\S]*?\n\};/);
const helpers = index.match(/function connectionStateLabel[\s\S]*?\n\}\n\/\/ 后端 scan_status[\s\S]*?function scanStatusLabel\(status, complete\) \{[\s\S]*?\n\}/);
ok(!!labels && !!helpers, 'index.html 有连接/扫描状态 helper');
const { connectionStateLabel, scanStatusLabel } = eval(
  '(() => { ' + labels[0] + '\n' + helpers[0] +
  '\nreturn { connectionStateLabel, scanStatusLabel }; })()');
ok(connectionStateLabel('connected') === '已连接', '已知连接状态人话');
ok(connectionStateLabel('weird_new_state') === '状态未知', '未知连接状态不回显原码');
ok(connectionStateLabel('') === '状态未知' && connectionStateLabel(null) === '状态未知',
  '空连接状态说状态未知');
for (const s of ['待续扫描', '部分失败', '完成（含主动跳过）', '扫描完成', '状态未知']) {
  ok(scanStatusLabel(s) === s, `后端扫描状态 ${s} 走字典键`);
}
ok(scanStatusLabel('某种新状态') === '状态未知', '白名单外扫描状态不原样上屏');
ok(scanStatusLabel('', true) === '扫描完成' && scanStatusLabel(null, false) === '可继续扫描',
  '无扫描状态按 complete 兜底');

const tier = index.match(/const AGENT_TIER_LABELS = \{[^}]*\};\nfunction agentTierLabel[\s\S]*?\n\}/);
ok(!!tier, 'index.html 有 agentTierLabel');
const agentTierLabel = eval('(() => { ' + tier[0] + '\nreturn agentTierLabel; })()');
ok(agentTierLabel('read_only') === '只读', '已知权限档位人话');
ok(agentTierLabel('god_mode') === '访问范围未知', '未知权限档位不回显原码');

// 原样上屏已清
ok(!/CONNECTION_STATE_LABELS\[\w+\.state\] \|\| \w+\.state/.test(index),
  '连接状态不再回显原码');
ok(!index.includes('AGENT_TIER_LABELS[agent.tier] || agent.tier'),
  '权限档位不再回显原码');
ok(!index.includes('coverage?.scan_status ||') && !index.includes('() => coverage.scan_status)'),
  'index 扫描状态走 scanStatusLabel');

// core-ontology 同口径
const ont = require('./src/core-ontology.js')._pure;
ok(ont.scanStatusLabel('部分失败') === '部分失败', '本体屏扫描状态走字典键');
ok(ont.scanStatusLabel('新状态') === '状态未知', '本体屏白名单外不原样上屏');
ok(ont.scanStatusLabel('', false) === '可继续扫描', '本体屏无状态兜底');
ok(ont.kindLabel('weird_kind') === '条目', '未知条目类型不回显原码');
ok(ont.kindLabel('person') === '人物', '已知条目类型人话');
const ontSrc = read('src/core-ontology.js');
ok(!ontSrc.includes('c.scan_status ||'), '本体屏不再原样显示 scan_status');

// 字典四新键七语言齐
const lang = read('src/languages.js');
for (const k of ['待续扫描', '部分失败', '完成（含主动跳过）', '访问范围未知']) {
  const m = lang.match(new RegExp('"' + k.replace(/[()（）]/g, '\\$&') + '": \\[([^\\]]*)\\]'));
  ok(!!m && (m[1].match(/"/g) || []).length === 14, `字典键 ${k} 七语言齐`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
