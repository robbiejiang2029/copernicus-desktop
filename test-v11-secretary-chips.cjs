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
ok(nav.length === 3, 'QUICK_ACTIONS 恰好 3 个导航项');
ok(nav.some(q => q.id === 'email' && q.label === '帮我写邮件'), '导航项含 帮我写邮件（id=email）');
ok(nav.some(q => q.id === 'schedule' && q.label === '排日程'), '导航项含 排日程（id=schedule）');
ok(nav.some(q => q.id === 'group' && q.label === '发起群聊'), '导航项含 发起群聊（id=group）');
ok(nav.every(q => q.needsModel === false), '导航项不依赖模型（工具面本机可用，如实声明）');

const cc = read('src/core-chat.js');
ok(/q\.nav && typeof opts\[q\.nav\] !== 'function'\) return;/.test(cc),
  'chip 渲染守卫：宿主未传对应回调时不画导航入口（无假入口）');
ok(/var qb = quickBtns\[q\.id\];/.test(cc) && /if \(!qb\) return;/.test(cc),
  'syncComposer 对未渲染 chip 守卫（不炸索引）');
ok(/navQ && navQ\.nav && typeof opts\[navQ\.nav\] === 'function'/.test(cc) &&
   cc.indexOf("navQ && navQ.nav") < cc.indexOf("id === 'remember'"),
  'runQuick 导航分支在最前，不进发送路径');
ok(/opts\[navQ\.nav\]\(navQ\.navArg\);/.test(cc),
  'runQuick 只回调宿主传入的导航回调，不伪造草稿/群聊生成');

// ── v11.js：真实落点 ──
const v11 = read('src/v11.js');
ok(/onOpenSecretary: openSecretaryDraft/.test(v11), 'v11 给 core-chat 传 onOpenSecretary 回调');
ok(/onOpenGroupComposer: openGroupComposerReal/.test(v11), 'v11 给 core-chat 传 onOpenGroupComposer 回调');
ok(/function openSecretaryDraft\(kind\)/.test(v11), 'openSecretaryDraft 落点函数存在');
ok(/function openGroupComposerReal\(\)/.test(v11), 'openGroupComposerReal 落点函数存在');
ok(/classList\.contains\('right-collapsed'\)\) setRight\(true\)/.test(v11),
  '右栏收起时先展开（落点必须真可达）');
ok(/fold\.open = true;/.test(v11), '打开秘书折叠组');
ok(/kindSel\.value = kind === 'schedule' \? 'schedule' : 'email'/.test(v11),
  '按 chip 选中草稿类型（email/schedule）');
ok(/getElementById\('secretary-request'\)\?\.focus/.test(v11), '光标落到需求输入框');
ok(/kindSel\.closest\('details\.panel-fold'\)/.test(v11), '落点锚定真实秘书表单折叠组');
ok(/getElementById\('group-chat-home'\)/.test(v11) &&
   /home\.closest\('details\.panel-fold'\)/.test(v11),
  '群聊落点锚定真实建群折叠组（group-chat-home 所在 details）');
ok(/typeof window\.openGroupComposer === 'function'\) window\.openGroupComposer\(\)/.test(v11),
  '群聊落点走真实 openGroupComposer（成员选择由 cmd_list_smart_agents 真实数据渲染）');
ok(/getElementById\('group-goal'\)\?\.focus/.test(v11), '光标落到群聊目标输入框');

// ── index.html：秘书表单仍在（不删功能，只升入口） ──
const html = read('src/index.html');
ok(/id="secretary-kind"/.test(html) && /id="secretary-request"/.test(html) &&
   /id="secretary-create"/.test(html) && /id="secretary-drafts"/.test(html),
  '秘书草稿表单与草稿列表完整保留');
ok(/id="group-chat-home"/.test(html) && /id="group-composer"/.test(html) &&
   /id="group-goal"/.test(html) && /openGroupComposer\(\)/.test(html),
  '建群表单完整保留（目标+成员勾选+开始/取消）');

