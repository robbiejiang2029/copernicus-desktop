// Block7: 夜里整理 / 第二天成长简报 / 用量花费（前端模块，数据真实聚合，缺后端时如实标注）
(function(){
const $=s=>document.querySelector(s);const T=s=>typeof uiText==='function'?uiText(s):s;const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){return null}}
// 保存类命令成功也回空，g() 的 null 分不清成败，必须直调判错，失败不许报已保存。
async function call(c,a){try{await invoke(c,a);return true}catch(e){return false}}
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
 <section class="b7-card"><h3>${T('夜间沉淀')}</h3>
 <p class="b7-muted">${T('夜里默默整理：当天任务、待拍板、清理结果沉淀进本体，第二天给你成长简报。只在你设定的时间跑，不打扰。')}</p>
 <div class="b7-row"><span>${T('状态')}</span><strong>${on?T('已开启'):T('已关闭')}</strong></div>
 <div class="b7-row"><label>${T('沉淀时间')} <select id="b7-hour">${[0,1,2,3,4,5].map(h=>`<option value="${h}"${h===hour?' selected':''}>${T('凌晨 {h} 点').replace('{h}',h)}</option>`).join('')}</select></label>
 <button id="b7-toggle">${on?T('关闭'):T('开启')}</button></div>
 <p class="b7-muted" id="b7-note">${night?T('后端已接通：安静时段 {a}:00–{b}:00，待处理建议 {n} 条').replace('{a}',night.start_hour).replace('{b}',night.end_hour).replace('{n}',night.open_suggestions)+(night.last_run_date?T('，上次沉淀 {d}').replace('{d}',esc(night.last_run_date)):T('，还没跑过'))+T('。机器休眠时不跑，醒来补跑。'):T('后端状态读取失败，设置暂存本机。')}</p></section>
 <section class="b7-card"><h3>${T('第二天成长简报')}</h3>
 <div class="b7-row"><span>${T('已完成任务')}</span><strong>${done} / ${tasks.length}</strong></div>
 <div class="b7-row"><span>${T('待你拍板')}</span><strong>${T('{n} 件').replace('{n}',inbox.length)}</strong></div>
 <div class="b7-row"><span>${T('最近任务')}</span><span>${tasks.slice(0,3).map(t=>esc(t.title)).join('、')||T('暂无')}</span></div>
 <p class="b7-muted">${T('数字来自真实任务与审批记录；模型生成的成长叙述接通后在此呈现，不编造。')}</p></section>
 <section class="b7-card"><h3>${T('用量花费')}</h3>
 <div class="b7-row"><span>${T('Agent 已用总量')}</span><strong>${T('{n} 次').replace('{n}',used)}</strong></div>
 <div class="b7-row"><span>${T('有上限的 Agent')}</span><strong>${T('{n} 个').replace('{n}',capped.length)}${pct!=null?T(' · 总用量 {p}%').replace('{p}',pct):''}</strong></div>
 ${quota.map(q=>`<div class="b7-row"><span>${esc(q.name||q.agent||'Agent')}</span><span>${q.used}${q.limit!=null?' / '+q.limit+'（'+q.percent+'%）':T(' 次 · 未设上限')}${q.warning?T(' · 快用完了'):''}</span></div>`).join('')||'<p>'+T('还没有计量记录。用过模型之后，这里会显示真实用量，不估算。')+'</p>'}
 <p class="b7-muted">${T('计量真实读库；token 级费用计量接通前不显示金额，不估算冒充。')}</p></section>
 </div>`;
 $('#b7-toggle').onclick=async ev=>{const v=!on;ev.target.disabled=true;const okSave=await call('cmd_set_nightly_config',{enabled:v,startHour:hour,endHour:(hour+5)%24});if(okSave){c.on=v;save(c);render();}else{ev.target.disabled=false;$('#b7-note').textContent=T('没保存成功，设置还是原来的。再试一次。');}};
 const run=document.createElement('button');run.textContent=T('现在沉淀一次');run.onclick=async()=>{run.disabled=true;run.textContent=T('沉淀中…');const r=await g('cmd_run_nightly_now');run.textContent=r?T('沉淀完成'):T('沉淀失败，看日志');setTimeout(render,1200);};$('#b7-note').before(run);
 $('#b7-hour').onchange=async e=>{const h=+e.target.value;e.target.disabled=true;const okSave=await call('cmd_set_nightly_config',{enabled:on,startHour:h,endHour:(h+5)%24});e.target.disabled=false;if(okSave){c.hour=h;save(c);$('#b7-note').textContent=T('已保存到后端：每天凌晨 {h} 点开始沉淀。').replace('{h}',h);}else{e.target.value=String(hour);$('#b7-note').textContent=T('没保存成功，设置还是原来的。再试一次。');}};
}
function fabLabel(){return typeof uiText==='function'?uiText('夜里整理'):'夜里整理';}
function mount(){if($('#b7-fab'))return;const b=document.createElement('button');b.id='b7-fab';b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();});
 const p=document.createElement('div');p.id='b7-panel';p.hidden=true;
 const shell=()=>{p.innerHTML='<div class="b7-row"><h2>'+T('夜里整理')+'</h2><button id="b7-close">'+T('关闭')+'</button></div><div id="b7-body">'+T('加载中…')+'</div>';
  p.querySelector('#b7-close').onclick=()=>p.hidden=true;};
 shell();
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};
 window.addEventListener('languagechange-ui',()=>{shell();if(!p.hidden)render();});}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
