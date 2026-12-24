// 审批超时欠账：后端每分钟清扫并发 approval-timeout 事件，前端原先没人听，
// 超时落态后卡片还挂着批准按钮、截止文案过期后仍说「快到时间了」。
// 静态回归：监听刷新+人话提示、过期文案如实、后端清扫/竞态口径不变。
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };

const html = read('src/index.html');
ok('前端监听 approval-timeout 并刷新', /listen\('approval-timeout', e => \{\s*loadAll\(\);/.test(html));
ok('超时提示说清没做+可重新申请', html.includes("uiText('有 {n} 件事因为没等到你答应，已经不做了，可在审批箱重新申请。')"));
ok('提示条数取事件 count 且有兜底', html.includes('(e.payload && e.payload.count) || 1'));
ok('主界面过期文案如实不说快到时间', html.includes("if (t - now <= 0) return uiText('超时没答应，没做');"));
ok('未过期仍显示截止提醒', html.includes('快到时间了：{time} 前不答应就不做了。'));

const b6 = read('src/block6.js');
ok('审批箱过期文案如实', b6.includes("if(t-now<=0)return T('超时没答应，没做');"));
ok('审批箱超时行带重新申请入口', b6.includes('data-reapply') && b6.includes("T('重新申请')"));

const daemon = read('src-tauri/src/daemon.rs');
ok('后端定时清扫并发事件', daemon.includes('spawn_approval_timeout_sweep') && daemon.includes('"approval-timeout"'));
ok('清扫原子落 rejected_timeout', daemon.includes("decision='rejected_timeout'") && daemon.includes('WHERE id=?2 AND resolved=0'));
ok('批准前先清扫防过期批准', daemon.slice(daemon.indexOf('pub async fn cmd_resolve_approval')).includes('sweep_expired_approvals(&db, &chrono::Utc::now())'));

const langs = read('src/languages.js');
for (const key of ['有 {n} 件事因为没等到你答应，已经不做了，可在审批箱重新申请。', '超时没答应，没做']) {
  const m = langs.match(new RegExp('"' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '": \\[(.*?)\\]'));
  ok(`字典键「${key.slice(0, 12)}…」七语言齐全`, !!m && (m[1].match(/", ?"/g) || []).length === 6);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
