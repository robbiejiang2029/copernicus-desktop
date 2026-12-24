// 远端/沙箱文案审计：未知设备状态原显示「状态未知（weird_state）」、
// 未知权限档位原显示「未知档位（whatever）」，把英文原码甩给傻瓜用户。
// 现统一白名单人话，未知如实说状态未知/未知档位，不回显原码。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let pass = 0;
const ok = (cond, name) => { assert.ok(cond, name); pass++; console.log('PASS ' + name); };

const remoteJs = fs.readFileSync(`${__dirname}/src/block9-remote.js`, 'utf8').replace(/\r\n/g, '\n');
const window = {};
vm.runInNewContext(remoteJs, { window });
const remote = window.__block9Remote;
ok(remote.stateLabel({ state: 'connected' }).includes('在线'), '远端已知状态人话');
ok(remote.stateLabel({ state: 'device_offline' }) === '离线', '远端离线人话');
ok(remote.stateLabel({ state: 'weird_state' }) === '状态未知', '远端未知状态不回显原码');
ok(remote.stateLabel({}) === '状态未知' && remote.stateLabel(null) === '状态未知',
  '远端缺状态说状态未知');
ok(!remoteJs.includes('状态未知（{state}）'), '远端源码无原码回显模板');

const sb = require('./src/block9-sandbox.js');
ok(sb.classifyTier('read_only').label === '只读' && sb.classifyTier('read_only').canWrite === false,
  '沙箱只读档人话且不能写');
ok(sb.classifyTier('workspace').canWrite === true, '沙箱授权目录档能写');
ok(sb.classifyTier('whatever_tier').label === '未知档位' &&
   sb.classifyTier('whatever_tier').canWrite === false, '沙箱未知档位不回显原码且不能写');
ok(sb.classifyTier(undefined).label === '未知档位' && sb.classifyTier('').canWrite === false,
  '沙箱缺档位按未知最严');
const sbJs = fs.readFileSync(`${__dirname}/src/block9-sandbox.js`, 'utf8').replace(/\r\n/g, '\n');
ok(!sbJs.includes('未知档位（{tier}）'), '沙箱源码无原码回显模板');

const langs = fs.readFileSync(`${__dirname}/src/languages.js`, 'utf8').replace(/\r\n/g, '\n');
const m = langs.match(/"未知档位": \[([^\]]*)\]/);
ok(!!m && (m[1].match(/"/g) || []).length === 14, '未知档位七语言键齐全');
ok(langs.includes('"状态未知":'), '状态未知键在字典');
console.log(`\n${pass}/${pass} passed`);
