const fs=require('fs');const read=f=>fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
const idx=read('src/index.html'),b5=read('src/block5.js'),b6=read('src/block6.js'),lang=read('src/languages.js');
let n=0;const ok=(c,m)=>{if(!c){console.error('FAIL',m);process.exitCode=1}else n++};
ok(!idx.includes("window.prompt('为避免误操作"),'no hand-typed confirmation prompt');
ok(idx.includes('function confirmHighRisk()')&&idx.includes('type="checkbox"'),'checkbox + button modal exists');
ok(idx.includes('ok.disabled = !box.checked'),'approve disabled until checked');
for(const [name,s] of [['block5',b5],['block6',b6]]){
 ok(s.includes('data-double='),name+' marks double-confirm approvals');
 ok(s.includes('window.confirmHighRisk()'),name+' uses shared high-risk confirm');
 ok(!s.includes('approved:true,confirmed:true'),name+' no single-click confirmed bypass');
}
ok(lang.includes('I have reviewed this action and approve it'),'en copy present');
console.log('test-ui-round6-p0',n,'ok');
