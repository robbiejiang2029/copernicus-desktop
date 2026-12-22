// test-channel-ontology.cjs —— 通道数据进本体防回潮（半做②：待确认/冲突/裁决）
const fs = require('fs');
const assert = require('assert');

const onto = fs.readFileSync('src-tauri/src/channel_ontology.rs', 'utf8');
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

const ok = (cond, msg) => { assert(cond, msg); console.log('ok -', msg); };

// ── 后端真实能力 ──
ok(onto.includes("review_status\": \"confirmed\"") || onto.includes('"review_status": "confirmed"'), '确认进本体=人工确认态');
ok(onto.includes('"confidence": 1.0'), '人工确认置信度 1.0');
ok(onto.includes('WHERE source_id=?1 AND remote_id=?2 AND deleted=0'), '确认前校验条目真实属于通道且未删除');
ok(onto.includes('fact.chars().count() > MAX_FACT_LEN'), '超长事实诚实跳过');
ok(onto.includes("json_set(COALESCE(metadata,'{}'),'$.ontology_node'"), '确认后回填 source_items.metadata.ontology_node');
ok(onto.includes("event,'channel_fact_confirmed'") || onto.includes("'channel_fact_confirmed'"), '确认写审计 channel_fact_confirmed');
ok(onto.includes("channel_fact_conflicts"), '冲突落显式冲突表（不自动合并）');
ok(onto.includes("event,'channel_fact_conflict'") || onto.includes("'channel_fact_conflict'"), '冲突写审计 channel_fact_conflict');
ok(onto.includes("keep_existing"), '冲突裁决二选一（保留本体版本/采用通道版本）');
ok(onto.includes("'$.previous_source'"), '采用通道版本时原来源留痕 previous_source');
ok(onto.includes("'channel_conflict_resolved'"), '裁决写审计 channel_conflict_resolved');
ok(onto.includes("status='resolved'"), '裁决后冲突闭环不再重复弹出');
ok(!onto.includes('Conflicts to resolve'.toLowerCase()) && !/Today|Pachat|Paseo/.test(onto), '来源中性化纪律：模块无参考产品名');

// ── 建表 ──
ok(daemon.includes('CREATE TABLE IF NOT EXISTS channel_fact_conflicts'), 'schema 含冲突表');
ok(daemon.includes('UNIQUE(fact_label,space,channel_id)'), '冲突表防重复记录');

// ── 命令注册 ──
for (const cmd of ['cmd_list_channel_pending_items','cmd_confirm_channel_facts','cmd_list_channel_conflicts','cmd_resolve_channel_conflict']) {
  ok(lib.includes(`channel_ontology::${cmd}`), `lib.rs 注册 ${cmd}`);
}

// ── 前端入口与面板 ──
ok(html.includes("openChannelOntologyPanel(config)"), '通道卡有「待确认进本体」入口');
ok(html.includes("cmd_list_channel_pending_items"), '面板拉真实待确认条目');
ok(html.includes("cmd_confirm_channel_facts"), '面板确认走真实命令');
ok(html.includes("cmd_list_channel_conflicts"), '面板列真实冲突');
ok(html.includes("cmd_resolve_channel_conflict") && html.includes('keepExisting:keep'), '裁决两路径真实调用');
ok(html.includes("fact.maxLength=120") || html.includes('maxLength=120'), '前端 fact 输入限长与后端一致');

// ── 语言键 ×7 值齐备 ──
const keys = ['通道数据进本体','待确认进本体','待确认条目','确认所选进本体','冲突待裁决','保留本体版本','采用通道版本','裁决','还没有需要你确认的内容。同步后出现的新资料会先放在这里，等你看过再收下。','没有冲突需要你决定。两边说法不一致时会出现在这里。','已按既有版本保留','已采用通道版本'];
for (const k of keys) {
  const m = langs.match(new RegExp(`"${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*\\[([^\\]]+)\\]`));
  ok(m && (m[1].match(/"/g) || []).length === 14, `语言键齐备（7 语言值）：${k}`);
}
// 带参数键
for (const k of ['已确认 %1 条，跳过 %2 条','有 %1 条同名冲突待裁决','本体已有来自 %1 的同名事实','勾选后可修改进入本体的表述']) {
  const m = langs.match(new RegExp(`"${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*\\[([^\\]]+)\\]`));
  ok(m && (m[1].match(/"/g) || []).length === 14, `语言键齐备（带参数）：${k}`);
}
// 前端引用的键都存在于语言表
for (const k of ['确认所选进本体','待确认进本体','通道数据进本体','冲突待裁决']) {
  ok(html.includes(`uiText('${k}')`), `前端实际使用键：${k}`);
}

console.log('\nchannel-ontology contract: all assertions passed');
