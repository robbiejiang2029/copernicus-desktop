const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// 读文件先 CRLF 归一化为 LF（铁律）：Windows 检出是 CRLF，下面的正则按 \n 写。
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8').replace(/\r\n/g, '\n');
const code = html.slice(html.indexOf('async function indexDirectory('), html.indexOf('async function removeIndexedRoot('));
const element = () => ({
  style: {}, children: [], textContent: '', disabled: false,
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children = []; }
});
const controls = Object.fromEntries(
  ['index-path', 'btn-index', 'pause-index', 'index-result', 'indexed-roots', 'allow-whole-volume']
    .map(id => [id, element()])
);
controls['index-path'].value = '/unsubmitted';
controls['allow-whole-volume'].checked = false;
let approve = false;
let releaseScan;
const scans = [];
const root = '/registered/checkpoint';
const complete = '/registered/complete';
const context = vm.createContext({
  uiText: key => key,
  setInterval(callback, delay) {
    assert.equal(delay, 300000);
    context.tick = callback;
  },
  activeScanPath: '',
  document: { getElementById: id => controls[id], createElement: element },
  confirmInPage: async () => approve,
  showToast() {}, loadIndexStatus() {}, loadOntologyStats() {}, filterOntology() {},
  async invoke(command, args) {
    switch (command) {
      case 'cmd_list_indexed_roots': return [root, complete, '/work'];
      case 'cmd_list_index_scan_progress': return [root];
      case 'cmd_list_index_source_coverage':
        return [{ root, space: 'life' }, { root: complete, space: 'mixed' }, {root:'/work', space:'work'}];
      case 'cmd_list_index_scan_results': return [];
      case 'cmd_index_directory':
        scans.push({ path: args.path, allowWholeVolume: args.allowWholeVolume });
        return new Promise(resolve => { releaseScan = resolve; });
      case 'cmd_build_semantic_index': return { complete: true };
      default: throw new Error(command);
    }
  }
});
// loadIndexedRoots 现走 scanStatusLabel（字典白名单），把真 helper 注入切片上下文
const scanHelper = html.match(/const SCAN_STATUS_KEYS = \[[^\]]*\];\nfunction scanStatusLabel\(status, complete\) \{[\s\S]*?\n\}/);
assert.ok(scanHelper, 'index.html 有 scanStatusLabel');
vm.runInContext(scanHelper[0], context);
vm.runInContext(code, context);

(async () => {
  await context.loadIndexedRoots();
  const rows = controls['indexed-roots'].children;
  const pendingRow = rows.find(row => row.children.some(node => node.textContent === '继续扫描'));
  const completeRow = rows.find(row => row.children.some(node => node.textContent === '检查变更'));
  assert.ok(pendingRow && completeRow);
  assert.equal(pendingRow.children[0].textContent, `生活空间 · ${root}`);
  assert.equal(completeRow.children[0].textContent, `旧索引空间混合 · ${complete}`);
  const resume = pendingRow.children.find(node => node.textContent === '继续扫描');
  const rescan = completeRow.children.find(node => node.textContent === '检查变更');
  assert.ok(resume && rescan);
  await resume.onclick();
  assert.equal(scans.length, 0);
  assert.equal(controls['btn-index'].disabled, false);

  approve = true;
  const pending = resume.onclick();
  await rescan.onclick();
  // 页内确认是异步的（原生确认框是同步的）：等确认结果落定、扫描真正发出再断言。
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(scans, [{ path: root, allowWholeVolume: false }]);
  releaseScan('完成');
  await pending;
  assert.equal(context.activeScanPath, '');
  const recheck = rescan.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(scans[1], { path: complete, allowWholeVolume: false });
  releaseScan('完成');
  await recheck;
  assert.equal(controls['index-path'].value, '/unsubmitted');
  await context.tick();
  assert.equal(scans.length, 2);
  vm.runInContext('watchedRoots.add("/registered/checkpoint")', context);
  await context.tick();
  assert.equal(scans.length, 2);
  await context.loadIndexedRoots();
  const labels = controls['indexed-roots'].children.flatMap(row => row.children)
    .filter(item => item.children[0]?.type === 'checkbox');
  assert.equal(labels.length, 1);
  const check = labels[0].children[0];
  check.checked = true;
  check.onchange();
  const automatic = context.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(scans[2], { path: '/work', allowWholeVolume: false });
  releaseScan('完成');
  await automatic;
  check.checked = false;
  check.onchange();
  await context.tick();
  assert.equal(scans.length, 3);
  assert.equal(controls['btn-index'].disabled, false);
  console.log('Source scan UI regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
