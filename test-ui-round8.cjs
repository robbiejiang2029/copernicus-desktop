// 界面八轮：七语言残留清零（夜间整理/存储用量/清理说明/确认框模板）、
// 设置分组人话、关于版本号任意语言不写死、dock 英文一行与窄屏渐隐、
// 今天页圆环不裁切、设置卡窄屏单列、今天页返回形状防御。
const fs = require('fs'), assert = require('assert'), vm = require('vm');
const read = f => fs.readFileSync(f, 'utf8');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(read('src/languages.js') + ';this.translations = translations;', ctx);
const translations = ctx.translations;
const html = read('src/index.html'), pref = read('src/preferences.js'),
  today = read('src/today.js'), css = read('src/design-system.css');
const seven = key => {
  assert(translations[key] && translations[key].length === 7, `7 langs: ${key}`);
  assert(!/[一-鿿]/.test(translations[key][1]), `en clean: ${key}`);
};

// 1) 英文界面残留中文清零：此前整段没译文的静态文案
for (const key of ['启用夜间整理', '安静时段', '至', '保存时段设置', '立即整理一次',
  '把模型移出内存', '压缩数据库', '删除到期隔离文件',
  '夜里电脑空闲时，自动重新整理新文件、检查重复资料。电脑休眠或关机时做不了；醒来后两小时内会补做一次。整理只会给出建议，用不用由你决定。',
  '扫描 Agent 工作区和你授权过的目录，找出临时文件、包缓存、旧日志、重复下载等垃圾。清理时先移进隔离区，这时还不释放空间；30 天后真删才释放，安全的那类可以马上真删。删错了随时能从清理历史恢复。',
  '打开方式、AI 模型、连接和隐私，都在这里管。']) {
  assert(html.includes(key), `static text present: ${key.slice(0, 20)}`);
  seven(key);
}
for (const jargon of ['增量重扫', '语义索引和本体重复对象', '回收隔离区到期文件',
  'AI 服务（本机 AI · 云端模型 · Agent）', '连接（连接器 · 通道 · 设备 · 归档）',
  '资料与隐私（授权 · 隐私 · 备份 · 空间）']) {
  assert(!html.includes(jargon), `jargon off screen: ${jargon}`);
}
for (const key of ['连接 AI 模型（本机 / 云端）', '连接邮箱、日历和设备', '隐私、备份与清理空间']) {
  assert(html.includes(`<summary>${key}</summary>`), `settings summary: ${key}`);
  seven(key);
}

// 2) 存储用量：走 uiText 模板、缺字段不显示 undefined
for (const key of ['哥白尼资料库：{size} · {path}',
  '文件正文 {n} 份 · 搜索索引 {m} 段（约 {size}）',
  '失效的搜索索引 {n} 段（约 {size}）',
  '本机 AI 模型：{size} · {path}', '路径还没读到']) {
  assert(html.includes(`uiText('${key}')`), `storage template: ${key}`);
  seven(key);
}
assert(!html.includes('本体数据库：${'), 'storage hardcoded zh gone');
assert(html.includes("s.database_path || uiText('路径还没读到')"), 'storage path guard');
assert(html.includes('const num = v =>'), 'storage number guard');

// 3) 确认框/提示模板走 uiText，不再写死中文
for (const key of ['从任务记录中移除“{title}”？这不会删除你的原始文件。',
  '已撤销访问，清除了 {n} 项本地索引',
  '备份完成 · {size} MB · 完整性检查 {result} · {path}',
  '恢复完成 · {size} MB · 完整性检查 {result} · 请退出并重新打开应用',
  '清理 {n} 段失效的搜索索引（约 {size}）？不会删除文件正文或源文件。',
  '已清理 {n} 段失效的搜索索引',
  '确认把“{from}”合并到“{to}”？相关资料和授权会一起迁移，可以撤销。',
  '排除“{name}”？它会从资料里移除，以后自动整理也不会再加回同名内容。']) {
  assert(html.includes(`uiText('${key}')`), `confirm template: ${key.slice(0, 24)}`);
  seven(key);
}
// 去掉 uiText('…') 片段后，confirm/toast/prompt 模板里不许再有写死中文
const stripped = html.replace(/uiText\('(?:[^'\\]|\\.)*'\)/g, "uiText('')");
assert(!/(confirm|showToast|prompt)\(`[^`]*[一-鿿]/.test(stripped), 'no hardcoded zh dialog/toast');

// 4) 空状态人话
for (const key of ['还没有需要你确认的内容。同步后出现的新资料会先放在这里，等你看过再收下。',
  '没有冲突需要你决定。两边说法不一致时会出现在这里。',
  '夜里整理暂时没有新发现。安静时段会检查重复资料和失效的搜索索引。',
  '还没有助手。先选一个模板，或直接新建一个。',
  '还没有一起商量的对话。邀请至少两个助手，围绕一个目标开始。']) {
  assert(html.includes(`uiText('${key}')`), `empty human: ${key.slice(0, 20)}`);
  seven(key);
}

// 5) 关于版本号：任意语言/切语言后都换成后端真实版本，不写死
assert(pref.includes('Copernicus \\d+\\.\\d+\\.\\d+'), 'about version regex');
assert(pref.includes("addEventListener('languagechange-ui', () => { label(); applyAbout(); })"),
  'about re-applied on language change');
assert(!pref.includes("replace('Copernicus 0.6.0'"), 'about no zh-only replace');

// 5b) 状态栏本机 AI 标签：切语言后跟随语言（实机发现 updateStatusBar 只在启动/保存连接时调用）
assert(html.includes("addEventListener('languagechange-ui', async () => {"), 'status bar listener registered');
assert(html.includes("updateStatusBar(await invoke('cmd_get_state'))"), 'status bar re-applied on language change');

// 6) 今天页返回形状防御：非数组不抛错、引导卡照常渲染
assert(today.includes('Array.isArray(progress.value)'), 'progress guard');
assert(today.includes('Array.isArray(carryover.value)'), 'carryover guard');
assert(today.includes('Array.isArray(messages.value)'), 'messages guard');
assert(today.includes('Array.isArray(tasks.value)'), 'tasks guard');

// 7) 整齐批 CSS：dock 一行/渐隐、圆环不裁、设置卡单列、平衡换行
const r8 = css.slice(css.indexOf('第八轮'));
assert(r8.includes('max-width:min(1280px,calc(100vw - 24px))'), 'dock wide enough for en');
assert(r8.includes('#fab-dock::after'), 'dock scroll fade');
assert(r8.includes('linear-gradient(to right,rgba(255,255,255,0)'), 'dock fade gradient');
assert(r8.includes('.skyline{transform:none}'), 'skyline not clipped');
assert(r8.includes('.shell-cards{grid-template-columns:minmax(0,1fr)!important'), 'shell cards stack');
assert(r8.includes('text-wrap:balance'), 'balanced wrapping');
assert(!/#(dc2626|059669|d97706|2563eb)/i.test(r8), 'round8 grayscale only');
// 8) 实机回归二轮（2026-12-23，main d8da0ff 实测发现）：编辑配置区「模型（点选）」
//    与「高级设置：自定义服务地址或协议」两个静态标签整段没有译文；助手列表空态
//    文案切语言后不重渲染。补译文 + 补 languagechange-ui 重渲染监听。
for (const key of ['模型（点选）', '高级设置：自定义服务地址或协议']) {
  assert(html.includes(key), `static label present: ${key}`);
  seven(key);
}
assert(html.includes("addEventListener('languagechange-ui', renderSmartAgents)"),
  'smart agent list re-rendered on language change');

console.log('test-ui-round8 ok');
