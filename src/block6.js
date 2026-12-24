// Block6 Orca P0: unified approval inbox, task workspace, annotation, quota, pairing port.
(function(){
const $=s=>document.querySelector(s);const T=s=>typeof uiText==='function'?uiText(s):s;const HE=e=>typeof humanError==='function'?humanError(e):String(e);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const taskStatusLabel=s=>({pending:T('待处理'),running:T('正在处理'),waitapproval:T('等你确认'),wait_approval:T('等你确认'),done:T('已完成'),completed:T('已完成'),failed:T('未完成'),cancelled:T('已停止'),stopped:T('已停止'),paused:T('已暂停')}[s]||T('状态未知'));
const riskLabel=r=>({L0:T('只查看'),L1:T('低风险'),L2:T('需要你确认'),L3:T('重要操作·二次确认')}[r]||T('风险未知'));
async function g(c,a){try{return await invoke(c,a)}catch(e){return null}}
function deadlineText(a){if(!a||!a.expires_at)return'';const t=new Date(a.expires_at);if(isNaN(t))return'';
 const now=new Date(),day=d=>d.getFullYear()+'-'+d.getMonth()+'-'+d.getDate();
 const hm=String(t.getHours()).padStart(2,'0')+':'+String(t.getMinutes()).padStart(2,'0');
 const when=day(t)===day(now)?T('今天')+' '+hm:(day(t)===day(new Date(now.getTime()+864e5))?T('明天')+' '+hm:T('{m}月{d}日 {hm}').replace('{m}',t.getMonth()+1).replace('{d}',t.getDate()).replace('{hm}',hm));
 if(t-now<=0)return T('超时没答应，没做');
 return t-now<=10*60*1000?T('快到时间了：{time} 前不答应就不做了。').replace('{time}',when)
   :T('{time} 前你不答应，这件事就不做了。').replace('{time}',when);}
async function render(){
 const inbox=await g('cmd_get_approval_inbox')||[],timedOut=await g('cmd_get_timed_out_approvals')||[],quota=await g('cmd_get_quota_gauge')||[],
 tasks=await g('cmd_get_tasks')||[],pair=await g('cmd_get_pairing_status');
 $('#b6-body').innerHTML=`<div class="b6-grid">
 <section class="b6-card"><h3>${T('统一审批箱')}</h3><p class="b6-muted">${T('要你拍板的事都在这儿。你不答应，助手就不会做。')}</p>
 ${inbox.length?inbox.map(a=>`<div class="b6-row"><span>[${esc(riskLabel(a.risk))}] ${esc(a.action)}<br><small>${esc(a.detail)}</small><br><small>${esc(deadlineText(a))}</small></span><span><button data-ok="${esc(a.id)}" data-double="${a.needs_double_confirm||a.risk==='L3'?1:0}">${T('批准')}</button> <button data-no="${esc(a.id)}">${T('拒绝')}</button></span></div>`).join(''):'<p>'+T('没有待拍板事项。')+'</p>'}
 ${timedOut.length?`<p class="b6-muted">${T('你不在的时候，有 {n} 件事因为没等到你答应，已经不做了。').replace('{n}',timedOut.length)}</p>`+timedOut.map(a=>`<div class="b6-row"><span>${esc(a.action)}<br><small>${T('你没答应，这件事没做。')}</small></span><span><button data-reapply="${esc(a.id)}">${T('重新申请')}</button></span></div>`).join(''):''}</section>
 <section class="b6-card"><h3>${T('额度油表')}</h3>
 ${quota.length?quota.map(q=>`<div class="b6-row"><span>${esc(q.name||q.agent||'Agent')}</span><span>${q.used}${q.limit!=null?' / '+q.limit+T(' 次（{p}%）').replace('{p}',q.percent):T(' 次 · 未设上限')}${q.warning?T(' · 快用完了'):''}</span></div>${q.limit?`<div class="b6-bar"><i style="width:${Math.min(100,q.percent!=null?q.percent:Math.round(100*(+q.used||0)/q.limit))}%"></i></div>`:''}`).join(''):'<p>'+T('还没有 Agent 用量记录。派一次活之后，这里会显示用了多少、还剩多少。')+'</p>'}
 <p class="b6-muted">${T('后台任务默认限频防偷烧，用量真实读库。')}</p></section>
 <section class="b6-card"><h3>${T('任务隔离区 · 批注验收')}</h3>
 ${tasks.length?tasks.slice(0,10).map(t=>`<div class="b6-row"><span>${esc(t.title)}<br><small>${esc(taskStatusLabel(t.status))}</small></span><span><button data-ws="${esc(t.id)}">${T('隔离区')}</button> <button data-acc="${esc(t.id)}">${T('批注接受')}</button> <button data-rej="${esc(t.id)}">${T('批注打回')}</button></span></div>`).join(''):'<p>'+T('还没有任务。在对话里派一件活，这里就能看它的隔离区并批注验收。')+'</p>'}
 <p class="b6-muted" id="b6-note">${T('每任务独立目录互不污染；成果直接批注，不来回截图。')}</p></section>
 <section class="b6-card"><h3>${T('手机扫码配对')}</h3><p>${esc(pair?pair.note:T('状态未知'))}</p>
 <div class="b6-row"><button id="b6-pair">${T('生成配对码')}</button><button id="b6-revoke">${T('吊销')}</button></div>
 <p class="b6-muted">${T('手机是本体数据来源与随身入口，计算留本机；配对码 10 分钟失效可吊销。手机端未上线前这里只留口，不冒充已连。')}</p></section>
 </div>`;
 const note=m=>{const n=$('#b6-note');if(n)n.textContent=m;};
 // 批准/拒绝失败不许零反馈：禁用同排按钮防连点竞态，失败明说没处理成、卡片保留可重试，成功才报已批准/已拒绝。
 const resolveApproval=async(x,approved,confirmed)=>{const btns=x.parentElement?x.parentElement.querySelectorAll('button'):[];btns.forEach(b=>b.disabled=true);
   try{await invoke('cmd_resolve_approval',{id:approved?x.dataset.ok:x.dataset.no,approved,confirmed});alert(approved?T('已批准，任务继续执行'):T('已拒绝'));}
   catch(e){alert(T('处理失败：')+HE(e));}render();};
 document.querySelectorAll('[data-ok]').forEach(x=>x.onclick=async()=>{const dbl=x.dataset.double==='1';if(dbl){if(!await window.confirmHighRisk())return;}else if(!await confirmInPage(T('确认批准这项操作并继续执行？')))return;await resolveApproval(x,true,dbl);});
 document.querySelectorAll('[data-no]').forEach(x=>x.onclick=async()=>{await resolveApproval(x,false,true);});
 // 重新申请/批注/吊销失败不许零反馈：吊销失败时配对码还有效，必须明说，不能让用户以为已吊销。
 document.querySelectorAll('[data-reapply]').forEach(x=>x.onclick=async()=>{x.disabled=true;try{await invoke('cmd_reapply_approval',{id:x.dataset.reapply});alert(T('已重新申请，等你拍板。'));}catch(e){alert(T('处理失败：')+HE(e));}render();});
 document.querySelectorAll('[data-ws]').forEach(x=>x.onclick=async()=>{const p=await g('cmd_ensure_task_workspace',{taskId:x.dataset.ws});note(p?(T('隔离区：')+p):T('隔离区创建失败'));});
 const ann=(id,decision)=>async()=>{const v=await askInPage({title:decision==='accept'?T('接受批注写什么？'):T('打回原因写什么？'),hint:T('点一个现成的说法填好，可以再改；也可以自己写一句'),multiline:true,chips:(decision==='accept'?['就这样，按这个办','写得好，继续']:['没说清，补充依据再交','方向不对，换个做法']).map(k=>T(k))});if(v){try{await invoke('cmd_annotate_task',{taskId:id,note:v,decision});note(T('批注已记录。'));}catch(e){note(T('批注没记上：')+HE(e));}}};
 document.querySelectorAll('[data-acc]').forEach(x=>x.onclick=ann(x.dataset.acc,'accept'));
 document.querySelectorAll('[data-rej]').forEach(x=>x.onclick=ann(x.dataset.rej,'reject'));
 $('#b6-pair').onclick=async ev=>{ev.target.disabled=true;const s=await g('cmd_create_pairing_code');alert(s?s.note:T('生成失败'));render();};
 $('#b6-revoke').onclick=async ev=>{ev.target.disabled=true;try{await invoke('cmd_revoke_pairing_code');alert(T('配对码已吊销。'));}catch(e){alert(T('没吊销成功，配对码还有效。再试一次。'));}render();};
}
function fabLabel(){return typeof uiText==='function'?uiText('等我拍板'):'等我拍板';}
function mount(){if($('#b6-fab'))return;const b=document.createElement('button');b.id='b6-fab';b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();});
 const p=document.createElement('div');p.id='b6-panel';p.hidden=true;
 const shell=()=>{p.innerHTML='<div class="b6-row"><h2>'+T('等我拍板与任务')+'</h2><button id="b6-close">'+T('关闭')+'</button></div><div id="b6-body">'+T('加载中…')+'</div>';
  p.querySelector('#b6-close').onclick=()=>p.hidden=true;};
 shell();
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};
 window.addEventListener('languagechange-ui',()=>{shell();if(!p.hidden)render();});}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
