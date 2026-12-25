// 1.1 极简三栏断言 v2（人化布局改造）：左栏真通讯录（智能体/群聊一行一个）/
// 启动首屏回到今天（不再强制落清理）/ 待审批角标搬右栏「等我拍板」/
// 右栏更名动态且记住折叠状态 / fullscreen 旧壳退役 / 搜索接真数据带空态 /
// 右上角唯一设置 / 无底部 dock 悬浮 / 清理一屏概览 / toast 顶部单例。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const html = read('src/index.html'), js = read('src/v11.js'), css = read('src/v11.css');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

ok(html.includes('v11.css') && html.includes('v11.js'), 'v11 资源已接入');
ok(js.includes("left.id = 'v11-left'") && js.includes("center.id = 'v11-center'") && js.includes("right.id = 'v11-right'"), '三栏骨架');
// P0-1 左栏真通讯录：数据来自真实后端，一行一个实体
ok(js.includes("invoke('cmd_list_smart_agents'"), '左栏智能体来自真实数据');
ok(js.includes("invoke('cmd_list_group_chats'"), '左栏群聊来自真实数据');
ok(js.includes("'还没有智能体，点上面的 + 创建一个'"), '无智能体给可点空态不装有人');
ok(js.includes("addRow({ view: 'panel', avatar: '聊', name: '对话'"), '对话是通讯录第一个实体');
ok(!js.includes('pin: true'), '左栏不再有置顶联系人伪装');
ok(!js.includes("name: '磁盘清理'") || !/avatar: '清', name: '磁盘清理'/.test(js.replace(/v11-avatar-tool/g, '')) || js.includes("avatar: '清', avatarTool: true, name: '磁盘清理'"), '磁盘清理降级为常用工具（灰底头像，不冒充联系人）');
ok(js.includes('v11-avatar-tool'), '常用工具头像与人像视觉区分');
// P0-2 启动首屏：不再强制改道磁盘清理
ok(!js.includes("v = 'cleaner'"), '启动首屏不再强制落磁盘清理');
ok(!/^\s*window\.openCleaner\(\);\s*$/m.test(js), '打开应用不再先弹清理屏');
// P0-3 角标语义：审批数跟「等我拍板」走，左栏不再借微信红点
ok(js.includes("sidebarTitle.append(badge)") && js.includes('v11-approval-badge'), '待审批角标在右栏等我拍板旁');
ok(!js.includes("bd.id = 'v11-approval-badge'"), '左栏行内审批红点已移除');
ok(css.includes('#v11-approval-badge{position:static'), '右栏角标不受窄屏贴角规则影响');
// P1 右栏：更名动态 + 折叠状态记住
ok(js.includes("T('动态')") && js.includes("T('折叠动态')"), '右栏更名动态');
ok(js.includes('copernicus.v11.folds'), '右栏折叠展开状态记住');
ok(html.includes('id="panel-ontology-fold"') && html.includes('打开我的本体'), '本体概览成为我的本体预览卡（统一门牌）');
ok(html.includes('今天 · 提醒与待办'), '提醒待办与今天统一门牌');
// P2 双外壳拆除
ok(js.includes("if (v === 'fullscreen') v = 'panel'"), 'fullscreen 旧工作台退役，一律落对话');
ok(js.includes("fsCard.style.display = 'none'"), '设置里全屏工作台卡片藏掉（假门拆除）');
// 搜索接真数据 + 空态
ok(js.includes('applyFilter') && js.includes('searchEmpty'), '搜索过滤真实行并给空态');
ok(js.includes("tpl('没找到「{q}」'"), '搜索无结果有空态文案');
// 布局骨架沿用
ok(css.includes('grid-template-columns:280px minmax(0,1fr) 320px'), '左280 中自适应 右320');
ok(css.includes('.right-collapsed') && js.includes('copernicus.v11.right'), '右栏可折叠并记住');
ok(css.includes('@media(max-width:1150px)') && css.includes('@media(max-width:760px)'), '窄屏右栏收竖条');
ok(css.includes('.mode-pill{display:none'), '顶栏按钮排取消');
ok(js.includes("dockSlot.append(dock)") && css.includes('#v11-right #fab-dock{position:static'), 'dock 收进右栏不再悬浮');
ok(js.includes("rbody.append(sidebar)"), '审批/任务/晨报进右栏');
ok(js.includes("cleanerView.append(cleanerSection)"), '清理搬出设置进中间');
ok(js.includes('v11-disk-bar') && js.includes('v11-safe-bytes') && js.includes('v11-confirm-bytes') && js.includes('v11-free-bytes'), '清理概览占用条+三数字卡');
ok(js.includes("invoke('cmd_get_storage_status')"), '磁盘数字来自后端实测');
ok(js.includes('扫描同时更新你的本体') && js.includes('loadOntologyStats'), '扫描同步本体');
ok(js.includes("settingsLangTitle = el('h2', null, T('语言与外观'))") && js.includes('sec.append(settingsLangTitle)'), '语言主题收进设置');
ok(css.includes('#toast{bottom:auto!important;top:18px}'), 'toast 固定顶部');
ok(!js.includes('alert(') && !js.includes('confirm('), '无原生弹窗');
ok(js.includes("addEventListener('languagechange-ui'") && js.includes('mountCore()') && js.includes('s.ctl.destroy()'), '切语言三屏销毁重挂不留旧语言');
ok(js.includes('const relabelShell') && js.includes('relabelShell();') && js.includes('renderContacts();') && js.includes('paintOverviewLabels();'), '切语言外壳与通讯录即时重渲染不用重启');
// 数据联动：设置里增删智能体/群聊变化 → 左栏跟着长
ok(html.includes("copernicus:contacts-changed"), 'index.html 派发通讯录变化事件');
ok((html.match(/copernicus:contacts-changed/g) || []).length >= 2, '智能体与群聊两处都派发变化事件');
ok(js.includes("addEventListener('copernicus:contacts-changed'"), 'v11 监听通讯录变化事件');
// 副文案真实化：不喊口号，读真实数据
ok(js.includes('refreshOntologySub') && js.includes("invoke('cmd_ontology_stats'"), '本体行副文案来自真实统计');
ok(js.includes('refreshTodaySub') && js.includes("invoke('cmd_get_morning_report'"), '今天行副文案来自真实晨报');
ok(js.includes('refreshChatSub') && js.includes("invoke('cmd_get_messages'"), '对话行副文案来自真实最近消息');
ok(!js.includes('它有多懂你，长到哪了'), '营销口号副文案已移除');
ok(js.includes('新建智能体'), '左栏 + 是加智能体（不再挂新建任务羊头）');
// + 按钮定位收口：智能体管理藏在 settings-group-ai 折叠组内，折叠状态 scrollIntoView 静默无效
//（2026-12-25 实机复验实锤：点 + 落设置页顶部，智能体表单不可见）——先展开折叠组再定位
ok(js.includes("getElementById('settings-group-ai')") && js.includes('fold.open = true'), '+ 新建智能体先展开所在折叠组再滚动定位');
ok(js.indexOf('fold.open = true') < js.indexOf('alignAgentsSection();'), '展开先于定位调用顺序正确');
// b0b4584 实机复验残留：scrollIntoView 落点上方仍露上一节 Agent 标题 → 手动对齐最近可滚动祖先
ok(js.includes('function alignAgentsSection()'), '落点对齐抽成 alignAgentsSection 确定性函数');
ok(js.includes("getComputedStyle(el).overflowY") && js.includes('scroller.scrollTop +='), '手动对齐最近可滚动祖先（不再依赖 scrollIntoView 主路径）');
ok(js.includes('setTimeout(alignAgentsSection, 350)'), '异步渲染沉降后再校一次对齐');
ok(js.includes("sec.scrollIntoView({ block: 'start' })"), '找不到滚动容器时保留 scrollIntoView 兜底');
console.log(`v11 three-column: ${n}/${n} passed`);
