// test-v11-i18n.cjs —— 1.1 清理/对话/本体一屏+三栏文案键必须全进 languages.js 字典。
// 非中文界面漏中文是实机抓过的 P2；T()/tpl() 字面键与动态键（分组/类别/错误人话/
// 折叠标题/左栏条目）逐个核对，缺一个就红。读文件先 CRLF 归一化为 LF（铁律）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const translations = eval(read('src/languages.js').replace('const translations =', '(').replace(/;\s*$/, '') + ')');

let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

// 字典本身：每条 7 种语言齐全非空
const badShape = Object.entries(translations).filter(([, v]) =>
  !Array.isArray(v) || v.length !== 7 || v.some(x => typeof x !== 'string' || !x.trim()));
ok(badShape.length === 0, '字典每条恰好 7 个非空译文（共 ' + Object.keys(translations).length + ' 键）');

// T()/tpl() 字面键全覆盖
const missing = new Set();
for (const f of ['src/core-cleanup.js', 'src/core-chat.js', 'src/core-ontology.js', 'src/v11.js']) {
  for (const m of read(f).matchAll(/\b(?:T|tpl)\('((?:[^'\\]|\\.)*)'/g)) {
    const k = m[1].replace(/\\'/g, "'").replace(/\\n/g, '\n');
    if (!(k in translations) && !(k.trim() in translations)) missing.add(f + ': ' + k);
  }
}
ok(missing.size === 0, 'core-cleanup/core-chat/core-ontology/v11 字面文案键无缺失' + (missing.size ? '，缺：' + [...missing].join(' | ') : ''));

// 动态键：类别名/分组标题与提示/错误人话/三元按钮/折叠标题/左栏条目
const dynamic = [
  '临时文件', '包管理缓存', '构建产物', '旧日志', '重复下载', '过期中间产物', '空目录', '大文件', '其他',
  '可直接清理', '需你确认', '建议保留',
  '临时文件、缓存这类，删了能自己长回来，已默认勾选',
  '可能是交付物或还在用的东西，逐项看过再勾',
  '大文件这类，可能是你的资料，默认不勾；真要清逐项勾',
  '重新扫描', '扫描垃圾文件',
  '旧清理区（保留）', '资料库（保留）', '多智能体与群聊（保留）',
];
// 对话/本体动态键：常量表保持中文、渲染时 T()，从模块导出逐个取（node 无 uiText，回退中文）
const chat = require('./src/core-chat.js');
Object.values(chat.MODES).forEach(m => dynamic.push(m.label, m.sendLabel, m.desc, m.placeholder));
chat.QUICK_ACTIONS.forEach(q => dynamic.push(q.label));
dynamic.push(chat.CLAIM_WARNING,
  '帮我把这段话改得客气一点', '我上次记的项目做到哪了？', '明天要开会，帮我想想准备什么');
['running', 'wait_approval', 'completed', 'done', 'failed', 'stopped', 'paused', 'pending']
  .forEach(s => dynamic.push(chat.taskStatusLabel(s)));
const ont = require('./src/core-ontology.js')._pure;
['person', 'org', 'project', 'event', 'promise', 'money', 'fact', 'document', 'directory',
  'folder', 'file', 'spreadsheet', 'image', 'video', 'conversation', '']
  .forEach(k => dynamic.push(ont.kindLabel(k)));
['fresh', 'aging', 'stale'].forEach(t => dynamic.push(ont.tierText(t)));
['confirmed', 'corrected', 'pending'].forEach(s => dynamic.push(ont.reviewText(s)));
['pending', 'running', 'wait_approval'].forEach(s => dynamic.push(ont.taskStatusText(s)));
const dynMissing = [...new Set(dynamic)].filter(k => !(k in translations));
ok(dynMissing.length === 0, '动态文案键无缺失' + (dynMissing.length ? '，缺：' + dynMissing.join(' | ') : ''));

