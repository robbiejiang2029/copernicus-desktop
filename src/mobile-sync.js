// 手机同步口最小版：导入手机分享包 / 导出分享文件（协议 v1）。
// 诚实口径：还没有手机 App 实时同步；现在能做的是点选一个分享包文件，
// 先预览（新增/更新/冲突/过期各多少条），确认后才导入。冲突不自动合并。
(function(){
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function call(c,a){return await invoke(c,a)}
let pendingPath=null;
const PROVIDER_LABEL={mobile_note:'随手记',mobile_share:'分享',mobile_photo:'相册',mobile_file:'文件',mobile_contact:'通讯录',mobile_calendar:'日历'};

function note(msg){const n=$('#ms-note');if(n)n.textContent=msg;}
function countsText(c){
  return `共 ${c.total} 条：新增 ${c.created}、更新 ${c.updated}、没变化 ${c.unchanged}`+
    (c.skipped_stale?`、过期跳过 ${c.skipped_stale}`:'')+
    (c.conflicts?`、冲突待确认 ${c.conflicts}（不会覆盖你电脑上的版本）`:'')+
    (c.deleted_applied?`、删除 ${c.deleted_applied}`:'');
}
async function renderList(){
  const box=$('#ms-list');if(!box)return;
  try{
    const items=await call('cmd_list_mobile_items')||[];
    box.innerHTML=items.length?items.map(i=>`
      <section class="ms-card">
        <p><strong>${esc(i.title||'（无标题）')}</strong>
        <span class="ms-muted">${esc(PROVIDER_LABEL[i.provider]||i.provider)} · ${i.space==='work'?'工作':'生活'} · ${esc(String(i.updated_at||'').slice(0,10))}</span></p>
        ${i.excerpt?`<p class="ms-muted">${esc(i.excerpt)}</p>`:''}
      </section>`).join('')
      :'<p class="ms-muted">还没有从手机导入过内容。导入后会出现在这里，也能在对话里被搜到（按工作/生活空间分开）。</p>';
  }catch(e){box.innerHTML='<p class="ms-muted">读取失败：'+esc(e)+'</p>';}
}
async function doImport(){
  if(!pendingPath)return;
  const path=pendingPath;pendingPath=null;$('#ms-confirm').hidden=true;note('导入中…');
  try{
    const r=await call('cmd_import_mobile_bundle',{path});
    note('导入完成。'+countsText(r.counts)+
      (r.truncated?' 这个包标注了「只含一部分」，其余内容还没进来。':'')+
      ' 这是文件导入，不是实时同步。');
    renderList();
  }catch(e){note('没导入成功：'+e);}
}
function mount(){
  if($('#ms-fab'))return;
  const b=document.createElement('button');b.id='ms-fab';
  const fabLabel=()=>{b.textContent=typeof uiText==='function'?uiText('手机分享 · 同步口'):'手机分享 · 同步口';};
  fabLabel();window.addEventListener('languagechange-ui',fabLabel);
  const p=document.createElement('div');p.id='ms-panel';p.hidden=true;
  p.innerHTML=`
    <div class="ms-row"><h2>手机分享 · 同步口</h2><button id="ms-close">关闭</button></div>
    <section class="ms-card">
      <p class="ms-muted">手机是本体的数据来源之一，电脑是主干。现在的最小版：把手机上分享/导出的
      一个文件点选导入进来（随手记、分享的链接、相册与文件说明、通讯录、日历），
      先预览再确认，重复导入不会重复建，冲突不会覆盖。
      <strong>还没有手机 App 实时同步</strong>，配对扫码的口已留好，上线前不冒充已连。</p>
      <div class="ms-row">
        <button id="ms-import">导入手机分享包</button>
        <button id="ms-export">导出分享文件</button>
      </div>
      <div id="ms-confirm" hidden>
        <p id="ms-confirm-text"></p>
        <div class="ms-row"><button id="ms-confirm-yes">确认导入</button><button id="ms-confirm-no">取消</button></div>
      </div>
      <p class="ms-muted" id="ms-note"></p>
    </section>
    <h3>已导入的手机内容</h3>
    <div id="ms-list">加载中…</div>`;
  document.body.append(b,p);
  b.onclick=()=>{p.hidden=false;renderList();};
  p.querySelector('#ms-close').onclick=()=>p.hidden=true;
  p.querySelector('#ms-confirm-yes').onclick=doImport;
  p.querySelector('#ms-confirm-no').onclick=()=>{pendingPath=null;$('#ms-confirm').hidden=true;note('已取消导入，什么都没改。');};
  p.querySelector('#ms-import').onclick=async()=>{
    try{
      const path=await call('cmd_pick_mobile_bundle_source');
      if(!path){note('已取消导入。');return;}
      note('正在预览这个包…');
      const r=await call('cmd_preview_mobile_bundle',{path});
      pendingPath=path;
      const kinds=(r.by_provider||[]).map(([k,n])=>`${PROVIDER_LABEL[k]||k} ${n} 条`).join('、');
      $('#ms-confirm-text').textContent=
        `来自「${r.device_name||r.device_id}」的分享包：${kinds||'空包'}。${countsText(r.counts)}。`+
        (r.truncated?' 这个包只含一部分内容（生产者已标注截断）。':'')+
        '确认导入？';
      $('#ms-confirm').hidden=false;note('');
    }catch(e){note('这个文件导入不了：'+e);}
  };
  p.querySelector('#ms-export').onclick=async()=>{
    try{
      const path=await call('cmd_pick_mobile_bundle_destination');
      if(!path){note('已取消导出。');return;}
      const r=await call('cmd_export_mobile_share_bundle',{path});
      note(`已导出 ${r.count} 条到分享文件，可以发到手机或另一台电脑导入。`+
        (r.truncated?' 条目太多，本包只含最近更新的一部分（已标注截断）。':'')+
        '文件不含密钥，已删除内容只带删除信号、不带正文。');
    }catch(e){note('导出失败：'+e);}
  };
}
document.addEventListener('DOMContentLoaded',mount);
if(document.readyState!=='loading')mount();
})();
