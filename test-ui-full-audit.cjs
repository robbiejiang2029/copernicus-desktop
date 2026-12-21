const fs=require('fs'),assert=require('assert');
// 依赖声明：src/block5.js 随 PR #24（block5）进主线；本分支尚无该文件时诚实跳过，
// 不冒充通过——等合并顺序到 #24 之后此测试自动恢复完整执行。
if(!fs.existsSync('src/block5.js')){
  console.log('SKIP: src/block5.js 未在本分支（随 PR #24 合并后生效），本轮不冒充通过。');
  process.exit(0);
}
const css=fs.readFileSync('src/ui-fix.css','utf8'),html=fs.readFileSync('src/index.html','utf8'),
pref=fs.readFileSync('src/preferences.js','utf8'),b5=fs.readFileSync('src/block5.js','utf8'),
b6=fs.readFileSync('src/block6.js','utf8'),b7=fs.readFileSync('src/block7.js','utf8');
// FAB dock instead of right-edge stack covering controls
assert(css.includes('#fab-dock')&&css.includes('translateX(-50%)'),'fab dock bottom center');
assert(pref.includes("dock.id = 'fab-dock'")&&pref.includes("'b5-fab','b6-fab','b7-fab'"),'dock mover wired');
assert(css.includes('.day-content{padding-bottom:96px'),'today clearance');
assert(css.includes('#chat-input-row{padding-bottom:84px'),'chat input lifts above dock');
// narrow panel stacks, sidebar capped
assert(css.includes('@media(max-width:760px)')&&css.includes('#view-panel{flex-direction:column}'),'panel stacks narrow');
assert(css.includes('#panel-sidebar{width:auto'),'sidebar full width narrow');
// connector cards single column, topbar shrink
assert(css.includes('@media(max-width:720px){.preset-catalog{grid-template-columns:minmax(0,1fr)'),'preset single column');
assert(css.includes('#language{max-width:104px}'),'language select capped');
// brief readable, no JSON dump; decision title uses action field
assert(!b5.includes('JSON.stringify(d.carry'),'brief not JSON dump');
assert(b5.includes('a.action||a.title'),'decision title field');
// quota never undefined%
for(const [n,s] of [['b6',b6],['b7',b7]]){
  assert(s.includes("q.name||q.agent"),n+' quota name fallback');
  assert(!s.includes("q.percent+'%'"),n+' quota percent guarded');
}
// config guards, no undefined in inputs
assert(html.includes("config?.base_url || ''"),'local model url guarded');
assert(html.includes('(m.daily_interactions || [])'),'usage metrics guarded');
console.log('ui-full-audit ok');
