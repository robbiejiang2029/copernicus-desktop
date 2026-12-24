// 授权/设备/关系/夜间建议文案审计：ontology-port 未知授权状态原显示
// 「生效中」、未知范围显示「只读」、未知时长显示「只这一次」；
// mobile-sync 未知来源回显原码、未知空间冒充「生活」；
// index.html 设备 platform/arch/capabilities、edge.relation、
// 已关闭夜间建议 kind/space 原样显示英文原码。
// 现统一白名单人话，未知如实说没记清/未知。
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, name) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const T = s => s;
const uiText = s => s;

// ontology-port 三 helper 真跑
const op = read('src/ontology-port.js');
const opHelpers = op.match(/function scopeText[\s\S]*?function statusText[^\n]*\n/);
ok(!!opHelpers, 'ontology-port 有 scope/tier/status helper');
const { scopeText, tierText, statusText } = eval(
  '(() => { ' + opHelpers[0] + 'return { scopeText, tierText, statusText }; })()');
ok(scopeText('read_only') === '只读' && scopeText('full_access') === '完全访问',
  'ontology-port 已知范围人话');
ok(scopeText('weird') === '访问范围未知' && scopeText('') === '访问范围未知' &&
   scopeText(null) === '访问范围未知', 'ontology-port 未知范围不冒充只读');
ok(tierText('once') === '只这一次' && tierText('longterm') === '长期可以',
  'ontology-port 已知时长人话');
ok(tierText('forever') === '授权时长未知' && tierText(undefined) === '授权时长未知',
  'ontology-port 未知时长不冒充只这一次');
ok(statusText('active') === '生效中' && statusText('revoked') === '已收回' &&
   statusText('consumed') === '已用完', 'ontology-port 已知状态人话');
ok(statusText('pending_xyz') === '状态未知' && statusText('') === '状态未知' &&
   statusText(null) === '状态未知', 'ontology-port 未知状态不冒充生效中');

// mobile-sync provider/space 真跑
const ms = read('src/mobile-sync.js');
const msHelpers = ms.match(/const PROVIDER_LABEL=[\s\S]*?const spaceLabel=[^\n]*\n/);
ok(!!msHelpers, 'mobile-sync 有 provider/space helper');
const msFn = eval('(() => { ' + msHelpers[0] + 'return { providerLabel, spaceLabel }; })()');
ok(msFn.providerLabel('mobile_note') === '随手记' && msFn.providerLabel('mobile_calendar') === '日历',
  'mobile-sync 已知来源人话');
ok(msFn.providerLabel('weird_src') === '来源没记清' && msFn.providerLabel('') === '来源没记清' &&
   msFn.providerLabel(null) === '来源没记清', 'mobile-sync 未知来源不回显原码');
ok(msFn.spaceLabel('work') === '工作' && msFn.spaceLabel('life') === '生活' &&
   msFn.spaceLabel('other') === '空间没记清' && msFn.spaceLabel(null) === '空间没记清',
  'mobile-sync 未知空间不冒充生活');

// index.html 六 helper 真跑
const index = read('src/index.html');
const idxHelpers = index.match(/function devicePlatformLabel[\s\S]*?function spaceLabel\(s\)\{[^\n]*\n/);
ok(!!idxHelpers, 'index.html 有设备/关系/夜间/空间 helper');
const idx = eval('(() => { ' + idxHelpers[0] +
  'return { devicePlatformLabel, deviceArchLabel, deviceCapabilityLabel, ontologyRelationLabel, nightlyKindLabel, spaceLabel }; })()');
ok(idx.devicePlatformLabel('windows') === 'Windows' && idx.devicePlatformLabel('macos') === 'Mac',
  'index 已知平台人话');
ok(idx.devicePlatformLabel('freebsd') === '系统没记清' && idx.devicePlatformLabel('') === '系统没记清' &&
   idx.devicePlatformLabel(null) === '系统没记清', 'index 未知平台不回显原码');
ok(idx.deviceArchLabel('x86_64') === 'Intel / AMD 64 位' && idx.deviceArchLabel('aarch64') === 'ARM 64 位' &&
   idx.deviceArchLabel('riscv') === '' && idx.deviceArchLabel(null) === '',
  'index 架构人话、未知不显示');
ok(idx.deviceCapabilityLabel('chat') === '对话' && idx.deviceCapabilityLabel('cli_execution') === '命令行执行' &&
   idx.deviceCapabilityLabel('new_cap') === '其他能力', 'index 能力人话、未知归其他能力');
ok(idx.ontologyRelationLabel('mentions') === '在文件中提到' &&
   idx.ontologyRelationLabel('mentioned_in_chat') === '在对话里提到' &&
   idx.ontologyRelationLabel('related_to') === '关系没记清' &&
   idx.ontologyRelationLabel(null) === '关系没记清', 'index 关系人话、未知不回显原码');
ok(idx.nightlyKindLabel('merge') === '合并重复资料的建议' &&
   idx.nightlyKindLabel('stale_file') === '清理失效证据' &&
   idx.nightlyKindLabel('new_kind') === '建议类别没记清', 'index 夜间建议类别人话');
ok(idx.spaceLabel('work') === '工作' && idx.spaceLabel('life') === '生活' &&
   idx.spaceLabel('') === '空间没记清', 'index 空间人话、未知不冒充');
const nk = index.match(/function nodeKindLabel\(k\) \{[\s\S]*?\n\}/);
ok(!!nk, 'index.html 有 nodeKindLabel');
const nodeKindLabel = eval('(() => { ' + nk[0] + 'return nodeKindLabel; })()');
ok(nodeKindLabel('person') === '人物' && nodeKindLabel('weird_kind') === '条目' &&
   nodeKindLabel(null) === '条目', 'index 条目类型人话、未知不回显原码');
ok(!index.includes('${device.platform}') && !index.includes('device.capabilities.join') &&
   !index.includes(': edge.relation}') && !index.includes('esc(k.kind)') && !index.includes('esc(k.space)'),
  'index 不再原样显示 platform/capabilities/relation/kind/space');

// 新字典键七语言齐
const lang = read('src/languages.js');
for (const k of ['授权时长未知', '在对话里提到', '关系没记清', '合并重复资料的建议',
                 '建议类别没记清', '空间没记清', '系统没记清', '文件索引',
                 '命令行执行', '连接器同步', '其他能力']) {
  const m = lang.match(new RegExp('"' + k + '": \\[([^\\]]*)\\]'));
  ok(!!m && (m[1].match(/"/g) || []).length === 14, `字典键 ${k} 七语言齐`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
