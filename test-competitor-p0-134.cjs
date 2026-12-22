// 竞品 P0-1/3/4 契约回归（无 cargo 时守住关键不变量；Rust 单测在各模块内）。
const fs = require('fs'), assert = require('assert');
const read = f => fs.readFileSync(f, 'utf8');
const p0 = read('src-tauri/src/competitor_p0.rs');
const brain = read('src-tauri/src/brain.rs');
const cleaner = read('src-tauri/src/disk_cleaner.rs');
const daemon = read('src-tauri/src/daemon.rs');
const lib = read('src-tauri/src/lib.rs');
const b5 = read('src/block5.js');
const op = read('src/ontology-port.js');
const index = read('src/index.html');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ── P0-1 新鲜度 + 先审后存 ──
ok(p0.includes('days <= 30') && p0.includes('days <= 90'), '新鲜度三档阈值写死 30/90');
for (const k of ['还新鲜', '有点旧了', '该确认一下了', '确认时间未知', '你亲口说的', '等你点头的记忆',
  '把以前用的 AI 认识你的东西搬过来', '选中的都存下来', '都不要了', '还对'])
  ok(b5.includes(k), '记忆界面人话: ' + k);
ok(p0.includes('pending_memory_imports'), '待确认导入表');
ok(p0.includes('未确认不进本体') || p0.includes('不直接进本体'), '先审后存注释');
ok(p0.includes("status='pending'"), '导入只进待确认区');
ok(p0.includes('memory_confirmed_fresh') && p0.includes('memory_import_accepted')
  && p0.includes('memory_import_rejected'), '确认/导入/拒绝写审计');
ok(!b5.includes('prompt('), '记忆编辑不用原生 prompt');
ok(b5.includes('data-edit-save') && b5.includes('data-del-yes'), '页面内编辑/删除确认');
ok(brain.includes("json_extract(n.props,'$.last_confirmed_at')"), '搜索按最后确认降权');
ok(index.includes('freshnessTag') && index.includes('该确认一下了，可能已变'), '主界面标注久未确认');
ok(p0.includes('review_batch_ids') && p0.includes('.take(5)'), '晨报复核每天最多 5 条');
ok(b5.includes('都还对') && b5.includes('有 {n} 条记忆很久没确认了'), '简报复核入口');

// ── P0-3 权限三档 + 整包导出迁移 ──
for (const k of ['只这一次', '这个任务里可以', '长期可以', '谁能动你的东西', '收回',
  '把你的本体打包带走', '撤销这次导入，回到导入前'])
  ok(op.includes(k), '授权/整包界面人话: ' + k);
ok(op.includes("let grantTier='once'"), '授权默认最严档');
ok(p0.includes("CHECK(duration_tier IN ('once','task','longterm'))"), '时长三档落库');
ok(p0.includes('长期授权要再确认一次'), '长期档二次确认');
ok(p0.includes("status='consumed'"), '只这一次用完即失效');
ok(p0.includes('task_is_terminal'), '任务档随任务结束失效');
ok(p0.includes('查不到有效授权') || p0.includes('默认拒绝'), '无授权默认拒绝');
ok(daemon.includes('enforce_cli_adapter_grant(&db, id, &name, &tier, false)')
  && daemon.includes('enforce_cli_adapter_grant(&db, id, &name, &tier, true)'),
  '外部助手执行闸门：先查不耗、执行前消费');
ok(daemon.includes('CREATE TABLE IF NOT EXISTS access_grants')
  && daemon.includes('CREATE TABLE IF NOT EXISTS pending_memory_imports'), '新表进 daemon schema');
ok(brain.includes('"version": 3') && brain.includes('"manifest"'), '导出 v3 + manifest');
ok(brain.includes('Some(1 | 2 | 3)'), '导入兼容 v1/v2/v3');
ok(brain.includes('import:backup') && brain.includes('导入绝不刷新 last_confirmed_at'),
  '导入标来源且不刷新确认时间');
ok(p0.includes('cmd_preview_ontology_import') && p0.includes('只读解析，不落库'), '导入预览不落库');
ok(p0.includes('ontology-import-snapshot.json') && p0.includes('快照写失败就不导入'),
  '导入前快照，失败不导入');
ok(p0.includes('cmd_undo_last_ontology_import'), '撤销导入命令');
ok(op.includes('cmd_preview_ontology_import') && op.includes('cmd_import_ontology_with_undo'),
  '前端先预览后导入');

// ── P0-4 成果数字回链 ──
ok(cleaner.includes('cmd_cleaner_outcome_summary')
  && cleaner.includes('cmd_list_cleaner_outcome_items'), '成果汇总/明细命令');
ok(cleaner.includes('outcome_summary_separates_quarantine_from_freed'), '汇总口径单测');
ok(cleaner.includes('"quarantined_now"') && cleaner.includes('"freed"')
  && cleaner.includes('"other"'), '隔离/真释放/其他分开汇总');
ok(cleaner.includes('deleted_record_only') && cleaner.includes('in_quarantine_restorable'),
  '文件状态人话键');
ok(cleaner.includes('"audit_id": r.get::<_, String>(7)?'), '历史回传 audit_id 供回链');
ok(!b5.includes('limit:30') && !/purge\|reclaim\|delete/.test(b5),
  '成果数字不再前端最近30条正则求和');
for (const k of ['已经真正腾出', '先放进隔离区', '还没真正腾出空间', '看看删了什么',
  '依据在这儿，按批次看', '已删除，只能看记录', '在隔离区，还能恢复', '早期记录，明细不全'])
  ok(b5.includes(k), '成果回链文案: ' + k);
ok(b5.includes('cmd_cleaner_outcome_summary') && b5.includes('cmd_list_cleaner_outcome_items'),
  '前端接服务端汇总与明细');
ok(!b5.includes('new_memories'), '简报不展示不存在的夜间新记忆数');
ok(b5.includes('夜间整理有 {n} 条建议等你看') && b5.includes('看看任务') && b5.includes('去看看'),
  '简报数字可点开明细');

// 命令全部注册
for (const c of ['cmd_list_memory_freshness', 'cmd_confirm_memory_fresh',
  'cmd_pick_memory_import_source', 'cmd_import_external_memory_preview',
  'cmd_list_pending_memory_imports', 'cmd_resolve_pending_memory',
  'cmd_list_access_grants', 'cmd_create_access_grant', 'cmd_revoke_access_grant',
  'cmd_check_access_grant', 'cmd_ontology_export_summary',
  'cmd_preview_ontology_import', 'cmd_import_ontology_with_undo',
  'cmd_get_ontology_import_snapshot', 'cmd_undo_last_ontology_import',
  'cmd_delete_ontology_import_snapshot', 'cmd_cleaner_outcome_summary',
  'cmd_list_cleaner_outcome_items'])
  ok(lib.includes(c), '命令注册: ' + c);

console.log('competitor-p0-134 ok (' + n + ' assertions)');
