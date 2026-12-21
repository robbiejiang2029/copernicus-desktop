// Block8: 秘书真发送（审阅 ready 草稿 -> 已连接飞书通道 -> 二次确认 -> 真发）
(function(){
const $=s=>document.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function g(c,a){try{return await invoke(c,a)}catch(e){throw e}}
async function render(){
 const body=$('#b8-body');
 let drafts=[],reviews=[],channels=[];
 try{drafts=await g('cmd_list_secretary_drafts')||[];reviews=await g('cmd_list_secretary_draft_reviews')||[];channels=await g('cmd_list_channel_configs')||[];}catch(e){body.innerHTML='<p>读取失败：'+esc(e)+'</p>';return;}
 const state=Object.fromEntries(reviews.map(r=>[r.draft_id,r.state]));
 const feishu=channels.filter(c=>c.provider==='feishu'&&c.enabled);
 body.innerHTML=(feishu.length?'':'<p class="b8-muted">还没连接飞书：先在连接器里一次授权连接，秘书才能真发送。没连接前只生成草稿，不冒充已发送。</p>')
 + (drafts.length?drafts.map(d=>`<section class="b8-card"><div class="b8-row"><strong>${esc(d.kind==='email'?'邮件草稿':'日程建议')}</strong><span>${esc(state[d.id]==='sent'?'已发送':state[d.id]==='ready'?'审阅通过，可发送':state[d.id]==='discarded'?'已丢弃':'待审阅')}</span></div>
 <p class="b8-pre">${esc(d.content)}</p>
 ${state[d.id]==='ready'&&feishu.length?`<div class="b8-row"><select id="ch-${d.id}">${feishu.map(c=>`<option value="${esc(c.id)}">${esc(c.name||'飞书')}</option>`).join('')}</select>
 <input id="to-${d.id}" placeholder="飞书群 chat_id（高级）" autocomplete="off">
 <button data-send="${d.id}">发送到飞书群</button></div><p class="b8-muted" id="msg-${d.id}"></p>`:''}
 </section>`).join(''):'<p>暂无秘书草稿。在对话里让秘书起草，审阅通过后这里真发送。</p>');
 body.querySelectorAll('[data-send]').forEach(btn=>btn.onclick=async()=>{
  const id=btn.dataset.send,msg=$('#msg-'+CSS.escape(id));
  const to=$('#to-'+CSS.escape(id)).value.trim();
  if(!to){msg.textContent='请填写飞书群 chat_id。';return;}
  if(btn.dataset.confirm!=='1'){btn.dataset.confirm='1';btn.textContent='确认发送？再点一次';return;}
  btn.disabled=true;btn.textContent='发送中…';
  try{const r=await g('cmd_send_secretary_draft',{draftId:id,channelId:$('#ch-'+CSS.escape(id)).value,receiveId:to});
   msg.textContent='已发送到飞书'+(r.message_id?'（消息 '+r.message_id+'）':'');btn.textContent='已发送';setTimeout(render,1500);
  }catch(e){msg.textContent='发送失败：'+e;btn.disabled=false;btn.dataset.confirm='';btn.textContent='发送到飞书群';}
 });
}
function mount(){if($('#b8-fab'))return;const b=document.createElement('button');b.id='b8-fab';const fabLabel=()=>{b.textContent=typeof uiText==='function'?uiText('秘书发送'):'秘书发送';};fabLabel();window.addEventListener('languagechange-ui',fabLabel);
 const p=document.createElement('div');p.id='b8-panel';p.hidden=true;
 p.innerHTML='<div class="b8-row"><h2>秘书真发送</h2><button id="b8-close">关闭</button></div><div id="b8-body">加载中…</div>';
 document.body.append(b,p);b.onclick=()=>{p.hidden=false;render();};p.querySelector('#b8-close').onclick=()=>p.hidden=true;}
document.addEventListener('DOMContentLoaded',mount);if(document.readyState!=='loading')mount();
})();
