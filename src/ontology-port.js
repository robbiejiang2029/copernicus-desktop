
// 本体导出导入 + 权限三档 + 职业模板（傻瓜化：点选文件，不手输路径；
// 页面内二次确认，不用原生 confirm/prompt——WebView2 可能抑制）。
// 导出只含节点/关系/正文，不含密钥与通道配置；导入先预览、导入前留
// 快照可撤销。授权三档：只这一次/这个任务里可以/长期可以，默认最严。
(function(){
const $=s=>document.querySelector(s);const T=s=>typeof uiText==='function'?uiText(s):s;const HE=e=>typeof humanError==='function'?humanError(e):String(e);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt=b=>{b=+b||0;const u=['B','KB','MB','GB','TB'];let i=0;while(b>=1024&&i<4){b/=1024;i++}return b.toFixed(i?1:0)+' '+u[i]};
const when=s=>String(s||'').slice(0,16).replace('T',' ');
async function call(c,a){return await invoke(c,a)}
let pending=null; // {kind:'import'|'template'|'undo'|'delete-snapshot', path?, templateId?, label}
let grantTier='once', note='';

function setNote(msg){note=msg;const n=$('#op-note');if(n)n.textContent=msg;}
function showConfirm(text,action){
  pending=action;
  const box=$('#op-confirm');box.hidden=false;
  $('#op-confirm-text').textContent=text;
}
function hideConfirm(){pending=null;const b=$('#op-confirm');if(b)b.hidden=true;}
function scopeText(s){return s==='full_access'?T('完全访问'):s==='workspace'?T('授权目录内'):s==='read_only'?T('只读'):T('访问范围未知');}
function tierText(t){return t==='longterm'?T('长期可以'):t==='task'?T('这个任务里可以'):t==='once'?T('只这一次'):T('授权时长未知');}
function statusText(s){return s==='revoked'?T('已收回'):s==='expired'?T('已过期'):s==='consumed'?T('已用完'):s==='active'?T('生效中'):T('状态未知');}

async function render(){
  const g=async(c,a)=>{try{return await call(c,a)}catch(e){return null}};
  const templates=await g('cmd_list_profession_templates')||[];
  const summary=await g('cmd_ontology_export_summary');
  const grants=(await g('cmd_list_access_grants')||{}).grants||[];
  const adapters=await g('cmd_list_cli_adapters')||[];
  const tasks=(await g('cmd_get_tasks')||[]).filter(t=>!['done','failed','cancelled','completed'].includes(String(t.status||'')));
  const snapshot=await g('cmd_get_ontology_import_snapshot');
  const active=grants.filter(x=>x.status==='active');
  const inactive=grants.filter(x=>x.status!=='active').slice(0,5);
  $('#op-export-summary').textContent=summary
    ?T('里面有 {n} 条记忆、{e} 条关系、{d} 份文件正文。没有密码和密钥，别人拿到这个文件也登不进你的账号。')
      .replace('{n}',summary.nodes).replace('{e}',summary.edges).replace('{d}',summary.documents)
    :T('本体在你自己电脑上，导出成一个文件就能带走、备份、换电脑导入。文件只含节点、关系和已索引正文，不含密钥和通道配置。');
  $('#op-snapshot').innerHTML=snapshot&&snapshot.exists?`
    <div class="op-row"><span>${T('导入前备份：{date} 留的，占 {size}。只留最近一次。').replace('{date}',when(snapshot.snapshot_at)).replace('{size}',fmt(snapshot.snapshot_bytes))}</span>
    <span><button id="op-undo">${T('撤销这次导入，回到导入前')}</button> <button id="op-snapshot-del">${T('删除这份备份')}</button></span></div>`:'';
  const undoBtn=$('#op-undo');
  if(undoBtn)undoBtn.onclick=()=>showConfirm(
    T('撤销这次导入？会回到导入前的样子，导入进来的内容会被去掉。'),{kind:'undo'});
  const delBtn=$('#op-snapshot-del');
  if(delBtn)delBtn.onclick=()=>showConfirm(
    T('删除这份导入前备份？删了就不能再撤销这次导入了。'),{kind:'delete-snapshot'});
  $('#op-grants').innerHTML=`
    ${active.length?active.map(x=>`<div class="op-row"><span>${esc(x.grantee_label||x.grantee)} · ${esc(tierText(x.duration_tier))} · ${esc(scopeText(x.scope))}<br><small class="op-muted">${T('{date} 给的').replace('{date}',when(x.created_at))}</small></span><button data-revoke="${esc(x.id)}">${T('收回')}</button></div>`).join('')
      :'<p class="op-muted">'+T('现在没有谁能动你的东西。')+'</p>'}
    ${inactive.map(x=>`<div class="op-row op-muted"><span>${esc(x.grantee_label||x.grantee)} · ${esc(tierText(x.duration_tier))} · ${esc(statusText(x.status))}</span></div>`).join('')}
    <h4>${T('让它动你的东西吗？')}</h4>
    ${adapters.length?`
    <div class="op-row"><label>${T('给谁')}<select id="op-grant-who">${adapters.map(a=>`<option value="cli_adapter:${esc(a.id)}" data-label="${esc(a.name||a.id)}">${esc(a.name||a.id)}</option>`).join('')}</select></label>
    <label>${T('能动多大范围')}<select id="op-grant-scope">
      <option value="read_only">${T('只读')}</option>
      <option value="workspace">${T('授权目录内')}</option>
      <option value="full_access">${T('完全访问')}</option>
    </select></label></div>
    <div class="op-row" role="radiogroup">
      ${['once','task','longterm'].map(t=>`<button data-tier="${t}" class="${grantTier===t?'op-tier-on':''}">${esc(tierText(t))}</button>`).join('')}
    </div>
    ${grantTier==='task'?`<div class="op-row"><label>${T('哪个任务')}<select id="op-grant-task">${tasks.length?tasks.map(t=>`<option value="${esc(t.id)}">${esc(t.title||t.id)}</option>`).join(''):`<option value="">${T('现在没有进行中的任务')}</option>`}</select></label><span class="op-muted">${T('任务结束，授权自动失效。')}</span></div>`:''}
    ${grantTier==='longterm'?`<p class="op-muted">${T('长期可以的意思是：以后它每次都能动，不再问你。你随时能在这一页收回。')}</p>
    <label class="op-row"><span>${T('我知道，长期授权')}</span><input type="checkbox" id="op-grant-longterm-ok"></label>`:''}
    <div class="op-row"><button id="op-grant-go">${T('就这样授权')}</button><span class="op-muted">${T('默认最严：只这一次，用完就失效。')}</span></div>`
    :'<p class="op-muted">'+T('还没有外部助手。连上一个助手后，这里能给它分档授权。')+'</p>'}`;
  document.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=async()=>{
    b.disabled=true;
    try{await call('cmd_revoke_access_grant',{id:b.dataset.revoke});setNote(T('已收回，马上生效，它再动会被拒绝。'));}
    catch(e){setNote(T('没成功：')+HE(e));}
    render();});
  document.querySelectorAll('[data-tier]').forEach(b=>b.onclick=()=>{grantTier=b.dataset.tier;render();});
  const go=$('#op-grant-go');
  if(go)go.onclick=async()=>{
    go.disabled=true;
    const who=$('#op-grant-who');const scope=$('#op-grant-scope');
    const taskEl=$('#op-grant-task');const okEl=$('#op-grant-longterm-ok');
    try{
      await call('cmd_create_access_grant',{
        grantee:who.value,
        granteeLabel:who.selectedOptions[0]?.dataset.label||who.value,
        scope:scope.value,
        durationTier:grantTier,
        taskId:grantTier==='task'?(taskEl?taskEl.value||null:null):null,
        confirmedLongterm:grantTier==='longterm'?!!(okEl&&okEl.checked):false});
      setNote(T('已授权。随时能在这一页收回。'));
    }catch(e){setNote(T('没成功：')+HE(e));}
    render();};
  $('#op-templates').innerHTML=templates.map(t=>`
    <section class="op-card">
      <h3>${esc(t.name)}</h3>
      <p class="op-muted">${esc(t.description)}</p>
      <p class="op-muted">${T('骨架：')}${t.starter_nodes.map(n=>esc(n[2])).join('、')}</p>
      <p class="op-muted">${T('可以这样问：')}${t.suggested_questions.map(esc).join('；')}</p>
      <button data-apply="${esc(t.id)}" data-name="${esc(t.name)}">${T('用这个模板')}</button>
    </section>`).join('')||'<p class="op-muted">'+T('模板没加载出来，关掉重开试试；你的本体不受影响。')+'</p>';
  document.querySelectorAll('[data-apply]').forEach(b=>b.onclick=()=>{
    showConfirm(T('把「{name}」的骨架加进你的本体？只加骨架，不覆盖你已有的内容，重复点也不会重复加。').replace('{name}',b.dataset.name),
      {kind:'template',templateId:b.dataset.apply,label:b.dataset.name});
  });
  if(note)setNote(note);
}

async function doPending(){
  if(!pending)return;
  const action=pending;hideConfirm();setNote(T('处理中…'));
  try{
    if(action.kind==='import'){
      const r=await call('cmd_import_ontology_with_undo',{path:action.path});
      setNote(T('已导入 {n} 条记忆、{e} 条关系。导入前备份已留好，不满意可以撤销这次导入。').replace('{n}',r.nodes).replace('{e}',r.edges));
      if(typeof loadOntologyStats==='function')loadOntologyStats();
    }else if(action.kind==='undo'){
      const r=await call('cmd_undo_last_ontology_import',{confirmed:true});
      setNote(T('已撤销，回到导入前了（{n} 条记忆）。').replace('{n}',r.nodes));
      if(typeof loadOntologyStats==='function')loadOntologyStats();
    }else if(action.kind==='delete-snapshot'){
      await call('cmd_delete_ontology_import_snapshot');
      setNote(T('导入前备份已删除。'));
    }else{
      const r=await call('cmd_apply_profession_template',{templateId:action.templateId});
      setNote(T('「{name}」已应用：新建 {a} 个骨架节点、{b} 条关系').replace('{name}',action.label).replace('{a}',r.created_nodes).replace('{b}',r.created_edges)+
        (r.existing_nodes?T('，{n} 个已存在未覆盖').replace('{n}',r.existing_nodes):'')+T('。扫完磁盘后真实内容会往骨架上挂。'));
      if(typeof loadOntologyStats==='function')loadOntologyStats();
    }
  }catch(e){setNote(T('没成功：')+HE(e));}
  render();
}

function mount(){
  if($('#op-fab'))return;
  const b=document.createElement('button');b.id='op-fab';const fabLabel=()=>{b.textContent=typeof uiText==='function'?uiText('导出备份'):'导出备份';};fabLabel();window.addEventListener('languagechange-ui',fabLabel);
  const p=document.createElement('div');p.id='op-panel';p.hidden=true;
  const shell=()=>{p.innerHTML=`
    <div class="op-row"><h2>${T('导出备份与职业模板')}</h2><button id="op-close">${T('关闭')}</button></div>
    <section class="op-card">
      <h3>${T('把你的本体打包带走')}</h3>
      <p class="op-muted" id="op-export-summary"></p>
      <div class="op-row">
        <button id="op-export">${T('导出本体')}</button>
        <button id="op-import">${T('导入本体')}</button>
      </div>
      <div id="op-snapshot"></div>
      <div id="op-confirm" hidden>
        <p id="op-confirm-text"></p>
        <div class="op-row"><button id="op-confirm-yes">${T('确认')}</button><button id="op-confirm-no">${T('取消')}</button></div>
      </div>
      <p class="op-muted" id="op-note"></p>
    </section>
    <section class="op-card">
      <h3>${T('谁能动你的东西')}</h3>
      <p class="op-muted">${T('你不答应，助手就不会动。授权随时能收回，收回马上生效。')}</p>
      <div id="op-grants">${T('加载中…')}</div>
    </section>
    <h3>${T('职业模板')}</h3>
    <p class="op-muted">${T('选你的职业，先把骨架立起来；扫磁盘建本体时，真实内容自动往骨架上挂。')}</p>
    <div class="op-grid" id="op-templates">${T('加载中…')}</div>`;
  p.querySelector('#op-close').onclick=()=>p.hidden=true;
  p.querySelector('#op-confirm-yes').onclick=doPending;
  p.querySelector('#op-confirm-no').onclick=hideConfirm;
  bindFileButtons();};
  document.body.append(b,p);
  b.onclick=()=>{p.hidden=false;render();};
  window.addEventListener('languagechange-ui',()=>{shell();if(!p.hidden)render();});
  function bindFileButtons(){
  p.querySelector('#op-export').onclick=async ev=>{
    ev.target.disabled=true;
    try{
      const path=await call('cmd_pick_ontology_export_destination');
      if(!path){setNote(T('已取消导出。'));return;}
      setNote(T('导出中…'));
      setNote(String(await call('cmd_export_ontology',{path})));
    }catch(e){setNote(T('导出失败：')+HE(e));}finally{ev.target.disabled=false;}
  };
  p.querySelector('#op-import').onclick=async ev=>{
    ev.target.disabled=true;
    try{
      const path=await call('cmd_pick_ontology_import_source');
      if(!path){setNote(T('已取消导入。'));return;}
      const name=String(path).split(/[\\/]/).pop();
      const preview=await call('cmd_preview_ontology_import',{path});
      showConfirm(T('导入「{name}」？里面有 {n} 条记忆，其中 {o} 条会覆盖你现在的，{a} 条是新增。导入前会先帮你留一份现在的备份，不满意能退回来。')
        .replace('{name}',name).replace('{n}',preview.nodes).replace('{o}',preview.overwrite_nodes).replace('{a}',preview.new_nodes),
        {kind:'import',path,label:name});
    }catch(e){setNote(T('导入失败：')+HE(e));}finally{ev.target.disabled=false;}
  };
  }
  shell();
}
document.addEventListener('DOMContentLoaded',mount);
if(document.readyState!=='loading')mount();
})();
