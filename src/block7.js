// Block7: 夜间沉淀 / 第二天成长简报 / 预算计量（前端模块，数据真实聚合，缺后端时如实标注）
(function(){
const $=s=>document.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){return null}}
const KEY='copernicus-night-settle';
function cfg(){try{return JSON.parse(localStorage.getItem(KEY))||{on:true,hour:2}}catch(e){return{on:true,hour:2}}}
function save(c){localStorage.setItem(KEY,JSON.stringify(c))}
async function render(){
 const tasks=await g('cmd_get_tasks')||[],quota=await g('cmd_get_quota_gauge')||[],
 inbox=await g('cmd_get_approval_inbox')||[],night=await g('cmd_get_nightly_status'),c=cfg();
 const on=night?night.enabled:c.on, hour=night?night.start_hour:c.hour;
 const done=tasks.filter(t=>/done|completed|完成/.test(String(t.status||''))).length;
 const used=quota.reduce((s,q)=>s+(+q.used||0),0);
 const capped=quota.filter(q=>q.limit!=null);
 const pct=capped.length?Math.round(100*capped.reduce((s,q)=>s+(+q.used||0),0)/capped.reduce((s,q)=>s+(+q.limit||0),0)):null;
 $('#b7-body').innerHTML=`<div class="b7-grid">
 <section class="b7-card"><h3>夜间沉淀</h3>
 <p class="b7-muted">夜里默默整理：当天任务、待拍板、清理结果沉淀进本体，第二天给你成长简报。只在你设定的时间跑，不打扰。</p>
 <div class="b7-row"><span>状态</span><strong>${on?'已开启':'已关闭'}</strong></div>
 <div class="b7-row"><label>沉淀时间 <select id="b7-hour">${[0,1,2,3,4,5].map(h=>`<option value="${h}"${h===hour?' selected':''}>凌晨 ${h} 点</option>`).join('')}</select></label>
 <button id="b7-toggle">${on?'关闭':'开启'}</button></div>
 <p class="b7-muted" id="b7-note">${night?('后端已接通：安静时段 '+night.start_hour+':00–'+night.end_hour+':00，待处理建议 '+night.open_suggestions+' 条'+(night.last_run_date?'，上次沉淀 '+esc(night.last_run_date):'，还没跑过')+'。机器休眠时不跑，醒来补跑。'):'后端状态读取失败，设置暂存本机。'}</p></section>
 <section class="b7-card"><h3>第二天成长简报</h3>
 <div class="b7-row"><span>已完成任务</span><strong>${done} / ${tasks.length}</strong></div>
 <div class="b7-row"><span>待你拍板</span><strong>${inbox.length} 件</strong></div>
 <div class="b7-row"><span>最近任务</span><span>${tasks.slice(0,3).map(t=>esc(t.title)).join('、')||'暂无'}</span></div>
 <p class="b7-muted">数字来自真实任务与审批记录；模型生成的成长叙述接通后在此呈现，不编造。</p></section>
 <section class="b7-card"><h3>预算计量</h3>
 <div class="b7-row"><span>Agent 已用总量</span><strong>${used} 次</strong></div>
 <div class="b7-row"><span>有上限的 Agent</span><strong>${capped.length} 个${pct!=null?' · 总用量 '+pct+'%':''}</strong></div>
 ${quota.map(q=>`<div class="b7-row"><span>${esc(q.name||q.agent||'Agent')}</span><span>${q.used}${q.limit!=null?' / '+q.limit+'（'+q.percent+'%）':' 次 · 未设上限'}${q.warning?' · 快用完了':''}</span></div>`).join('')||'<p>还没有计量记录。用过模型之后，这里会显示真实用量，不估算。</p>'}
 <p class="b7-muted">计量真实读库；token 级费用计量接通前不显示金额，不估算冒充。</p></section>
 </div>`;
 $('#b7-toggle').onclick=async()=>{const v=!on;c.on=v;save(c);await g('cmd_set_nightly_config',{enabled:v,startHour:hour,endHour:(hour+5)%24});render();};
 const run=document.createElement('button');run.textContent='现在沉淀一次';run.onclick=async()=>{run.disabled=true;run.textContent='沉淀中…';const r=await g('cmd_run_nightly_now');run.textContent=r?'沉淀完成':'沉淀失败，看日志';setTimeout(render,1200);};$('#b7-note').before(run);
 $('#b7-hour').onchange=async e=>{c.hour=+e.target.value;save(c);await g('cmd_set_nightly_config',{enabled:on,startHour:c.hour,endHour:(c.hour+5)%24});$('#b7-note').textContent='已保存到后端：每天凌晨 '+c.hour+' 点开始沉淀。';};
}
function fabLabel(){return typeof uiText==='function'?uiText('夜间沉淀 · 成长'):'夜间沉淀 · 成长';}
function mount(){if($('#b7-fab'))return;const b=document.createElement('button');b.id='b7-fab';b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();});
 const p=document.createElement('div');p.id='b7-panel';p.hidden=true;
 p.innerHTML='<div class="b7-row"><h2>夜间沉淀与成长</h2><button id="b7-close">关闭</button></div><div id="b7-body">加载中…</div>';
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};p.querySelector('#b7-close').onclick=()=>p.hidden=true;}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
