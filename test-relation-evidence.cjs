const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(`${__dirname}/src/index.html`, 'utf8');
const helper = html.match(/function ontologyRelationLabel[^\n]*\n/)[0];
const code = helper + html.slice(html.indexOf('async function loadOntologyEdges()'), html.indexOf('function nodeKindLabel('));
function element() {
  return {
    style: {}, children: [], textContent: '',
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; }
  };
}
const panel = element();
let resolveEvidence;
let requestCount = 0;
const reviews = [];
const context = vm.createContext({
  uiText: key => key,
  esc: s => String(s),
  humanError: e => String(e),
  ontologySpaceRefreshSeq: 0,
  document: { getElementById: () => panel, createElement: element },
  showToast(error) { throw new Error(error); },
  async invoke(command, args) {
    if (command === 'cmd_list_ontology_edges') return [
      { id: 'relation-1', relation: 'mentions', source_label: '报告', target_label: '星河项目' },
      { id: 'relation-2', relation: '负责', source_label: '张总', target_label: '星河项目' }
    ];
    if (command === 'cmd_confirm_ontology_relation') {
      reviews.push([args.edgeId, args.confirmed]);
      return;
    }
    assert.equal(command, 'cmd_get_ontology_relation_evidence');
    assert.equal(args.edgeId, 'relation-1');
    requestCount++;
    return new Promise(resolve => { resolveEvidence = resolve; });
  }
});
vm.runInContext(code, context);
(async () => {
  await context.loadOntologyEdges();
  const [first, second] = panel.children;
  assert.match(first.children[0].textContent, /在文件中提到/);
  assert.match(second.children[0].textContent, /关系没记清/);
  assert.equal(first.children[2].hidden, true);
  await first.ontoggle();
  assert.equal(requestCount, 0);
  first.open = second.open = true;
  await second.ontoggle();
  assert.match(second.children[1].textContent, /没有绑定原文/);
  assert.equal(requestCount, 0);
  const pending = first.ontoggle();
  resolveEvidence({ path: '/work/report.txt', excerpt: '验收地点上海', indexed_at: '测试时间' });
  await pending;
  assert.match(first.children[1].textContent, /\/work\/report.txt\n验收地点上海/);
  assert.equal(first.children[2].hidden, false);
  await first.children[2].onclick();
  assert.match(first.children[2].textContent, /已确认/);
  await first.children[2].onclick();
  assert.deepEqual(reviews, [['relation-1', true], ['relation-1', false]]);
  const stale = first.ontoggle();
  context.ontologySpaceRefreshSeq++;
  resolveEvidence({ path: '/work/report.txt', excerpt: '不应回填', indexed_at: '测试时间' });
  await stale;
  assert.doesNotMatch(first.children[1].textContent, /不应回填/);
  console.log('Relation evidence UI regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
