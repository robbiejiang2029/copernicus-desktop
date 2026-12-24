
// Block5 competitor P0 absorption, around ontology. No fake data: all numbers from invokes.
// P0-1 记忆新鲜度+导入先审后存；P0-4 成果数字回链证据、简报数字点开明细。
(function(){
const $=s=>document.querySelector(s);const T=s=>typeof uiText==='function'?uiText(s):s; const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HE=e=>typeof humanError==='function'?humanError(e):String(e);
const taskStatusLabel=s=>({pending:T('待处理'),running:T('正在处理'),waitapproval:T('等你确认'),wait_approval:T('等你确认'),done:T('已完成'),completed:T('已完成'),failed:T('未完成'),cancelled:T('已停止'),stopped:T('已停止'),paused:T('已暂停')}[s]||T('状态未知'));
const fmt=b=>{b=+b||0;const u=['B','KB','MB','GB','TB'];let i=0;while(b>=1024&&i<4){b/=1024;i++}return b.toFixed(i?1:0)+' '+u[i]};
const when=s=>String(s||'').slice(0,16).replace('T',' ');
let drill=[], outcomeClass=null, outcomeBatch=null, outcomeItems=null;
let briefOpen=null, editingId=null, deletingId=null, pasteOpen=false, note='';
async function data(){const g=async(c,a)=>{try{return await invoke(c,a)}catch(e){return null}};
 return {cand:((await g('cmd_list_cleaner_candidates'))?.items)||[],
 outcome:await g('cmd_cleaner_outcome_summary'),
 fresh:await g('cmd_list_memory_freshness'),
 pending:await g('cmd_list_pending_memory_imports'),
 appr:await g('cmd_get_pending_approvals')||[],timedOut:await g('cmd_get_timed_out_approvals')||[],
 tasks:await g('cmd_get_tasks')||[],carry:await g('cmd_get_day_carryover'),night:await g('cmd_get_nightly_status'),
 nightSug:await g('cmd_list_nightly_suggestions')||[]};}
function groups(cand){const m=new Map();for(const c of cand){const p=String(c.path||'');const parts=p.split(/[\\/]/).filter(Boolean);
 const key=drill.length?parts.slice(0,drill.length+1).join('/'):(c.category||parts[0]||T('其他'));
 if(drill.length&&!p.replace(/\\/g,'/').includes(drill.join('/')))continue;
 const e=m.get(key)||{key,bytes:0,n:0,safe:0};e.bytes+=+c.bytes||+c.size||0;e.n++;if(c.safe||c.level==='safe')e.safe++;m.set(key,e);}
 return [...m.values()].sort((a,b)=>b.bytes-a.bytes);}
function sourceText(k){k=String(k||'unknown');
 if(k==='user_said')return T('你亲口说的');
 if(k==='file')return T('从你的文件里看到的');
 if(k==='channel')return T('从连接的服务里看到的');
 if(k==='import:backup')return T('从备份文件导入的');
 if(k.startsWith('import:'))return T('从{name}搬来的').replace('{name}',k.slice(7));
 return T('来源没记清');}
function ageText(m){if(!m.confirmed_known)return T('确认时间未知');
 const d=+m.age_days||0;
 if(d===0)return T('今天确认过');
 if(d<=7)return T('上周内确认过');
 if(d<30)return T('{n} 天前确认过').replace('{n}',d);
 return T('{n} 个月没确认了').replace('{n}',Math.max(1,Math.round(d/30)));}
function tierText(t){return t==='fresh'?T('还新鲜'):t==='aging'?T('有点旧了'):T('该确认一下了');}
function memoryRow(m){
 if(editingId===m.id)return `<div class="b5-row"><input id="b5-edit-input" value="${esc(m.label)}" style="flex:1;min-width:160px"><span><button data-edit-save="${esc(m.id)}">${T('保存')}</button> <button data-edit-cancel="1">${T('取消')}</button></span></div>`;
 if(deletingId===m.id)return `<div class="b5-row"><span>${T('删掉这条记忆？删后助手马上就不用它了。')}</span><span><button data-del-yes="${esc(m.id)}">${T('删掉这条')}</button> <button data-del-no="1">${T('取消')}</button></span></div>`;
 return `<div class="b5-row"><span>${esc(m.label)}<br><small class="b5-muted">${esc(sourceText(m.source_key))} · ${esc(ageText(m))} · ${esc(tierText(m.tier))}</small></span>
 <span><button data-fresh="${esc(m.id)}">${T('还对')}</button> <button data-edit="${esc(m.id)}">${T('改')}</button> <button data-del="${esc(m.id)}">${T('删')}</button></span></div>`;}
function outcomeSection(d){
 const o=d.outcome;
 if(!o)return `<section class="b5-card"><h3>${T('清理成果页')}</h3><p>${T('成果数字没读出来，关掉重开试试；你的文件不受影响。')}</p></section>`;
 const rows=[];
 if(o.freed.count)rows.push(`<div class="b5-row"><span>${T('已经真正腾出 {size}（{n} 件）').replace('{size}',fmt(o.freed.bytes)).replace('{n}',o.freed.count)}</span><button data-outcome="freed">${T('看看删了什么')}</button></div>`);
 if(o.quarantined_now.count)rows.push(`<div class="b5-row"><span>${T('先放进隔离区 {size}（{n} 件），还没真正腾出空间').replace('{size}',fmt(o.quarantined_now.bytes)).replace('{n}',o.quarantined_now.count)}</span><button data-outcome="quarantined">${T('看看都有什么')}</button></div>`);
 if(o.restored.count)rows.push(`<div class="b5-row"><span>${T('已恢复 {n} 件').replace('{n}',o.restored.count)}</span><button data-outcome="restored">${T('看看恢复了什么')}</button></div>`);
 if(o.other.count)rows.push(`<div class="b5-row"><span>${T('其他记录 {n} 件').replace('{n}',o.other.count)}</span><button data-outcome="other">${T('看看')}</button></div>`);
 let detail='';
 if(outcomeClass){
  const batches=(o.batches||[]).filter(b=>b.class===outcomeClass);
  if(!outcomeBatch){
   detail=`<div class="b5-evidence"><p class="b5-muted">${T('依据在这儿，按批次看：')}</p>`+
    batches.map(b=>`<div class="b5-row"><button data-batch="${esc(b.batch_key)}">${esc(when(b.at))}</button><span>${T('{n} 件 · {size}').replace('{n}',b.count).replace('{size}',fmt(b.bytes))}${b.early_record?' · '+T('早期记录，明细不全'):''}</span></div>`).join('')+'</div>';
  }else if(outcomeItems){
   const statusText=k=>k==='deleted_record_only'?T('已删除，只能看记录'):k==='in_quarantine_restorable'?T('在隔离区，还能恢复'):k==='restored'?T('已恢复'):T('其他记录');
   detail=`<div class="b5-evidence"><div class="b5-row"><button data-batch-back="1">${T('返回批次')}</button><span>${T('共 {n} 件').replace('{n}',outcomeItems.total)}${outcomeItems.total>outcomeItems.items.length?' · '+T('只显示前 {n} 件').replace('{n}',outcomeItems.items.length):''}</span></div>`+
    outcomeItems.items.map(i=>`<div class="b5-row"><span class="b5-path">${esc(i.item_path)}<br><small class="b5-muted">${esc(when(i.at))} · ${esc(statusText(i.status_key))}${i.early_record?' · '+T('早期记录，明细不全'):''}</small></span><span>${fmt(i.bytes)}${i.status_key==='in_quarantine_restorable'&&i.dest_path?' <button data-restore="'+esc(i.dest_path)+'">'+T('恢复')+'</button>':''}</span></div>`).join('')+'</div>';
  }
 }
 return `<section class="b5-card"><h3>${T('清理成果页')}</h3>
 ${rows.length?rows.join(''):'<p>'+T('还没有清理成果。先扫一遍、隔离一批，这里会分开告诉你隔离了多少、真正腾出了多少。')+'</p>'}
 <p class="b5-muted">${T('隔离还没真正腾出空间，30 天后真删才释放。')}</p>${detail}</section>`;}
function briefSection(d){
 const hour=new Date().getHours();const brief=hour<12?T('早间简报'):T('晚间简报');
 const stale=d.fresh?d.fresh.stale_count:0;
 const reviewIds=d.fresh?d.fresh.review_batch_ids||[]:[];
 const reviewItems=(d.fresh?d.fresh.items||[]:[]).filter(m=>reviewIds.includes(m.id));
 const nightN=d.night?+d.night.open_suggestions||0:0;
 let detail='';
 if(briefOpen==='tasks')detail=d.tasks.length?d.tasks.slice(0,20).map(t=>`<div class="b5-row"><span>${esc(t.title||t.id)}</span><span class="b5-muted">${esc(taskStatusLabel(t.status))}</span></div>`).join(''):'<p>'+T('现在没有任务。')+'</p>';
 if(briefOpen==='appr')detail=d.appr.length?d.appr.map(a=>`<div class="b5-row"><span>${esc(a.action||a.title||a.summary||a.id)}</span></div>`).join(''):'<p>'+T('没有待拍板事项，少打扰。')+'</p>';
 if(briefOpen==='stale')detail=reviewItems.map(m=>`<div class="b5-row"><span>${esc(m.label)}<br><small class="b5-muted">${esc(sourceText(m.source_key))} · ${esc(ageText(m))}</small></span></div>`).join('')+
  (reviewIds.length?`<div class="b5-row"><button data-fresh-all="1">${T('都还对')}</button><span class="b5-muted">${T('一次最多确认 5 条，剩下的明天再提醒。')}</span></div>`:'');
 if(briefOpen==='night')detail=d.nightSug.length?d.nightSug.slice(0,20).map(s=>`<div class="b5-row"><span>${esc(s.label||s.detail||s.id)}</span></div>`).join(''):'<p>'+T('夜间整理暂时没有建议。')+'</p>';
 return `<section class="b5-card"><h3>${brief}</h3>
 <div class="b5-row"><span>${T('任务 {n} 个').replace('{n}',d.tasks.length)}</span><button data-brief="tasks">${T('看看任务')}</button></div>
 <div class="b5-row"><span>${T('待拍板 {n} 项').replace('{n}',d.appr.length)}</span><button data-brief="appr">${T('去看看')}</button></div>
 ${d.timedOut.length?`<p>${T('有 {n} 件事因为没等到你答应，已经不做了，可在审批箱重新申请。').replace('{n}',d.timedOut.length)}</p>`:''}
 ${stale?`<div class="b5-row"><span>${T('有 {n} 条记忆很久没确认了，看看还对不对').replace('{n}',stale)}</span><button data-brief="stale">${T('去确认')}</button></div>`:''}
 ${nightN?`<div class="b5-row"><span>${T('夜间整理有 {n} 条建议等你看').replace('{n}',nightN)}</span><button data-brief="night">${T('看看建议')}</button></div>`:''}
 <p class="b5-muted">${esc((d.carry&&Array.isArray(d.carry.items)&&d.carry.items.length)?(T('接着做：')+d.carry.items.map(i=>i.title+(i.next?T('（下一步：{next}）').replace('{next}',i.next):'')).join('；')):T('夜间沉淀后这里显示成长。'))}</p>
 ${detail}</section>`;}
async function render(){const d=await data();const gs=groups(d.cand);const total=gs.reduce((s,x)=>s+x.bytes,0);
 const quiz=JSON.parse(localStorage.getItem('b5-quiz')||'{}');
 const mem=d.fresh?d.fresh.items||[]:[];
 const pend=d.pending?d.pending.pending||[]:[];
 $('#b5-body').innerHTML=`
 ${note?`<p class="b5-note">${esc(note)}</p>`:''}
 <div class="b5-grid">
 <section class="b5-card"><h3>${T('一页选择题认识你')}</h3><p class="b5-muted">${T('勾选即校准本体与清理规则，不填表单。')}</p>
 ${['常用 Agent 工具','项目进行中','成品在文档/桌面','下载可定期清'].map(q=>`<label class="b5-row"><span>${T(q)}</span><input type="checkbox" data-quiz="${q}" ${quiz[q]?'checked':''}></label>`).join('')}</section>
 <section class="b5-card"><h3>${T('垃圾清理概况')}</h3><div class="b5-crumb"><button data-drill="">${T('全部')}</button>${drill.map((x,i)=>` / <button data-drill="${i}">${esc(x)}</button>`).join('')}</div>
 ${gs.length?gs.map(g=>`<div class="b5-row"><button data-open="${esc(g.key)}">${esc(g.key)}</button><span>${T('{n} 项 · {size} · 安全 {safe}').replace('{n}',g.n).replace('{size}',fmt(g.bytes)).replace('{safe}',g.safe)}</span></div><div class="b5-bar"><i style="width:${total?Math.max(2,g.bytes/total*100):0}%"></i></div>`).join(''):'<p>'+T('还没扫出垃圾。点顶栏「AI 清理」扫一遍看看。')+'</p>'}
 <p class="b5-muted">${T('只读呈现，点头才删；隔离不冒充释放空间。')}</p></section>
 ${outcomeSection(d)}
 <section class="b5-card"><h3>${T('助手记得你的事')}</h3><p class="b5-muted">${T('可编辑记忆')}</p>
 ${mem.length?mem.slice(0,12).map(memoryRow).join(''):'<p>'+T('本体里还没有条目。先连接一个文件夹扫一遍，这里就会有你能改、能删的记忆。')+'</p>'}
 <div class="b5-row"><button id="b5-import-file">${T('把以前用的 AI 认识你的东西搬过来')}</button><button id="b5-import-paste">${T('粘贴也可以')}</button></div>
 ${pasteOpen?`<textarea id="b5-paste" rows="4" style="width:100%" placeholder="${esc(T('一行一条，粘贴到这里'))}"></textarea><div class="b5-row"><button id="b5-paste-go">${T('搬过来')}</button></div>`:''}
 ${pend.length?`<h4>${T('等你点头的记忆')}</h4><p class="b5-muted">${T('这些还没存进你的本体。你点头的才算数，不点头的助手不会用。')}</p>
 ${pend.map(p=>`<label class="b5-row"><span><input type="checkbox" data-pending="${esc(p.id)}" checked> ${esc(p.label)}${p.conflict_label?`<br><small class="b5-muted">${T('和你已有的「{label}」说法不一样，存下来会以搬来的为准。').replace('{label}',esc(p.conflict_label))}</small>`:''}</span></label>`).join('')}
 <div class="b5-row"><button id="b5-pending-yes">${T('选中的都存下来')}</button><button id="b5-pending-no">${T('都不要了')}</button></div>`:''}
 </section>
 ${briefSection(d)}
 <section class="b5-card"><h3>${T('决策快捷回复')}</h3>${d.appr.length?d.appr.map(a=>`<div class="b5-row"><span>${esc(a.action||a.title||a.summary||a.id)}</span><span><button data-ok="${esc(a.id)}" data-double="${a.needs_double_confirm||a.risk==='L3'?1:0}">${T('批准')}</button> <button data-no="${esc(a.id)}">${T('拒绝')}</button></span></div>`).join(''):'<p>'+T('没有待拍板事项，少打扰。')+'</p>'}</section>
 </div>`;
 const on=(sel,fn)=>document.querySelectorAll(sel).forEach(x=>x.onclick=()=>fn(x));
 document.querySelectorAll('[data-quiz]').forEach(x=>x.onchange=()=>{quiz[x.dataset.quiz]=x.checked;localStorage.setItem('b5-quiz',JSON.stringify(quiz));});
 on('[data-open]',x=>{drill=x.dataset.open.split('/');render();});
 on('[data-drill]',x=>{drill=x.dataset.drill===''?[]:drill.slice(0,+x.dataset.drill+1);render();});
 on('[data-outcome]',async x=>{outcomeClass=outcomeClass===x.dataset.outcome?null:x.dataset.outcome;outcomeBatch=null;outcomeItems=null;render();});
 // 异步动作点击即禁用防连点重复提交（恢复/导入/待确认处理重复执行会重复搬记忆或重复处理）；render 重建 DOM 后恢复。
 on('[data-batch]',async x=>{x.disabled=true;outcomeBatch=x.dataset.batch;
   try{outcomeItems=await invoke('cmd_list_cleaner_outcome_items',{class:outcomeClass,batchKey:outcomeBatch,limit:100,offset:0});}
   catch(e){note=HE(e);}render();});
 on('[data-batch-back]',()=>{outcomeBatch=null;outcomeItems=null;render();});
 on('[data-restore]',async x=>{x.disabled=true;try{const r=await invoke('cmd_cleaner_restore',{paths:[x.dataset.restore]});
   note=r&&r.restored?T('已恢复，文件放回原处了。'):T('没恢复成功，文件还在隔离区。');}
   catch(e){note=HE(e);}outcomeBatch=null;outcomeItems=null;render();});
 on('[data-brief]',x=>{briefOpen=briefOpen===x.dataset.brief?null:x.dataset.brief;render();});
 on('[data-fresh]',async x=>{x.disabled=true;try{await invoke('cmd_confirm_memory_fresh',{nodeIds:[x.dataset.fresh]});note=T('好，这条记下了，还对。');}catch(e){note=HE(e);}render();});
 on('[data-fresh-all]',async x=>{x.disabled=true;const ids=d.fresh?d.fresh.review_batch_ids||[]:[];
   try{await invoke('cmd_confirm_memory_fresh',{nodeIds:ids});note=T('好，这些都还对。');briefOpen=null;}catch(e){note=HE(e);}render();});
 on('[data-edit]',x=>{editingId=x.dataset.edit;deletingId=null;render();});
 on('[data-edit-cancel]',()=>{editingId=null;render();});
 on('[data-edit-save]',async x=>{const v=($('#b5-edit-input')||{}).value||'';
   if(!v.trim()){note=T('记忆不能为空。');render();return;}
   x.disabled=true;try{await invoke('cmd_update_ontology_memory',{nodeId:x.dataset.editSave,label:v.trim()});editingId=null;note=T('改好了。');}catch(e){note=HE(e);}render();});
 on('[data-del]',x=>{deletingId=x.dataset.del;editingId=null;render();});
 on('[data-del-no]',()=>{deletingId=null;render();});
 on('[data-del-yes]',async x=>{x.disabled=true;try{await invoke('cmd_delete_ontology_memory',{nodeId:x.dataset.delYes});deletingId=null;note=T('删掉了。');}catch(e){note=HE(e);}render();});
 const importBtn=$('#b5-import-file');
 if(importBtn)importBtn.onclick=async()=>{importBtn.disabled=true;try{
   const path=await invoke('cmd_pick_memory_import_source');
   if(!path){note=T('已取消搬家。');render();return;}
   const r=await invoke('cmd_import_external_memory_preview',{path,text:null});
   note=T('搬来 {n} 条，先放在等你点头区，你点头的才算数。').replace('{n}',r.total)+(r.truncated?T('只搬了前 500 条，剩下的没搬。'):'');
 }catch(e){note=HE(e);}render();};
 const pasteBtn=$('#b5-import-paste');
 if(pasteBtn)pasteBtn.onclick=()=>{pasteOpen=!pasteOpen;render();};
 const pasteGo=$('#b5-paste-go');
 if(pasteGo)pasteGo.onclick=async()=>{const text=($('#b5-paste')||{}).value||'';
   if(!text.trim()){note=T('先粘贴几条记忆，一行一条。');render();return;}
   pasteGo.disabled=true;
   try{const r=await invoke('cmd_import_external_memory_preview',{path:null,text});
   pasteOpen=false;note=T('搬来 {n} 条，先放在等你点头区，你点头的才算数。').replace('{n}',r.total);}
   catch(e){note=HE(e);}render();};
 const resolvePending=async accept=>{
   document.querySelectorAll('#b5-pending-yes,#b5-pending-no').forEach(b=>b.disabled=true);
   const ids=[...document.querySelectorAll('[data-pending]:checked')].map(x=>x.dataset.pending);
   if(!ids.length){note=T('先勾选几条再点。');render();return;}
   try{const r=await invoke('cmd_resolve_pending_memory',{ids,accept});
   note=accept?T('存好了 {n} 条。').replace('{n}',(+r.accepted||0)+(+r.merged||0)):T('好，这些不要了。');}
   catch(e){note=HE(e);}render();};
 const py=$('#b5-pending-yes');if(py)py.onclick=()=>resolvePending(true);
 const pn=$('#b5-pending-no');if(pn)pn.onclick=()=>resolvePending(false);
 // 批准/拒绝失败不许零反馈：禁用同排按钮防连点竞态，失败明说没处理成、卡片保留可重试，成功才报已批准/已拒绝。
 const resolveApproval=async(x,approved,confirmed)=>{const btns=x.parentElement?x.parentElement.querySelectorAll('button'):[];btns.forEach(b=>b.disabled=true);
   try{await invoke('cmd_resolve_approval',{id:approved?x.dataset.ok:x.dataset.no,approved,confirmed});note=approved?T('已批准，任务继续执行'):T('已拒绝');}
   catch(e){note=T('处理失败：')+HE(e);}render();};
 on('[data-ok]',async x=>{const dbl=x.dataset.double==='1';if(dbl){if(!await window.confirmHighRisk())return;}else if(!await confirmInPage(T('确认批准这项操作并继续执行？')))return;await resolveApproval(x,true,dbl);});
 on('[data-no]',async x=>{await resolveApproval(x,false,true);});
}
let firstOpen=false;
function fabLabel(){const t=typeof uiText==='function'?uiText:(x=>x);return t(firstOpen?'先认识我':'认识我');}
function mount(){if($('#b5-fab'))return;const b=document.createElement('button');b.id='b5-fab';
 const p=document.createElement('div');p.id='b5-panel';p.hidden=true;
 const shell=()=>{p.innerHTML='<div class="b5-row"><h2>'+T('认识我')+'</h2><button id="b5-close">'+T('关闭')+'</button></div><div id="b5-body">'+T('加载中…')+'</div>';
  p.querySelector('#b5-close').onclick=()=>p.hidden=true;};
 shell();
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};
 // Zero-config first open: no Key/form gate, offer read-only scan once.
 if(!localStorage.getItem('b5-first')){localStorage.setItem('b5-first','1');firstOpen=true;}
 b.textContent=fabLabel();
 window.addEventListener('languagechange-ui',()=>{b.textContent=fabLabel();shell();if(!p.hidden)render();});
}
document.addEventListener('DOMContentLoaded',mount); if(document.readyState!=='loading')mount();
})();