// 占位符：译文与中文键一致（{size}/{n}/{date} 等不能丢）
const ph = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
const badPh = Object.entries(translations).filter(([k, v]) => v.some(x => ph(x) !== ph(k)));
ok(badPh.length === 0, '全部译文占位符与中文键一致' + (badPh.length ? '，坏：' + badPh.map(([k]) => k).join(' | ') : ''));

// 重复键：JS 对象后条覆盖前条，「恢复」曾一词两义（继续任务/恢复文件）被覆盖成 Restore。
// 源文本逐行扫键，重复即红；语义拆分：继续=Resume、恢复=Restore，各自失败文案分开。
const keyLines = [...read('src/languages.js').matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*\[/gm)].map(m => m[1]);
const dupKeys = [...new Set(keyLines.filter((k, i) => keyLines.indexOf(k) !== i))];
ok(dupKeys.length === 0, '字典无重复键' + (dupKeys.length ? '，重复：' + dupKeys.join(' | ') : ''));
ok(translations['恢复'][1] === 'Restore' && translations['继续'][1] === 'Continue' &&
   translations['恢复失败：'][1].startsWith('Restore failed') &&
   translations['继续失败：'][1].startsWith('Resume failed'),
  '恢复=Restore / 继续=Continue 语义拆分不串');


// index.html 旧面板漏网键：placeholder（preferences 按字典翻属性）、权限/设备/Agent
// 详情映射值、连接器凭证步骤（渲染时 uiText(step)）曾整批不在字典，非中文界面漏中文。
// 逻辑匹配串（'已停止当前任务'/'还没连接 AI 模型'）与注释不译，不在此列。
const indexKeys = [
  '点「选择文件夹…」授权，不用输入', '粘贴服务商给的一段码，自动拆分', '留空用默认',
  '例如：工作日历', '点「选择…」授权文件夹，不用输入', '粘贴 应用标识:密钥，自动拆分填充',
  '例如：公司飞书', '飞书 App ID、企业微信 Corp ID；Slack 可填工作区名称',
  '留空沿用已保存的凭证', 'https://…/authorize（高级设置）', 'https://…/token（高级设置）',
  '已授权。撤销后立即失去对应能力，并自动清理已索引数据（源文件不动）',
  '已撤销。对应能力立即停用，已索引数据已自动清理，源文件不动',
  '授权状态异常（未知值），请重新选择授权或撤销',
  '系统拒绝了文件夹读取。点“打开系统设置”完成授权后回来重试',
  '设备已移除，相关能力已失效；重新登录后可恢复',
  '设备身份信息丢失，请在该设备重新登录后再派发任务',
  '适配器程序已失效，请重新登记；重新登记后可再次检测',
  '工作区目录已失效，请重新登记；重新登记后可再次检测',
  '健康检测仅校验程序与工作目录存在性；版本探测未实现，不伪造版本信息',
  '回到这里把 Token 粘贴到密钥输入框',
  '打开 notion.so/my-integrations 并创建「内部集成」（Internal Integration）',
  '在要同步的页面点右上「···」→「连接」→ 选择该集成（只读默认权限）',
  '回到这里把 Integration Secret（ntn_ 开头）粘贴到密钥输入框',
  '打开 Todoist 设置 → 集成 → 开发者，复制 API 令牌',
  '回到这里把令牌粘贴到密钥输入框（不用填应用标识）', '保存后自动测试并同步你的任务',
  '打开 Linear 设置 → API，创建 Personal API Key 并复制',
  '回到这里把 Key 粘贴到密钥输入框（不用填应用标识）', '保存后自动测试并同步你负责的议题',
  '邮件', '查看失败文件（最多显示 100 条）', '【任务结果】',
  '移出成员「{name}」？发言记录保留，之后可以重新添加。',
];
const idxMissing = indexKeys.filter(k => !(k in translations));
ok(idxMissing.length === 0, 'index.html 旧面板文案键无缺失（' + indexKeys.length + ' 键）' +
  (idxMissing.length ? '，缺：' + idxMissing.join(' | ') : ''));
