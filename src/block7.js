// Block7: 夜间沉淀 / 第二天成长简报 / 预算计量（前端模块，数据真实聚合，缺后端时如实标注）
(function(){
const $=s=>document.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){return null}}
const KEY='copernicus-night-settle';
function cfg(){try{return JSON.parse(localStorage.getItem(KEY))||{on:true,hour:2}}catch(e){return{on:true,hour:2}}}
function save(c){localStorage.setItem(KEY,JSON.stringify(c))}
async function render(){
 const tasks=await g('cmd_get_tasks')||[],quota=await g('cmd_get_quota_gauge')||[],
 inbox=await g('cmd_get_approval_inbox')||[],c=cfg();
 const done=tasks.filter(t=>/done|completed|完成/.test(String(t.status||''))).length;
 const used=quota.reduce((s,q)=>s+(+q.used||0),0);
 const capped=quota.filter(q=>q.limit!=null);
 const pct=capped.length?Math.round(100*capped.reduce((s,q)=>s+(+q.used||0),0)/capped.reduce((s,q)=>s+(+q.limit||0),0)):null;
 $('#b7-body').innerHTML=`<div class="b7-grid">
 <section class="b7-card"><h3>夜间沉淀</h3>
 <p class="b7-muted">夜里默默整理：当天任务、待拍板、清理结果沉淀进本体，第二天给你成长简报。只在你设定的时间跑，不打扰。</p>
 <div class="b7-row"><span>状态</span><strong>${c.on?'已开启':'已关闭'}</strong></div>
 <div class="b7-row"><label>沉淀时间 <select id="b7-hour">${[0,1,2,3,4,5].map(h=>`<option value="${h}"${h===c.hour?' selected':''}>凌晨 ${h} 点</option>`).join('')}</select></label>
 <button id="b7-toggle">${c.on?'关闭':'开启'}</button></div>
 <p class="b7-muted" id="b7-note">设置保存在本机。后端夜间任务未接通前，这里只保存你的选择，不冒充已沉淀。</p></section>
 <section class="b7-card"><h3>第二天成长简报</h3>
 <div class="b7-row"><span>已完成任务</span><strong>${done} / ${tasks.length}</strong></div>
 <div class="b7-row"><span>待你拍板</span><strong>${inbox.length} 件</strong></div>
 <div class="b7-row"><span>最近任务</span><span>${tasks.slice(0,3).map(t=>esc(t.title)).join('、')||'暂无'}</span></div>
 <p class="b7-muted">数字来自真实任务与审批记录；模型生成的成长叙述接通后在此呈现，不编造。</p></section>
 <section class="b7-card"><h3>预算计量</h3>
 <div class="b7-row"><span>Agent 已用总量</span><strong>${used} 次</strong></div>
 <div class="b7-row"><span>有上限的 Agent</span><strong>${capped.length} 个${pct!=null?' · 总用量 '+pct+'%':''}</strong></div>
 ${quota.map(q=>`<div class="b7-row"><span>${esc(q.name||q.agent||'Agent')}</span><span>${q.used}${q.limit!=null?' / '+q.limit+'（'+q.percent+'%）':' 次 · 未设上限'}${q.warning?' ⚠ 快用完':''}</span></div>`).join('')||'<p>暂无计量记录。</p>'}
 <p class="b7-muted">计量真实读库；token 级费用计量接通前不显示金额，不估算冒充。</p></section>
 </div>`;
 $('#b7-toggle').onclick=()=>{c.on=!c.on;save(c);render();};
 $('#b7-hour').onchange=e=>{c.hour=+e.target.value;save(c);$('#b7-note').textContent='已保存：每天凌晨 '+c.hour+' 点沉淀。';};
}
function fabLabel(){return typeof uiText==='function'?uiText('夜间沉淀 · 成长'):'夜间沉淀 · 成长';}
function mount(){if($('#b7-fab'))return;const b=document.createElement('button');b.id='b7-fab';b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();});
 const p=document.createElement('div');p.id='b7-panel';p.hidden=true;
 p.innerHTML='<div class="b7-row"><h2>夜间沉淀与成长</h2><button id="b7-close">关闭</button></div><div id="b7-body">加载中…</div>';
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};p.querySelector('#b7-close').onclick=()=>p.hidden=true;}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
