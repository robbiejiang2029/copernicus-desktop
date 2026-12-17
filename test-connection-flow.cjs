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
const langs = fs.readFileSync('src/languages.js', 'utf8');

// ① 文字选择纪律：普通 UI 不响应拖选，真实内容场景恢复可选（桌面应用不是网页）
ok(css.includes('body { user-select:none'), '全局禁选：body user-select:none');
ok(css.includes('user-select:none!important; -webkit-user-select:none!important') && css.includes('button, summary, select'), '按钮/折叠头/下拉强制禁选');
for (const sel of ['#chat-messages', '#fs-chat-messages', '#legacy-chat-results', '#ontology-evidence', '#task-modal-body', 'input, textarea']) {
  ok(css.includes(sel), `恢复可选场景：${sel}`);
}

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
ok(html.includes("configs.some(c => c.status === 'error')"), '通道异常状态自动展开');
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
  const line = langs.split('\n').find(l => l.includes(`"${k}": [`));
  ok(!!line, `i18n 键存在：${k}`);
  ok((line.match(/,/g) || []).length >= 7, `i18n 键 ${k} 七种语言齐全`);
}

console.log(`\n全部通过：${passed} 项断言`);
