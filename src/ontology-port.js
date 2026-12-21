// 本体导出导入 + 职业模板（傻瓜化：点选文件，不手输路径；页面内二次确认，
// 不用原生 confirm/prompt——WebView2 可能抑制）。导出只含节点/关系/正文，
// 不含密钥与通道配置；导入按 ID 更新、不删除当前本体，失败如实报错。
(function(){
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function call(c,a){return await invoke(c,a)}
let pending=null; // {kind:'import'|'template', path?, templateId?, label}

function note(msg){const n=$('#op-note');if(n)n.textContent=msg;}
function showConfirm(text,action){
  pending=action;
  const box=$('#op-confirm');box.hidden=false;
  $('#op-confirm-text').textContent=text;
}
function hideConfirm(){pending=null;$('#op-confirm').hidden=true;}

async function render(){
  let templates=[];
  try{templates=await call('cmd_list_profession_templates')||[];}
  catch(e){note('职业模板读取失败：'+e);}
  $('#op-templates').innerHTML=templates.map(t=>`
    <section class="op-card">
      <h3>${esc(t.name)}</h3>
      <p class="op-muted">${esc(t.description)}</p>
      <p class="op-muted">骨架：${t.starter_nodes.map(n=>esc(n[2])).join('、')}</p>
      <p class="op-muted">可以这样问：${t.suggested_questions.map(esc).join('；')}</p>
      <button data-apply="${esc(t.id)}" data-name="${esc(t.name)}">用这个模板</button>
    </section>`).join('')||'<p class="op-muted">模板没加载出来，关掉重开试试；你的本体不受影响。</p>';
  document.querySelectorAll('[data-apply]').forEach(b=>b.onclick=()=>{
    showConfirm(`把「${b.dataset.name}」的骨架加进你的本体？只加骨架，不覆盖你已有的内容，重复点也不会重复加。`,
      {kind:'template',templateId:b.dataset.apply,label:b.dataset.name});
  });
}

async function doPending(){
  if(!pending)return;
  const action=pending;hideConfirm();note('处理中…');
  try{
    if(action.kind==='import'){
      const result=await call('cmd_import_ontology',{path:action.path});
      note(String(result)+'。刷新资料页即可看到。');
      if(typeof loadOntologyStats==='function')loadOntologyStats();
    }else{
      const r=await call('cmd_apply_profession_template',{templateId:action.templateId});
      note(`「${action.label}」已应用：新建 ${r.created_nodes} 个骨架节点、${r.created_edges} 条关系`+
        (r.existing_nodes?`，${r.existing_nodes} 个已存在未覆盖`:'')+'。扫完磁盘后真实内容会往骨架上挂。');
      if(typeof loadOntologyStats==='function')loadOntologyStats();
    }
  }catch(e){note('没成功：'+e);}
}

function mount(){
  if($('#op-fab'))return;
  const b=document.createElement('button');b.id='op-fab';const fabLabel=()=>{b.textContent=typeof uiText==='function'?uiText('本体导出 · 职业模板'):'本体导出 · 职业模板';};fabLabel();window.addEventListener('languagechange-ui',fabLabel);
  const p=document.createElement('div');p.id='op-panel';p.hidden=true;
  p.innerHTML=`
    <div class="op-row"><h2>我的本体：导出、导入、职业模板</h2><button id="op-close">关闭</button></div>
    <section class="op-card">
      <h3>导出 / 导入</h3>
      <p class="op-muted">本体在你自己电脑上，导出成一个文件就能带走、备份、换电脑导入。
      文件只含节点、关系和已索引正文，不含密钥和通道配置。导入按 ID 更新，不会删除当前本体。</p>
      <div class="op-row">
        <button id="op-export">导出本体</button>
        <button id="op-import">导入本体</button>
      </div>
      <div id="op-confirm" hidden>
        <p id="op-confirm-text"></p>
        <div class="op-row"><button id="op-confirm-yes">确认</button><button id="op-confirm-no">取消</button></div>
      </div>
      <p class="op-muted" id="op-note"></p>
    </section>
    <h3>职业模板</h3>
    <p class="op-muted">选你的职业，先把骨架立起来；扫磁盘建本体时，真实内容自动往骨架上挂。</p>
    <div class="op-grid" id="op-templates">加载中…</div>`;
  document.body.append(b,p);
  b.onclick=()=>{p.hidden=false;render();};
  p.querySelector('#op-close').onclick=()=>p.hidden=true;
  p.querySelector('#op-confirm-yes').onclick=doPending;
  p.querySelector('#op-confirm-no').onclick=hideConfirm;
  p.querySelector('#op-export').onclick=async()=>{
    try{
      const path=await call('cmd_pick_ontology_export_destination');
      if(!path){note('已取消导出。');return;}
      note('导出中…');
      note(String(await call('cmd_export_ontology',{path})));
    }catch(e){note('导出失败：'+e);}
  };
  p.querySelector('#op-import').onclick=async()=>{
    try{
      const path=await call('cmd_pick_ontology_import_source');
      if(!path){note('已取消导入。');return;}
      const name=String(path).split(/[\\/]/).pop();
      showConfirm(`导入「${name}」？按 ID 更新同一节点和关系，不会删除当前本体。`,
        {kind:'import',path,label:name});
    }catch(e){note('导入失败：'+e);}
  };
}
document.addEventListener('DOMContentLoaded',mount);
if(document.readyState!=='loading')mount();
})();
