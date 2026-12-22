// 界面七轮：看不懂批 + 整齐批——dock 人话短词、AI 清理一级入口、
// 今天页去重、侧栏瘦身、报错人话补漏、空状态下一步、窄屏。
const fs = require('fs'), assert = require('assert'), vm = require('vm');
const read = f => fs.readFileSync(f, 'utf8');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(read('src/languages.js') + ';this.translations = translations;', ctx);
const translations = ctx.translations;
const html = read('src/index.html'), pref = read('src/preferences.js'),
  today = read('src/today.js'), css = read('src/design-system.css');

// 1) dock 十入口全是人话短词（≤5 字），旧黑话不再上屏，7 语言齐全
const dockLabels = {
  'src/preferences.js': ['AI 清理'],
  'src/block5.js': ['先认识我', '认识我'],
  'src/block6.js': ['等我拍板'],
  'src/block7.js': ['夜里整理'],
  'src/block8.js': ['帮我发消息'],
  'src/block9-sandbox.js': ['任务隔离'],
  'src/block9-budget.js': ['用量花费'],
  'src/block9-remote.js': ['其他设备'],
  'src/ontology-port.js': ['导出备份'],
  'src/mobile-sync.js': ['手机文件'],
};
for (const [file, labels] of Object.entries(dockLabels)) {
  const src = read(file);
  for (const label of labels) {
    assert(label.length <= 5, `dock label short: ${label}`);
    assert(src.includes(`'${label}'`), `${file} uses ${label}`);
    assert(translations[label] && translations[label].length === 7, `${label} 7 langs`);
    assert(!/[一-鿿]/.test(translations[label][1]), `${label} en clean`);
  }
}
for (const jargon of ['审批箱 · 任务区', '夜间沉淀 · 成长', '认识我 · 清理看板',
  '秘书发送', '任务沙箱', '预算计量', '远端设备', '本体导出 · 职业模板', '手机分享 · 同步口']) {
  for (const file of Object.keys(dockLabels)) {
    assert(!read(file).includes(`uiText('${jargon}')`) && !read(file).includes(`T('${jargon}')`),
      `${file} entry no jargon: ${jargon}`);
  }
}

// 2) AI 清理一级入口：顶栏 pill + dock 首位主按钮 + 共用 openCleaner 直达扫描
assert(html.includes('id="pill-cleaner" onclick="openCleaner()"'), 'topbar cleaner pill');
assert(html.includes('function openCleaner()'), 'openCleaner defined');
assert(html.includes("getElementById('cleaner-scan-button')?.focus"), 'focus lands on scan');
assert(pref.includes("cleanerBtn.id = 'cleaner-fab'"), 'dock cleaner button');
assert(pref.includes("cleanerBtn.className = 'dock-primary'"), 'dock cleaner primary');
assert(pref.includes('dock.prepend(cleanerBtn)'), 'dock cleaner first');
assert(pref.includes('dock.children.length >= 10'), 'dock waits for 10 entries');
assert(today.includes('openCleaner()'), 'today guide uses same entry');
assert(html.includes('<h2>AI 智能清理 Agent 产生的垃圾</h2>'), 'cleaner title plain');
assert(css.includes('#fab-dock>button.dock-primary{background:#111113!important'), 'primary filled');
assert(css.includes('#fab-dock>button.dock-primary{position:sticky!important'), 'narrow sticky');

// 3) 今天页去重：连接/待确认只剩引导卡一处，输入区不再重复连接文件夹
assert(!today.includes("dayRow(uiText('连接')"), 'no duplicate connect row');
assert(!today.includes("dayRow(uiText('待确认')"), 'no duplicate approval row');
assert(!html.includes("openLibrary('sources')\">＋ 连接文件夹"), 'no duplicate folder tool');
assert(today.includes("uiText('常用入口')"), 'guide heading not 接着做 dup');
assert(today.includes('progress-empty'), 'progress empty hint');
assert(translations['还没有记下的项目进度。点右上角记一条，下次打开接着做。'], 'progress empty translated');

// 4) 侧栏瘦身：等我拍板置顶常开，其余折叠；id 一个不丢
const sidebar = html.slice(html.indexOf('<!-- Sidebar'), html.indexOf('<!-- FULLSCREEN VIEW -->'));
assert(sidebar.indexOf('等我拍板') < sidebar.indexOf('panel-fold'), 'approvals first, unfolded');
for (const id of ['approval-list-panel', 'secretary-kind', 'secretary-request', 'secretary-create',
  'secretary-drafts', 'group-chat-home', 'group-composer', 'group-chat-detail',
  'deferred-count', 'deferred-updates', 'connector-insights', 'panel-task-list',
  'panel-morning-report', 'panel-ontology-stats', 'panel-audit-log-list']) {
  assert(sidebar.includes(`id="${id}"`), `sidebar id kept: ${id}`);
}
for (const label of ['等我拍板', '帮我写邮件 · 排日程', '几个助手一起商量', '没看的更新',
  '已连接账号的动态', '提醒与待办', '最近做过什么']) {
  assert(sidebar.includes(label), `sidebar label: ${label}`);
  assert(translations[label] && translations[label].length === 7, `${label} 7 langs`);
}
assert(!sidebar.includes('连接器成果') && !sidebar.includes('智能体群聊')
  && !sidebar.includes('延后更新') && !sidebar.includes('最近审计'), 'sidebar jargon gone');
assert((sidebar.match(/<details class="panel-fold">/g) || []).length >= 7, 'sidebar folded');

// 5) 报错人话：六轮漏网的原始 error 全部走 humanError；新规则齐全
for (const raw of ["uiText('断开失败：')+error", 'error.textContent=config.last_error',
  "uiText('通道配置读取失败：')+error", 'JSON.stringify(out.errors',
  "uiText('合并失败：')+error", "uiText('检查更新失败：') + r.error",
  'bubble.textContent = errorText']) {
  assert(!html.includes(raw), `raw error off screen: ${raw}`);
}
for (const key of ['还没连接 AI 模型。先连接一个模型，再继续。',
  '用得太频繁或额度用完了。等一会儿再试，或去设置里看看额度。',
  '这件事已经在做了，不用重复点。等它做完再看。',
  '已经取消了，没有继续执行。',
  '本机 AI 还没准备好。等它启动完再试，或去设置里连接云端模型。']) {
  assert(pref.includes(key), `humanError rule: ${key}`);
  assert(translations[key] && translations[key].length === 7, `${key} 7 langs`);
}

// 6) 空状态下一步 + 窄屏
for (const key of ['还没有清理记录。清理后这里能恢复误删的文件。',
  '还没有任务。在对话里说一句想做的事，就会开始。',
  '还没有整理出相关资料。先连接一个文件夹，或在对话里聊聊，这里会慢慢有内容。']) {
  assert(html.includes(`uiText('${key}')`), `empty next-step: ${key}`);
  assert(translations[key] && translations[key].length === 7, `${key} 7 langs`);
}
assert(!html.includes('还没有整理出相关资料；聊天或添加文件夹后会逐步建立'), 'hardcoded zh empty gone');
const r7 = css.slice(css.indexOf('第七轮'));
assert(r7.includes('#chat-input{flex:1 1 100%}'), 'narrow chat input wraps');
assert(r7.includes('.day-tools{flex-wrap:wrap}'), 'day tools wrap');
assert(!/#(dc2626|059669|d97706|2563eb)/i.test(r7), 'round7 grayscale only');
console.log('test-ui-round7 ok');
