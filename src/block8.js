// Block8: 秘书真发送（审阅 ready 草稿 -> 已连接飞书通道 -> 二次确认 -> 真发）
(function(){
const $=s=>document.querySelector(s);const T=s=>typeof uiText==='function'?uiText(s):s;const HE=e=>typeof humanError==='function'?humanError(e):String(e);const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){throw e}}
async function render(){
 const body=$('#b8-body');
 let drafts=[],reviews=[],channels=[];
 try{drafts=await g('cmd_list_secretary_drafts')||[];reviews=await g('cmd_list_secretary_draft_reviews')||[];channels=await g('cmd_list_channel_configs')||[];}catch(e){body.innerHTML='<p>'+esc(T('读取失败：')+HE(e))+'</p>';return;}
 const state=Object.fromEntries(reviews.map(r=>[r.draft_id,r.state]));
 const feishu=channels.filter(c=>c.provider==='feishu'&&c.enabled);
 body.innerHTML=(feishu.length?'':'<p class="b8-muted">'+T('还没连接飞书：先在连接器里一次授权连接，秘书才能真发送。没连接前只生成草稿，不冒充已发送。')+'</p>')
 + (drafts.length?drafts.map(d=>`<section class="b8-card"><div class="b8-row"><strong>${esc(d.kind==='email'?T('邮件草稿'):d.kind==='schedule'?T('日程建议'):T('秘书草稿'))}</strong><span>${esc(state[d.id]==='sent'?T('已发送'):state[d.id]==='ready'?T('审阅通过，可发送'):state[d.id]==='discarded'?T('已丢弃'):state[d.id]==null||state[d.id]===''?T('待审阅'):T('状态未知'))}</span></div>
 <p class="b8-pre">${esc(d.content)}</p>
 ${state[d.id]==='ready'&&feishu.length?`<div class="b8-row"><select id="ch-${d.id}">${feishu.map(c=>`<option value="${esc(c.id)}">${esc(c.name||T('飞书'))}</option>`).join('')}</select>
 <input id="to-${d.id}" placeholder="${esc(T('飞书群 chat_id（高级）'))}" autocomplete="off">
 <button data-send="${d.id}">${T('发送到飞书群')}</button></div><p class="b8-muted" id="msg-${d.id}"></p>`:''}
 </section>`).join(''):'<p>'+T('还没有草稿。在对话里让管家帮你写，审阅通过后在这里发送。')+'</p>');
 body.querySelectorAll('[data-send]').forEach(btn=>btn.onclick=async()=>{
  const id=btn.dataset.send,msg=$('#msg-'+CSS.escape(id));
  const to=$('#to-'+CSS.escape(id)).value.trim();
  if(!to){msg.textContent=T('请填写飞书群 chat_id。');return;}
  if(btn.dataset.confirm!=='1'){btn.dataset.confirm='1';btn.textContent=T('确认发送？再点一次');return;}
  btn.disabled=true;btn.textContent=T('发送中…');
  try{const r=await g('cmd_send_secretary_draft',{draftId:id,channelId:$('#ch-'+CSS.escape(id)).value,receiveId:to});
   msg.textContent=T('已发送到飞书')+(r.message_id?T('（消息 {id}）').replace('{id}',r.message_id):'');btn.textContent=T('已发送');setTimeout(render,1500);
  }catch(e){msg.textContent=T('发送失败：')+HE(e);btn.disabled=false;btn.dataset.confirm='';btn.textContent=T('发送到飞书群');}
 });
}
function mount(){if($('#b8-fab'))return;const b=document.createElement('button');b.id='b8-fab';const fabLabel=()=>{b.textContent=typeof uiText==='function'?uiText('帮我发消息'):'帮我发消息';};fabLabel();window.addEventListener('languagechange-ui',fabLabel);
 const p=document.createElement('div');p.id='b8-panel';p.hidden=true;
 const shell=()=>{p.innerHTML='<div class="b8-row"><h2>'+T('帮我发消息')+'</h2><button id="b8-close">'+T('关闭')+'</button></div><div id="b8-body">'+T('加载中…')+'</div>';
  p.querySelector('#b8-close').onclick=()=>p.hidden=true;};
 shell();
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};
 window.addEventListener('languagechange-ui',()=>{shell();if(!p.hidden)render();});}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