// ── i18n：新键七语言齐全 ──
['帮我写邮件', '排日程', '发起群聊'].forEach(k => {
  const v = translations[k];
  ok(Array.isArray(v) && v.length === 7 && v.every(x => typeof x === 'string' && x.trim()),
    `languages.js 键「${k}」恰好 7 个非空译文`);
});

// ── 左栏 IA（用户定版）：通讯 = 多智能体（对话+协作管理+群组）+ 邮箱智能 + 常用 ──
ok(/addGroupLabel\('多智能体', 'agents'\)/.test(v11), '左栏第一大块「多智能体」组标');
ok(/addSubLabel\('协作管理', 'agents'\)/.test(v11), '协作管理小节标（智能体列表）');
ok(/addSubLabel\('群组', 'chats'\)/.test(v11), '群组小节标（群聊列表）');
ok(/addGroupLabel\('邮箱智能', 'mail'\)/.test(v11), '左栏第二大块「邮箱智能」组标');
ok(/v11-sub-label\{/.test(read('src/v11.css')), '小节标有降一级的视觉样式');

// ── 邮箱智能 = AI 助手简报（用户定版：显示最后的提醒与分析，基于本体，不是摆数据） ──
ok(/cmd_assistant_mail_brief/.test(v11), '左栏邮箱智能走 AI 简报命令（真实模型管线）');
ok(/brief\.generated_by === 'none'/.test(v11) &&
   /连接邮箱或日历后，这里会显示基于本体的提醒与分析/.test(v11),
  '无数据给可点空态直达连接设置，不画假行');
ok(/generated_by === 'ai'/.test(v11) && /本机规则（未连 AI）/.test(v11),
  '生成方式如实标注：AI 或本机规则兜底，不冒充 AI 分析');
ok(/addSubLabel\('邮箱', 'mail'\)/.test(v11) && /addSubLabel\('日历', 'mail'\)/.test(v11),
  '邮箱/日历各自成小节');
ok(/brief\.email_reminder/.test(v11) && /brief\.email_analysis/.test(v11) &&
   /brief\.calendar_reminder/.test(v11) && /brief\.calendar_analysis/.test(v11),
  '提醒与分析四项都渲染（提醒在前）');
ok(/loadMailBrief\(\)/.test(v11) && /copernicus:contacts-changed'\,\ \(\) => \{ loadContacts\(\); loadMailBrief\(\); \}/.test(v11.replace(/,\s+/g, ', ')),
  '简报随数据变化事件刷新（后端 TTL 缓存兜底）');
// Rust 侧：真实 AI 管线 + 如实标注 + 解析与兜底有单测
const rs = read('src-tauri/src/daemon.rs');
ok(/chat_with_risk_with_usage/.test(rs) && /cmd_assistant_mail_brief/.test(rs),
  'Rust 简报命令走真实模型管线（与秘书草稿同路）');
ok(/generated_by: "rules"/.test(rs) && /rules_fallback_brief/.test(rs) &&
   /generated_by: "none"/.test(rs),
  'Rust 侧三态如实标注：ai / rules / none');
ok(/mod assistant_brief_tests/.test(rs) && /fn parse_assistant_brief_four_lines/.test(rs),
  '解析与兜底有 Rust 单测');
ok(/cmd_assistant_mail_brief/.test(read('src-tauri/src/lib.rs')), '命令已注册到 invoke 表');

// ── i18n：新键七语言齐全 ──
['帮我写邮件', '排日程', '多智能体', '协作管理', '群组', '邮箱智能', '邮箱', '日历',
 '本机规则（未连 AI）', 'AI · {m}',
 '连接邮箱或日历后，这里会显示基于本体的提醒与分析'].forEach(k => {
  const v = translations[k];
  ok(Array.isArray(v) && v.length === 7 && v.every(x => typeof x === 'string' && x.trim()),
    `languages.js 键「${k}」恰好 7 个非空译文`);
});

console.log(`\n${passed} checks passed`);
