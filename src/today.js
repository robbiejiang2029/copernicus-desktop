const dayInput = document.getElementById('day-input');
const dayItems = document.getElementById('day-items');
const drafts = new Map();
let draftSpace;
let todayRequest = 0;

function changeDraftSpace(mode) {
  const space = mode === 'life' ? 'life' : 'work';
  if (space !== draftSpace) {
    for (const id of ['day-input', 'chat-input', 'fs-chat-input']) {
      const field = document.getElementById(id);
      if (draftSpace) drafts.set(draftSpace + id, field.value);
      field.value = drafts.get(space + id) || '';
    }
    draftSpace = space;
  }
  dayInput.placeholder = {
    life: '今天有哪些事需要我记住？',
    work: '说说你想做的事，或接着上次的工作…',
    coding: '想实现什么功能？也可以贴一段报错…',
    video: '描述你想做的视频，或贴一段旁白…'
  }[mode];
}

function openLibrary(section) {
  switchView('library');
  const sources = section === 'sources';
  if (!sources) filterOntology(section);
  document.getElementById(sources ? 'sources' : 'knowledge').scrollIntoView({block:'start'});
  if (sources) document.getElementById('index-path').focus({preventScroll:true});
}

function dayRow(label, title, action, open) {
  const button = document.createElement('button');
  for (const [tag, text] of [['span',label], ['strong',title], ['small',action + '  →']]) {
    const part = document.createElement(tag);
    part.textContent = text;
    button.append(part);
  }
  button.title = title;
  button.onclick = open;
  dayItems.append(button);
}

async function refreshToday() {
  const request = ++todayRequest;
  const mode = document.getElementById('work-mode').value;
  changeDraftSpace(mode);
  dayItems.replaceChildren();
  renderSky();
  const [messages, tasks, approvals] = await Promise.allSettled([
    invoke('cmd_get_messages'), invoke('cmd_get_tasks'), invoke('cmd_get_pending_approvals')
  ]);
  if (request !== todayRequest || mode !== document.getElementById('work-mode').value) return;
  if (approvals.value?.length) {
    dayRow('待确认', approvals.value.length + ' 项操作等待你决定', '查看', () => {
      switchView('panel');
      loadApprovals();
      document.getElementById('approval-list-panel').scrollIntoView({block:'nearest'});
    });
  }
  const last = messages.value?.slice().reverse().find(m => m.role === 'user');
  if (last) dayRow('上次对话', last.content, '继续对话', () => {
    switchView('panel');
    const chat = document.getElementById('chat-messages');
    chat.scrollTop = chat.scrollHeight;
    document.getElementById('chat-input').focus();
  });
  for (const task of (tasks.value || []).slice(0, 3 - dayItems.childElementCount)) {
    dayRow(taskLabel(task.status), task.title, '查看任务', () => showTaskResult(task.id));
  }
  if ([messages,tasks,approvals].some(item => item.status === 'rejected')) {
    dayRow('加载失败', '部分记录暂时无法读取', '重试', refreshToday);
  } else if (!dayItems.childElementCount) {
    const example = {
      work:'把下面的会议记录整理成决定、负责人和截止时间：',
      life:'帮我安排一个轻松的周末，出发地是',
      coding:'帮我分析这个错误，先给出最小复现步骤：',
      video:'把下面的文案拆成 30 秒短片分镜，标出每个镜头的时长：'
    }[mode];
    dayRow('试一试', example, '填写内容', () => {
      dayInput.value += (dayInput.value ? '\n' : '') + example;
      dayInput.focus();
    });
  }
}

const compose = document.getElementById('day-compose');
compose.onsubmit = event => {
  event.preventDefault();
  if (!dayInput.value.trim()) return dayInput.focus();
  switchView('panel');
  sendChat('day-input', 'chat-messages');
  document.getElementById('chat-input').focus();
};
dayInput.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    compose.requestSubmit();
  }
};

const sky = document.getElementById('sky');
function renderSky() {
  const w = sky.clientWidth, h = sky.clientHeight;
  if (!w || !h) return;
  const now = new Date();
  const hour = now.getHours();
  const night = hour < 5 || hour >= 19;
  const greeting = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  document.getElementById('day-greeting').textContent = greeting + '，从哪里开始？';
  document.getElementById('day-date').textContent = now.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
  const scale = Math.min(devicePixelRatio,2);
  sky.width = w * scale;
  sky.height = h * scale;
  const ctx = sky.getContext('2d');
  ctx.scale(scale,scale);
  const gradient = ctx.createLinearGradient(0,0,0,h);
  gradient.addColorStop(0, night ? '#101637' : '#324574');
  gradient.addColorStop(.53, night ? '#474981' : '#918bc2');
  gradient.addColorStop(.83, night ? '#c694ac' : hour < 16 ? '#ffcfaa' : '#ffa383');
  gradient.addColorStop(1,'#f7f6f3');
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,w,h);
  for (let i=1; i<125; i++) {
    ctx.fillStyle = 'rgba(255,255,255,' + (i%7+1)/11 + ')';
    ctx.fillRect((i*417.37)%w,(i*i*79.14)%(h*.65),i%3 ? 1 : 2,1.5);
  }
  const x = w*.83, y = h*.45;
  const glow = ctx.createRadialGradient(x,y,0,x,y,115);
  glow.addColorStop(0,'#fff5d9ad');
  glow.addColorStop(1,'#fff3ce00');
  ctx.fillStyle = glow;
  ctx.fillRect(x-115,y-115,230,230);
  ctx.strokeStyle = '#fffbef45';
  for (const radius of [108,156,234]) {
    ctx.beginPath();
    ctx.ellipse(x,y,radius,radius*.39,-.41,0,2*Math.PI);
    ctx.stroke();
  }
  ctx.fillStyle = '#fff7e1';
  ctx.beginPath();
  ctx.arc(x,y,night ? 21 : 30,0,2*Math.PI);
  ctx.fill();
  for (let layer=0; layer<4; layer++) {
    ctx.fillStyle = ['#66598255','#71659177','#514a7377','#343653aa'][layer];
    ctx.beginPath();
    ctx.moveTo(0,h);
    for (let i=0; i<=w; i++) {
      const ridge = 18*Math.sin(i/109+layer*2)+9*Math.sin(i/41+layer)+3*Math.sin(i/11);
      ctx.lineTo(i,h*(.69+.055*layer)+ridge+35*Math.sin(Math.PI*i/w));
    }
    ctx.lineTo(w,h);
    ctx.fill();
  }
  const mist = ctx.createLinearGradient(0,h*.68,0,h);
  mist.addColorStop(0,'#f7f6f300');
  mist.addColorStop(1,'#f7f6f3');
  ctx.fillStyle = mist;
  ctx.fillRect(0,h*.68,w,h*.32);
}
new ResizeObserver(renderSky).observe(sky);
setInterval(renderSky,60000);
