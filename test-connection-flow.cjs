#!/usr/bin/env node
// 连接流程与 UI 纪律回归（2026-12-18 用户反馈：0.6 Windows 文字可拖选、连接器 UI 混乱）
const assert = require('assert');
const fs = require('fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; console.log('ok -', msg); }

const css = fs.readFileSync('src/appearance.css', 'utf8');
const todayCss = fs.readFileSync('src/today.css', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const today = fs.readFileSync('src/today.js', 'utf8');
const langsPost = fs.readFileSync('src/languages.js', 'utf8');

// ① 文字选择纪律：普通 UI 不响应拖选，真实内容场景恢复可选（桌面应用不是网页）
ok(css.includes('body { user-select:none'), '全局禁选：body user-select:none');
ok(css.includes('user-select:none!important; -webkit-user-select:none!important') && css.includes('button, summary, select'), '按钮/折叠头/下拉强制禁选');
for (const sel of ['#chat-messages', '#fs-chat-messages', '#legacy-chat-results', '#ontology-evidence', '#task-modal-body', 'input, textarea']) {
  ok(css.includes(sel), `恢复可选场景：${sel}`);
}
ok(css.includes('.preset-intro-section'), '连接说明卡内容区可复制（对齐 Today 范式：连接界面说明文字可选）');

// ①-b 控制台直达：路径替用户铺好，只差复制 key（哲学⑧）；后端白名单 fail-closed
const libRs = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
ok(libRs.includes('cmd_open_connector_console'), '后端命令已注册：cmd_open_connector_console');
ok(daemonRs.includes('fn connector_console_url') && daemonRs.includes('https://api.slack.com/apps'), '控制台 URL 白名单在代码内（feishu/wecom/slack）');
ok(html.includes('preset-intro-console'), '说明卡有打开控制台按钮');
ok(html.includes("cmd_open_connector_console'") || html.includes('cmd_open_connector_console'), '前端调用控制台直达命令');
ok(html.includes('preset-intro-console-url'), '备用路径：控制台 URL 以可选文本展示');
ok(/function quickConnectChannel\(provider\) \{[\s\S]*?openPresetIntro\(preset\)/.test(html), '设置页快连先进说明卡再进表单（每次只让用户干一件事）');
ok(langsPost.includes('"打开控制台"') && langsPost.includes('"已在系统浏览器打开控制台"'), '控制台直达 i18n 键在位');

// ② today 页连接引导：无连接器时的唯一入口（哲学⑧：不用去设置页翻）
ok(today.includes("invoke('cmd_list_connector_configs')"), 'today 拉取连接器配置');
ok(today.includes('把日历、邮箱接入哥白尼，成果进对话与本体'), '引导文案在位');
ok(today.includes('去连接'), '入口动作文案');
ok(today.includes("getElementById('settings-group-connect')") && today.includes(".open = true"), '跳转自动展开设置页连接分组');
ok(today.includes("getElementById('connector-preset-catalog')"), '定位到连接器预设卡片（主路径）');

// ③ 设置页去重：配置列表折叠成数量摘要，不再与「连接总览」平铺重复
ok(html.includes('id="connector-configs-fold"') && html.includes('id="channel-configs-fold"'), '两个配置列表都有折叠宿主');
ok(html.includes("getElementById('connector-configs-fold')") && html.includes("getElementById('channel-configs-fold')"), '加载函数渲染到折叠宿主');
ok(html.includes('已配置的连接器') && html.includes('已配置的通道'), '折叠摘要文案');
ok(html.includes("c.status === 'empty' || c.status === 'error'"), '连接器异常状态自动展开');
ok(html.includes("configs.some(c => c.status === 'error' || c.status === 'auth_failed')"), '通道异常状态（含凭证被拒）自动展开');
ok(html.includes("getElementById('connector-advanced').open = true") && html.includes("getElementById('channel-advanced').open = true"), '编辑入口先展开高级设置再定位');

// ⑤ 连接前说明卡（参考主流连接中心范式：先看清边界再连接，哲学⑥⑪）
ok(html.includes('id="preset-intro-dialog"'), '说明卡 dialog 在位');
ok(html.includes('preset-intro-value') && html.includes('preset-intro-privacy') && html.includes('preset-intro-caution'), '三段结构：价值/数据边界/须知');
ok(html.includes("configure.onclick = () => openPresetIntro(preset)"), '预设卡片先进说明卡');
ok(html.includes('const PRESET_CREDENTIAL_STEPS'), '分步引导数据在位');
ok(html.includes('feishu:') && html.includes('wecom:') && html.includes('slack:') && html.includes('local_folder:'), '四类凭证路径都有真实步骤');
ok(html.includes('planned/limited 没有执行路径，不画假步骤'), '无执行路径的连接不画假步骤（诚实边界）');
ok(html.includes("preset-intro-steps-section'] ||") || html.includes("PRESET_CREDENTIAL_STEPS[preset.configMode === 'local_folder' ? 'local_folder' : preset.id]"), '步骤按预设匹配');
ok(html.includes('connect.onclick = () => { dialog.close(); applyConnectorPreset(preset); }'), '确认连接后才进配置表单');
ok(todayCss.includes('#preset-intro-dialog'), '说明卡样式在位');
ok(css.includes('.preset-card .preset-badge'), '卡片状态徽标样式在位');
ok(html.includes("preset-badge ${preset.status}"), '状态徽标按状态渲染');

// ⑥ i18n ×7
for (const k of ['连接', '去连接', '已配置的连接器', '已配置的通道', '把日历、邮箱接入哥白尼，成果进对话与本体',
  '连接后帮你做什么', '数据由你掌控', '需要保持关注', '如何获取凭证', '稍后再说',
  '打开 open.feishu.cn 并登录，创建「企业自建应用」', '把导出的 .ics（日历）或 .eml（邮件）文件放进同一个文件夹']) {
  const line = langsPost.split('\n').find(l => l.includes(`"${k}": [`));
  ok(!!line, `i18n 键存在：${k}`);
  ok((line.match(/,/g) || []).length >= 7, `i18n 键 ${k} 七种语言齐全`);
}

console.log(`\n全部通过：${passed} 项断言`);

// ⑥ Today 式连接状态词汇（2026-12-18 解包 Today CN app.asar 对照）
ok(html.includes("uiText('断开此连接？')") && html.includes("uiText('断开此通道？')"), '断开确认改为范围声明式提问');
ok(html.includes('只删除此连接配置，不再自动整理该来源'), '连接器断开：说明只删什么、保留什么');
ok(html.includes('将删除：') && html.includes('将保留：'), '通道断开：三段式范围声明（只删什么/保留什么/第三方口径，Today 范式 2026-12-18 落地）');
ok(html.includes('断开只影响本机；如需让凭证在第三方服务失效'), '通道断开：凭证边界如实（第三方失效去服务设置）');
ok(html.includes("uiText('已断开')"), '断开后有结果确认');
ok(html.includes('showChannelTestResult(report, config.name)') && html.includes('showChannelTestResult(report, channelConfig.name)'), '测试结果以连接名播报');
ok(!html.includes("uiText('通道认证成功')") && !html.includes('删除此连接器配置') && !html.includes('删除此通道配置和系统凭证'), '旧泛化文案已全部替换');
const langsTodayVocab = fs.readFileSync('src/languages.js', 'utf8');
for (const k of ['断开此连接？','断开此通道？','只删除此连接配置，不再自动整理该来源。已索引的资料保留，可在“我的资料”中单独撤权或删除。','将删除：','将保留：','已导入「我的资料」的本体对象与证据、任务、聊天记录、审计日志','断开只影响本机；如需让凭证在第三方服务失效，请前往该服务的账号设置。']) {
  ok(langsTodayVocab.includes(`"${k}"`), `i18n 键在位：${k.slice(0, 12)}…`);
}
