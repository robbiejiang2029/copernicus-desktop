// test-v11-secretary-chips.cjs —— 布局清单 #11 收尾：邮件/日程入口升中间区。
// 对话快捷动作行新增「帮我写邮件」「排日程」导航 chip，落点是右栏秘书草稿表单
// （真实后端 cmd_create_secretary_draft / 审阅流不变）。守纪律的硬断言：
// 1) chips 只在宿主传 onOpenSecretary 回调时渲染（没落点不画入口，哲学⑪）；
// 2) 导航 chip 不走发送路径，草稿只由秘书表单真实创建，不重复造假生成；
// 3) v11 外壳真的展开右栏+打开折叠+选中类型+聚焦输入框；
// 4) 新文案键七语言齐全（配 test-v11-i18n / test-task-loop 双保险）。
// 读文件先 CRLF 归一化为 LF（铁律）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const translations = eval(read('src/languages.js').replace('const translations =', '(').replace(/;\s*$/, '') + ')');
const chat = require('./src/core-chat.js');

let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

// ── core-chat.js：QUICK_ACTIONS 注册与导航语义 ──
const nav = chat.QUICK_ACTIONS.filter(q => q.nav);
ok(nav.length === 2, 'QUICK_ACTIONS 恰好 2 个导航项');
ok(nav.some(q => q.id === 'email' && q.label === '帮我写邮件'), '导航项含 帮我写邮件（id=email）');
ok(nav.some(q => q.id === 'schedule' && q.label === '排日程'), '导航项含 排日程（id=schedule）');
ok(nav.every(q => q.needsModel === false), '导航项不依赖模型（工具面本机可用，如实声明）');

const cc = read('src/core-chat.js');
ok(/q\.nav && typeof opts\.onOpenSecretary !== 'function'\) return;/.test(cc),
  'chip 渲染守卫：宿主未传 onOpenSecretary 时不画导航入口（无假入口）');
ok(/var qb = quickBtns\[q\.id\];/.test(cc) && /if \(!qb\) return;/.test(cc),
  'syncComposer 对未渲染 chip 守卫（不炸索引）');
ok(/id === 'email' \|\| id === 'schedule'/.test(cc) &&
   cc.indexOf("id === 'email' || id === 'schedule'") < cc.indexOf("id === 'remember'"),
  'runQuick 导航分支在最前，不进发送路径');
ok(/opts\.onOpenSecretary\(id === 'email' \? 'email' : 'schedule'\)/.test(cc),
  'runQuick 只回调 onOpenSecretary，不伪造草稿生成');

// ── v11.js：真实落点 ──
const v11 = read('src/v11.js');
ok(/onOpenSecretary: openSecretaryDraft/.test(v11), 'v11 给 core-chat 传 onOpenSecretary 回调');
ok(/function openSecretaryDraft\(kind\)/.test(v11), 'openSecretaryDraft 落点函数存在');
ok(/classList\.contains\('right-collapsed'\)\) setRight\(true\)/.test(v11),
  '右栏收起时先展开（落点必须真可达）');
ok(/fold\.open = true;/.test(v11), '打开秘书折叠组');
ok(/kindSel\.value = kind;/.test(v11), '按 chip 选中草稿类型（email/schedule）');
ok(/getElementById\('secretary-request'\)\?\.focus/.test(v11), '光标落到需求输入框');
ok(/kindSel\.closest\('details\.panel-fold'\)/.test(v11), '落点锚定真实秘书表单折叠组');

// ── index.html：秘书表单仍在（不删功能，只升入口） ──
const html = read('src/index.html');
ok(/id="secretary-kind"/.test(html) && /id="secretary-request"/.test(html) &&
   /id="secretary-create"/.test(html) && /id="secretary-drafts"/.test(html),
  '秘书草稿表单与草稿列表完整保留');

// ── i18n：新键七语言齐全 ──
['帮我写邮件', '排日程'].forEach(k => {
  const v = translations[k];
  ok(Array.isArray(v) && v.length === 7 && v.every(x => typeof x === 'string' && x.trim()),
    `languages.js 键「${k}」恰好 7 个非空译文`);
});

// ── 左栏 IA（用户定版）：通讯 = 多智能体（对话+协作管理+群组）+ 邮箱智能 + 常用 ──
ok(/addGroupLabel\('多智能体', 'agents'\)/.test(v11), '左栏第一大块「多智能体」组标');
ok(/addSubLabel\('协作管理', 'agents'\)/.test(v11), '协作管理小节标（智能体列表）');
ok(/addSubLabel\('群组', 'chats'\)/.test(v11), '群组小节标（群聊列表）');
ok(/addGroupLabel\('邮箱智能', 'mail'\)/.test(v11), '左栏第二大块「邮箱智能」组标');
ok(/name: '帮我写邮件',\s*\n\s*go: \(\) => openSecretaryDraft\('email'\)/.test(v11),
  '邮箱智能·帮我写邮件行落点真实');
ok(/name: '排日程',\s*\n\s*go: \(\) => openSecretaryDraft\('schedule'\)/.test(v11),
  '邮箱智能·排日程行落点真实');
ok(/name: '草稿箱',/.test(v11) && /openSecretaryDraft\('drafts'\)/.test(v11),
  '邮箱智能·草稿箱行落点真实');
ok(/refreshMailSub/.test(v11) && /cmd_list_secretary_drafts/.test(v11) &&
   /tpl\('\{n\} 份草稿', \{ n \}\)/.test(v11),
  '草稿箱副文案是真实草稿数（后端命令，读不到留空）');
ok(/kind === 'drafts'/.test(v11) && /window\.loadSecretaryDrafts/.test(v11),
  '草稿箱落点刷新真实草稿列表');
ok(/MutationObserver\(refreshMailSub\)/.test(v11),
  '草稿数跟随草稿列表变化（生成/审阅即时联动）');
ok(/v11-sub-label\{/.test(read('src/v11.css')), '小节标有降一级的视觉样式');
['多智能体', '协作管理', '群组', '邮箱智能', '草稿箱', '{n} 份草稿'].forEach(k => {
  const v = translations[k];
  ok(Array.isArray(v) && v.length === 7 && v.every(x => typeof x === 'string' && x.trim()),
    `languages.js 键「${k}」恰好 7 个非空译文`);
});

console.log(`\n${passed} checks passed`);