const indexHtml = read('src/index.html');
ok(indexHtml.includes("uiText('查看失败文件（最多显示 100 条）')") &&
   indexHtml.includes("uiText('【任务结果】')") &&
   indexHtml.includes("uiText(insight.kind === 'calendar' ? '日历' : '邮件')") &&
   !indexHtml.includes("+ '」？发言记录保留"),
  'index.html 四处调用点走 uiText（失败文件/任务结果/洞察类别/移出成员整句）');

// index.html 模板拼接整句：曾裸写中文模板串（${} 拼接），非中文界面整句漏中文。
// 改整句 uiText + {占位} 后逐键核对，并断言裸模板串不再出现。
const tplKeys = [
  '正在整理资料：已检查 {done} / {total} 项；你可以继续使用其他功能。',
  '可走云端；检测到 {n} 项需要脱敏。请人工核对未识别的敏感内容。',
  '已保存：{model} · {url}', '连接正常 · {model} · {reply} · 已安装：{models}',
  '{status} · 当前正文 {docs} 份 · 最近扫描新增 {added}、修改 {changed}、未变 {unchanged}、删除 {deleted} 项 · {parsed} 份正文 / {errors} 个错误 / {skipped} 项跳过 · 最近扫描 {at}',
  '{status} · 当前正文 {docs} 份', ' · 最近扫描 {at}', '扫描未完成（可续跑）：{root}',
  '已登记 {name}。允许参数：{args}', '已选 {roots} 个目录 · 已读取 {docs} 份正文 · {pending} 份待语义索引',
  '本轮整理 {chunks} 段内容 · 已完成 {done}/{total} 份文件 · 还有 {left} 份',
  '置信度 {pct}%', '整理时间：{at}', '资料条目',
  '近 14 天活跃 {active}/14 天 · 近 7 天完成 {done} 项任务\n近 30 天本地处理比例 {ratio}（本地 {local} / 云端 {cloud} 次）\n{days}',
];
const tplMissing = tplKeys.filter(k => !(k in translations));
ok(tplMissing.length === 0, 'index.html 模板整句键无缺失（' + tplKeys.length + ' 键）' +
  (tplMissing.length ? '，缺：' + tplMissing.join(' | ') : ''));
ok(!indexHtml.includes('`正在整理资料：已检查 ${') && !indexHtml.includes('`可走云端；检测到 ${') &&
   !indexHtml.includes('`已保存：${') && !indexHtml.includes('`连接正常 · ${') &&
   !indexHtml.includes('· 当前正文 ${') && !indexHtml.includes('`扫描未完成（可续跑）：${') &&
   !indexHtml.includes('`已登记 ${') && !indexHtml.includes('`已选 ${') &&
   !indexHtml.includes('`近 14 天活跃 ${') && !indexHtml.includes('`本轮整理 ${') &&
   !indexHtml.includes('· 置信度 ${') && !indexHtml.includes('整理时间：${') &&
   !indexHtml.includes('<span class="info-label">资料条目</span>') &&
   !indexHtml.includes('>加载中…</p>'),
  'index.html 裸中文模板串已清（整句 uiText）');

// index.html 静态文案全覆盖：preferences 按字典翻静态文本节点（trim 后精确键）
// 与 placeholder/title/aria-label 属性，键不在字典就整句漏中文（连接器/通道
// 设置区曾漏 36 条）。剥 script/style 后逐条核对，新增静态中文没补键就红。
const staticHtml = indexHtml.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
const zhRe = /[一-鿿]/;
const staticMissing = new Set();
for (const m of staticHtml.matchAll(/>([^<>]+)</g)) {
  const t = m[1].trim();
  if (zhRe.test(t) && !(t in translations)) staticMissing.add(t);
}
for (const m of staticHtml.matchAll(/(?:placeholder|title|aria-label)="([^"]*)"/g)) {
  if (zhRe.test(m[1]) && !(m[1] in translations)) staticMissing.add(m[1]);
}
ok(staticMissing.size === 0, 'index.html 静态文案+属性键全覆盖' +
  (staticMissing.size ? '，缺：' + [...staticMissing].join(' | ') : ''));

console.log('\nv11-i18n: ' + passed + '/' + passed + ' passed');
