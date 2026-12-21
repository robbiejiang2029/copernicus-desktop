
// Block5 competitor P0 absorption, around ontology. No fake data: all numbers from invokes.
(function(){
const $=s=>document.querySelector(s); const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=b=>{b=+b||0;const u=['B','KB','MB','GB','TB'];let i=0;while(b>=1024&&i<4){b/=1024;i++}return b.toFixed(i?1:0)+' '+u[i]};
let drill=[];
async function data(){const g=async(c,a)=>{try{return await invoke(c,a)}catch(e){return null}};
 return {cand:((await g('cmd_list_cleaner_candidates'))?.items)||[],hist:await g('cmd_list_cleaner_history',{limit:30})||[],
 onto:await g('cmd_list_ontology',{})||[],appr:await g('cmd_get_pending_approvals')||[],
 tasks:await g('cmd_get_tasks')||[],carry:await g('cmd_get_day_carryover'),night:await g('cmd_get_nightly_status')};}
function groups(cand){const m=new Map();for(const c of cand){const p=String(c.path||'');const parts=p.split(/[\\/]/).filter(Boolean);
 const key=drill.length?parts.slice(0,drill.length+1).join('/'):(c.category||parts[0]||'其他');
 if(drill.length&&!p.replace(/\\/g,'/').includes(drill.join('/')))continue;
 const e=m.get(key)||{key,bytes:0,n:0,safe:0};e.bytes+=+c.bytes||+c.size||0;e.n++;if(c.safe||c.level==='safe')e.safe++;m.set(key,e);}
 return [...m.values()].sort((a,b)=>b.bytes-a.bytes);}
async function render(){const d=await data();const gs=groups(d.cand);const total=gs.reduce((s,x)=>s+x.bytes,0);
 const quiz=JSON.parse(localStorage.getItem('b5-quiz')||'{}');
 const freed=d.hist.filter(h=>/purge|reclaim|delete/i.test(h.action||h.kind||'')).reduce((s,h)=>s+(+h.bytes||0),0);
 const hour=new Date().getHours();const brief=hour<12?'早间简报':'晚间简报';
 $('#b5-body').innerHTML=`
 <div class="b5-grid">
 <section class="b5-card"><h3>一页选择题认识你</h3><p class="b5-muted">勾选即校准本体与清理规则，不填表单。</p>
 ${['常用 Agent 工具','项目进行中','成品在文档/桌面','下载可定期清'].map(q=>`<label class="b5-row"><span>${q}</span><input type="checkbox" data-quiz="${q}" ${quiz[q]?'checked':''}></label>`).join('')}</section>
 <section class="b5-card"><h3>清理看板</h3><div class="b5-crumb"><button data-drill="">全部</button>${drill.map((x,i)=>` / <button data-drill="${i}">${esc(x)}</button>`).join('')}</div>
 ${gs.length?gs.map(g=>`<div class="b5-row"><button data-open="${esc(g.key)}">${esc(g.key)}</button><span>${g.n} 项 · ${fmt(g.bytes)} · 安全 ${g.safe}</span></div><div class="b5-bar"><i style="width:${total?Math.max(2,g.bytes/total*100):0}%"></i></div>`).join(''):'<p>暂无候选，先在清理页只读扫描。</p>'}
 <p class="b5-muted">只读呈现，点头才删；隔离不冒充释放空间。</p></section>
 <section class="b5-card"><h3>清理成果页</h3><p>历史记录 ${d.hist.length} 条；真删/回收释放 ${fmt(freed)}。</p>
 ${d.hist.slice(0,5).map(h=>`<div class="b5-row"><span>${esc(h.action||h.kind||'记录')}</span><span>${fmt(h.bytes)}</span></div>`).join('')}</section>
 <section class="b5-card"><h3>可编辑记忆</h3>${d.onto.slice(0,12).map(n=>`<div class="b5-row"><span>${esc(n.kind)} · ${esc(n.label)}</span><span><button data-edit="${esc(n.id)}">改</button> <button data-del="${esc(n.id)}">删</button></span></div>`).join('')||'<p>本体里还没有条目。先连接一个文件夹扫一遍，这里就会有你能改、能删的记忆。</p>'}</section>
 <section class="b5-card"><h3>${brief}</h3><p>任务 ${d.tasks.length} 个；待拍板 ${d.appr.length} 项。</p>
 <p class="b5-muted">${esc((d.carry&&Array.isArray(d.carry.items)&&d.carry.items.length)?('接着做：'+d.carry.items.map(i=>i.title+(i.next?'（下一步：'+i.next+'）':'')).join('；')):(d.night&&d.night.new_memories?('昨夜沉淀 '+d.night.new_memories+' 条新记忆。'):'夜间沉淀后这里显示成长。'))}</p></section>
 <section class="b5-card"><h3>决策快捷回复</h3>${d.appr.length?d.appr.map(a=>`<div class="b5-row"><span>${esc(a.action||a.title||a.summary||a.id)}</span><span><button data-ok="${esc(a.id)}" data-double="${a.needs_double_confirm||a.risk==='L3'?1:0}">批准</button> <button data-no="${esc(a.id)}">拒绝</button></span></div>`).join(''):'<p>没有待拍板事项，少打扰。</p>'}</section>
 </div>`;
 document.querySelectorAll('[data-quiz]').forEach(x=>x.onchange=()=>{quiz[x.dataset.quiz]=x.checked;localStorage.setItem('b5-quiz',JSON.stringify(quiz));});
 document.querySelectorAll('[data-open]').forEach(x=>x.onclick=()=>{drill=x.dataset.open.split('/');render();});
 document.querySelectorAll('[data-drill]').forEach(x=>x.onclick=()=>{drill=x.dataset.drill===''?[]:drill.slice(0,+x.dataset.drill+1);render();});
 document.querySelectorAll('[data-edit]').forEach(x=>x.onclick=async()=>{const v=prompt('改成什么？');if(v){await invoke('cmd_update_ontology_memory',{nodeId:x.dataset.edit,label:v});render();}});
 document.querySelectorAll('[data-del]').forEach(x=>x.onclick=async()=>{if(confirm('删掉这条记忆？删后立即不影响建议。')){await invoke('cmd_delete_ontology_memory',{nodeId:x.dataset.del});render();}});
 document.querySelectorAll('[data-ok]').forEach(x=>x.onclick=async()=>{const dbl=x.dataset.double==='1';if(dbl){if(!await window.confirmHighRisk())return;}else if(!confirm('确认批准这项操作并继续执行？'))return;await invoke('cmd_resolve_approval',{id:x.dataset.ok,approved:true,confirmed:dbl});render();});
 document.querySelectorAll('[data-no]').forEach(x=>x.onclick=async()=>{await invoke('cmd_resolve_approval',{id:x.dataset.no,approved:false,confirmed:true});render();});
}
let firstOpen=false;
function fabLabel(){const t=typeof uiText==='function'?uiText:(x=>x);return t(firstOpen?'零配置开始 · 认识我':'认识我 · 清理看板');}
function mount(){if($('#b5-fab'))return;const b=document.createElement('button');b.id='b5-fab';
 const p=document.createElement('div');p.id='b5-panel';p.hidden=true;
 p.innerHTML='<div class="b5-row"><h2>本体看板</h2><button id="b5-close">关闭</button></div><div id="b5-body">加载中…</div>';
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};p.querySelector('#b5-close').onclick=()=>p.hidden=true;
 // Zero-config first open: no Key/form gate, offer read-only scan once.
 if(!localStorage.getItem('b5-first')){localStorage.setItem('b5-first','1');firstOpen=true;}
 b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();});
}
document.addEventListener('DOMContentLoaded',mount); if(document.readyState!=='loading')mount();
})();
