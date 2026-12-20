// Block6 Orca P0: unified approval inbox, task workspace, annotation, quota, pairing port.
(function(){
const $=s=>document.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){return null}}
async function render(){
 const inbox=await g('cmd_get_approval_inbox')||[],quota=await g('cmd_get_quota_gauge')||[],
 tasks=await g('cmd_get_tasks')||[],pair=await g('cmd_get_pairing_status');
 $('#b6-body').innerHTML=`<div class="b6-grid">
 <section class="b6-card"><h3>统一审批箱</h3><p class="b6-muted">所有 Agent 要你拍板的事都在这一处，不用逐个找。</p>
 ${inbox.length?inbox.map(a=>`<div class="b6-row"><span>[${esc(a.risk)}] ${esc(a.action)}<br><small>${esc(a.detail)}</small></span><span><button data-ok="${esc(a.id)}">批准</button> <button data-no="${esc(a.id)}">拒绝</button></span></div>`).join(''):'<p>没有待拍板事项。</p>'}</section>
 <section class="b6-card"><h3>额度油表</h3>
 ${quota.length?quota.map(q=>`<div class="b6-row"><span>${esc(q.name)}</span><span>${q.used}${q.limit!=null?' / '+q.limit+' 次（'+q.percent+'%）':' 次 · 未设上限'}${q.warning?' ⚠ 快用完':''}</span></div>${q.percent!=null?`<div class="b6-bar"><i style="width:${Math.min(100,q.percent)}%"></i></div>`:''}`).join(''):'<p>暂无 Agent 额度记录。</p>'}
 <p class="b6-muted">后台任务默认限频防偷烧，用量真实读库。</p></section>
 <section class="b6-card"><h3>任务隔离区 · 批注验收</h3>
 ${tasks.length?tasks.slice(0,10).map(t=>`<div class="b6-row"><span>${esc(t.title)}<br><small>${esc(t.status)}</small></span><span><button data-ws="${esc(t.id)}">隔离区</button> <button data-acc="${esc(t.id)}">批注接受</button> <button data-rej="${esc(t.id)}">批注打回</button></span></div>`).join(''):'<p>暂无任务。</p>'}
 <p class="b6-muted" id="b6-note">每任务独立目录互不污染；成果直接批注，不来回截图。</p></section>
 <section class="b6-card"><h3>手机扫码配对</h3><p>${esc(pair?pair.note:'状态未知')}</p>
 <div class="b6-row"><button id="b6-pair">生成配对码</button><button id="b6-revoke">吊销</button></div>
 <p class="b6-muted">手机是本体数据来源与随身入口，计算留本机；配对码 10 分钟失效可吊销。手机端未上线前这里只留口，不冒充已连。</p></section>
 </div>`;
 const note=m=>{const n=$('#b6-note');if(n)n.textContent=m;};
 document.querySelectorAll('[data-ok]').forEach(x=>x.onclick=async()=>{await invoke('cmd_resolve_approval',{id:x.dataset.ok,approved:true,confirmed:true});render();});
 document.querySelectorAll('[data-no]').forEach(x=>x.onclick=async()=>{await invoke('cmd_resolve_approval',{id:x.dataset.no,approved:false,confirmed:true});render();});
 document.querySelectorAll('[data-ws]').forEach(x=>x.onclick=async()=>{const p=await g('cmd_ensure_task_workspace',{taskId:x.dataset.ws});note(p?('隔离区：'+p):'隔离区创建失败');});
 const ann=(id,decision)=>async()=>{const v=prompt(decision==='accept'?'接受批注写什么？':'打回原因写什么？');if(v){await invoke('cmd_annotate_task',{taskId:id,note:v,decision});note('批注已记录。');}};
 document.querySelectorAll('[data-acc]').forEach(x=>x.onclick=ann(x.dataset.acc,'accept'));
 document.querySelectorAll('[data-rej]').forEach(x=>x.onclick=ann(x.dataset.rej,'reject'));
 $('#b6-pair').onclick=async()=>{const s=await g('cmd_create_pairing_code');alert(s?s.note:'生成失败');render();};
 $('#b6-revoke').onclick=async()=>{await g('cmd_revoke_pairing_code');render();};
}
function mount(){if($('#b6-fab'))return;const b=document.createElement('button');b.id='b6-fab';b.textContent='审批箱 · 任务区';
 const p=document.createElement('div');p.id='b6-panel';p.hidden=true;
 p.innerHTML='<div class="b6-row"><h2>多智能体协同</h2><button id="b6-close">关闭</button></div><div id="b6-body">加载中…</div>';
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};p.querySelector('#b6-close').onclick=()=>p.hidden=true;}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
