// 1.1 极简三栏断言：左通讯置顶双核心 / 中间任务 / 右产出固定可折叠 /
// 右上角唯一设置 / 无底部 dock 悬浮 / 清理一屏概览 / toast 顶部单例。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const html = read('src/index.html'), js = read('src/v11.js'), css = read('src/v11.css');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

ok(html.includes('v11.css') && html.includes('v11.js'), 'v11 资源已接入');
ok(js.includes("left.id = 'v11-left'") && js.includes("center.id = 'v11-center'") && js.includes("right.id = 'v11-right'"), '三栏骨架');
ok(js.includes("name: '磁盘清理'") && js.includes("name: '我的本体'") && js.includes('pin: true'), '左栏置顶双核心');
ok(js.includes("name: '助手与多智能体'"), '左栏通讯/多智能体');
ok(js.includes('v11-approval-badge'), '等我拍板红点');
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
ok(js.includes("v = 'cleaner'"), '首屏落磁盘清理');
ok(js.includes("addEventListener('languagechange-ui'") && js.includes('mountCore()') && js.includes('s.ctl.destroy()'), '切语言三屏销毁重挂不留旧语言');
ok(js.includes('const relabelShell') && js.includes('relabelShell();') && js.includes('rowParts.forEach') && js.includes('paintOverviewLabels();'), '切语言外壳静态标签即时换不用重启');
console.log(`v11 three-column: ${n}/${n} passed`);
