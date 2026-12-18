//! 通道数据进本体（进度审视第十章半做②）：
//! 通道同步进来的消息/联系人作为「待确认」条目列出，用户逐条勾选确认后
//! 以人工确认态（kind=fact、review_status=confirmed、confidence=1.0）写入个人本体；
//! 同名事实若来自不同来源（本地文件/对话/其他通道），如实列为冲突由用户裁决，
//! 绝不自动覆盖他人来源的证据（哲学⑬：来源与审计边界不可削弱）。
//! 哲学⑪：待确认列表全部来自 source_items 真实条目，不提取不编造候选事实。

use rusqlite::Connection;

const MAX_FACT_LEN: usize = 120;
const MAX_ITEMS: usize = 50;

fn fact_source(channel_id: &str) -> String {
    format!("channel:{channel_id}")
}

/// 通道的待确认条目：最近未删除的 source_items，标注是否已确认进本体。
pub fn list_channel_pending_items(
    db: &Connection,
    channel_id: &str,
    limit: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let limit = limit.clamp(1, MAX_ITEMS);
    let exists: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM channel_configs WHERE id=?1",
            [channel_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists == 0 {
        return Err("通道不存在".into());
    }
    let mut stmt = db
        .prepare(
            "SELECT remote_id,item_type,title,content,source_uri,updated_at,
                    json_extract(metadata,'$.ontology_node') IS NOT NULL
             FROM source_items
             WHERE source_id=?1 AND deleted=0
             ORDER BY updated_at DESC LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![channel_id, limit as i64], |r| {
            Ok(serde_json::json!({
                "remote_id": r.get::<_, String>(0)?,
                "item_type": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "content": r.get::<_, Option<String>>(3)?,
                "source_uri": r.get::<_, Option<String>>(4)?,
                "updated_at": r.get::<_, String>(5)?,
                "confirmed": r.get::<_, i64>(6)? != 0,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 用户勾选确认：(remote_id, 用户认可的 fact 文本)。
/// - remote_id 必须真实存在于该通道且未删除，否则整条跳过（不猜）；
/// - fact 为空/超长跳过（与群聊确认同口径，越界条目诚实跳过）；
/// - 同 kind=fact+label+space 已有节点且来源不同 → 记为冲突返回，不写入；
/// - 来源相同 → 幂等更新并回填 source_items.metadata.ontology_node；
/// - 新建 → 写本体（人工确认态）+ 回填 metadata + L1 审计。
pub fn confirm_channel_facts(
    db: &mut Connection,
    channel_id: &str,
    items: &[(String, String)],
) -> Result<serde_json::Value, String> {
    let (provider, space): (String, String) = db
        .query_row(
            "SELECT provider,space FROM channel_configs WHERE id=?1",
            [channel_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| "通道不存在".to_string())?;
    let source = fact_source(channel_id);
    let now = chrono::Utc::now().to_rfc3339();
    let mut confirmed = 0usize;
    let mut skipped = 0usize;
    let mut conflicts: Vec<serde_json::Value> = Vec::new();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for (remote_id, fact) in items {
        let fact = fact.trim();
        if fact.is_empty() || fact.chars().count() > MAX_FACT_LEN {
            skipped += 1;
            continue;
        }
        // 该条目必须真实属于本通道且未删除——引用不存在的条目整条跳过。
        let belongs: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM source_items
                 WHERE source_id=?1 AND remote_id=?2 AND deleted=0",
                rusqlite::params![channel_id, remote_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if belongs == 0 {
            skipped += 1;
            continue;
        }
        let existing: Option<(String, String)> = tx
            .query_row(
                "SELECT id, json_extract(props,'$.source') FROM ontology_nodes
                 WHERE kind='fact' AND label=?1 AND space=?2
                   AND json_extract(props,'$.path') IS NULL",
                rusqlite::params![fact, space],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    ))
                },
            )
            .ok();
        if let Some((node_id, existing_source)) = existing {
            if existing_source != source {
                // 不同来源的同名事实：如实列为冲突，等用户裁决，不自动合并。
                tx.execute(
                    "INSERT INTO channel_fact_conflicts(id,fact_label,space,existing_node_id,existing_source,channel_id,provider,status,created_at)
                     VALUES(?1,?2,?3,?4,?5,?6,?7,'open',?8)
                     ON CONFLICT(fact_label,space,channel_id) DO UPDATE SET status='open'",
                    rusqlite::params![
                        uuid::Uuid::new_v4().to_string(),
                        fact, space, node_id, existing_source, channel_id, provider, now
                    ],
                ).map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'channel_fact_conflict',?2,'L1',?3)",
                    rusqlite::params![
                        uuid::Uuid::new_v4().to_string(),
                        format!("channel={channel_id}; item={remote_id}; label={fact}; existing_source={existing_source}"),
                        now
                    ],
                ).map_err(|e| e.to_string())?;
                conflicts.push(serde_json::json!({
                    "remote_id": remote_id,
                    "fact": fact,
                    "existing_node_id": node_id,
                    "existing_source": existing_source,
                    "incoming_source": source,
                }));
                continue;
            }
            // 同来源重复确认：幂等，补齐 metadata 回填即可。
            backfill_metadata(&tx, channel_id, remote_id, &node_id)?;
            confirmed += 1;
            continue;
        }
        let props = serde_json::json!({
            "source": source,
            "channel_id": channel_id,
            "provider": provider,
            "space": space,
            "review_status": "confirmed",
            "confidence": 1.0,
        });
        let node_id = crate::brain::Brain::upsert_node(&tx, "fact", fact, props)
            .map_err(|e| e.to_string())?;
        backfill_metadata(&tx, channel_id, remote_id, &node_id)?;
        tx.execute(
            "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'channel_fact_confirmed',?2,'L1',?3)",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                format!("channel={channel_id}; item={remote_id}; node={node_id}; fact={fact}"),
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        confirmed += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "confirmed": confirmed,
        "skipped": skipped,
        "conflicts": conflicts,
    }))
}

fn backfill_metadata(
    db: &Connection,
    channel_id: &str,
    remote_id: &str,
    node_id: &str,
) -> Result<(), String> {
    db.execute(
        "UPDATE source_items
         SET metadata=json_set(COALESCE(metadata,'{}'),'$.ontology_node',?3)
         WHERE source_id=?1 AND remote_id=?2",
        rusqlite::params![channel_id, remote_id, node_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 待裁决冲突清单：通道事实与本体既有不同来源同名事实的撞名记录（open 态）。
pub fn list_channel_conflicts(
    db: &Connection,
    space: &str,
) -> Result<Vec<serde_json::Value>, String> {
    let mut stmt = db
        .prepare(
            "SELECT c.id,c.fact_label,c.existing_node_id,c.existing_source,c.channel_id,c.provider,c.created_at,
                    json_extract(n.props,'$.review_status'),n.ts
             FROM channel_fact_conflicts c
             LEFT JOIN ontology_nodes n ON n.id=c.existing_node_id
             WHERE c.space=?1 AND c.status='open'
             ORDER BY c.created_at DESC LIMIT 100",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([space], |r| {
            Ok(serde_json::json!({
                "conflict_id": r.get::<_, String>(0)?,
                "fact": r.get::<_, String>(1)?,
                "existing_node_id": r.get::<_, String>(2)?,
                "existing_source": r.get::<_, String>(3)?,
                "channel_id": r.get::<_, String>(4)?,
                "provider": r.get::<_, String>(5)?,
                "created_at": r.get::<_, String>(6)?,
                "existing_review_status": r.get::<_, Option<String>>(7)?,
                "existing_ts": r.get::<_, Option<String>>(8)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 冲突裁决（二选一，不删任何证据）：
/// keep_existing=true → 本体保留既有版本，通道事实不入本体，冲突闭环；
/// keep_existing=false → 用户认可通道版本：节点 props 覆盖为通道来源
/// （人工确认态），原来源留痕 previous_source，双方都写审计。
pub fn resolve_channel_conflict(
    db: &Connection,
    conflict_id: &str,
    keep_existing: bool,
) -> Result<serde_json::Value, String> {
    let row: (String, String, String, String, String) = db
        .query_row(
            "SELECT fact_label,space,existing_node_id,existing_source,channel_id
             FROM channel_fact_conflicts WHERE id=?1 AND status='open'",
            [conflict_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| "冲突不存在或已裁决".to_string())?;
    let (label, space, node_id, existing_source, channel_id) = row;
    let now = chrono::Utc::now().to_rfc3339();
    let resolution = if keep_existing {
        "kept_existing"
    } else {
        "kept_channel"
    };
    if !keep_existing {
        let n = db
            .execute(
                "UPDATE ontology_nodes
                 SET props=json_set(props,
                     '$.source',?2,
                     '$.channel_id',?3,
                     '$.review_status','confirmed',
                     '$.confidence',1.0,
                     '$.previous_source',json_extract(props,'$.source'))
                 WHERE id=?1 AND kind='fact'",
                rusqlite::params![node_id, fact_source(&channel_id), channel_id],
            )
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("本体节点不存在".into());
        }
    }
    db.execute(
        "UPDATE channel_fact_conflicts SET status='resolved',resolved_at=?2,resolution=?3 WHERE id=?1",
        rusqlite::params![conflict_id, now, resolution],
    )
    .map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'channel_conflict_resolved',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("conflict={conflict_id}; label={label}; space={space}; node={node_id}; existing={existing_source}; resolution={resolution}"),
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "resolved": 1, "resolution": resolution, "node_id": node_id }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn setup() -> std::sync::Mutex<Connection> {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE channel_configs (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
                account_id TEXT NOT NULL, credential_ref TEXT NOT NULL,
                space TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'not_tested', last_tested_at TEXT,
                last_error TEXT, created_at TEXT NOT NULL);
             CREATE TABLE source_items (
                id TEXT PRIMARY KEY, source_id TEXT NOT NULL, provider TEXT NOT NULL,
                remote_id TEXT NOT NULL, item_type TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
                source_uri TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '',
                deleted INTEGER NOT NULL DEFAULT 0, space TEXT NOT NULL,
                metadata TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT '',
                synced_at TEXT NOT NULL, UNIQUE(source_id,remote_id));
             CREATE TABLE ontology_nodes (
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL,
                props TEXT NOT NULL, space TEXT NOT NULL, ts TEXT NOT NULL);
             CREATE TABLE ontology_rejections (
                kind TEXT, label TEXT, space TEXT);
             CREATE TABLE ontology_space_grants (node_id TEXT, to_space TEXT);
             CREATE TABLE audit_logs (
                id TEXT PRIMARY KEY, event TEXT NOT NULL, detail TEXT NOT NULL,
                risk TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE channel_fact_conflicts (
                id TEXT PRIMARY KEY, fact_label TEXT NOT NULL, space TEXT NOT NULL,
                existing_node_id TEXT NOT NULL, existing_source TEXT NOT NULL,
                channel_id TEXT NOT NULL, provider TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL,
                resolved_at TEXT, resolution TEXT,
                UNIQUE(fact_label,space,channel_id));",
        )
        .unwrap();
        db.execute(
            "INSERT INTO channel_configs VALUES('ch1','测试通道','feishu','acc','ref','work',1,'ready',NULL,NULL,'t')",
            [],
        )
        .unwrap();
        for (i, title) in [
            "周报同步完成",
            "客户A要求下周一交付",
            "项目K kickoff 会议记录",
        ]
        .into_iter()
        .enumerate()
        {
            db.execute(
                "INSERT INTO source_items(id,source_id,provider,remote_id,item_type,title,content,source_uri,space,updated_at,synced_at)
                 VALUES(?1,'ch1','feishu',?2,'message',?3,'','uri://x','work',?4,'t')",
                rusqlite::params![format!("si{i}"), format!("r{i}"), title, format!("2026-12-18T0{i}:00:00Z")],
            )
            .unwrap();
        }
        std::sync::Mutex::new(db)
    }

    #[test]
    fn pending_lists_real_items_with_confirmed_flag() {
        let db = setup();
        let items = list_channel_pending_items(&*db.lock().unwrap(), "ch1", 50).unwrap();
        assert_eq!(items.len(), 3);
        assert!(items.iter().all(|i| i["confirmed"] == false));
        // 未知通道如实报错
        assert!(list_channel_pending_items(&*db.lock().unwrap(), "nope", 50).is_err());
        // limit 收口
        assert_eq!(
            list_channel_pending_items(&*db.lock().unwrap(), "ch1", 0)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn confirm_writes_ontology_with_manual_review_and_backfills() {
        let db = setup();
        let out = confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[("r0".into(), "周报每周五同步完成".into())],
        )
        .unwrap();
        assert_eq!(out["confirmed"], 1);
        assert_eq!(out["skipped"], 0);
        assert_eq!(out["conflicts"].as_array().unwrap().len(), 0);
        let db = db.lock().unwrap();
        let props: String = db
            .query_row(
                "SELECT props FROM ontology_nodes WHERE kind='fact' AND label='周报每周五同步完成'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let p: serde_json::Value = serde_json::from_str(&props).unwrap();
        assert_eq!(p["review_status"], "confirmed");
        assert_eq!(p["source"], "channel:ch1");
        assert_eq!(p["confidence"], 1.0);
        let flagged: i64 = db
            .query_row(
                "SELECT json_extract(metadata,'$.ontology_node') IS NOT NULL FROM source_items WHERE source_id='ch1' AND remote_id='r0'",
                [], |r| r.get(0)).unwrap();
        assert_eq!(flagged, 1);
        let audits: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event='channel_fact_confirmed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(audits, 1);
    }

    #[test]
    fn confirm_rejects_foreign_or_missing_items_and_bad_facts() {
        let db = setup();
        let out = confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[
                ("ghost".into(), "不存在的条目".into()), // 跳过
                ("".into(), "空 remote_id".into()),      // 跳过
                ("r1".into(), "   ".into()),             // 空 fact 跳过
                ("r2".into(), "x".repeat(200).into()),   // 超长跳过
            ],
        )
        .unwrap();
        assert_eq!(out["confirmed"], 0);
        assert_eq!(out["skipped"], 4);
    }

    #[test]
    fn cross_source_same_label_is_conflict_not_overwrite() {
        let db = setup();
        {
            let g = db.lock().unwrap();
            crate::brain::Brain::upsert_node(
                &g,
                "fact",
                "客户A要求下周一交付",
                serde_json::json!({"source": "file_index", "space": "work"}),
            )
            .unwrap();
        }
        let out = confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[("r1".into(), "客户A要求下周一交付".into())],
        )
        .unwrap();
        assert_eq!(out["confirmed"], 0);
        let conflicts = out["conflicts"].as_array().unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0]["existing_source"], "file_index");
        assert_eq!(conflicts[0]["incoming_source"], "channel:ch1");
        // 冲突落库 open 态 + 审计
        {
            let g = db.lock().unwrap();
            let open: i64 = g.query_row(
                "SELECT COUNT(*) FROM channel_fact_conflicts WHERE status='open' AND fact_label='客户A要求下周一交付'",
                [], |r| r.get(0)).unwrap();
            assert_eq!(open, 1);
            let audits: i64 = g
                .query_row(
                    "SELECT COUNT(*) FROM audit_logs WHERE event='channel_fact_conflict'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(audits, 1);
        }
        // 本体既有节点未被覆盖（来源仍是 file_index）
        {
            let g = db.lock().unwrap();
            let src: String = g.query_row(
                "SELECT json_extract(props,'$.source') FROM ontology_nodes WHERE label='客户A要求下周一交付'",
                [], |r| r.get(0)).unwrap();
            assert_eq!(src, "file_index");
        }
        // 同来源重复确认 → 幂等
        {
            let g = db.lock().unwrap();
            g.execute("INSERT INTO source_items(id,source_id,provider,remote_id,item_type,title,content,source_uri,space,updated_at,synced_at) VALUES('si9','ch1','feishu','r9','message','同来源事实','','uri','work','t','t')", []).unwrap();
            crate::brain::Brain::upsert_node(
                &g, "fact", "同来源事实",
                serde_json::json!({"source": "channel:ch1", "channel_id": "ch1", "space": "work", "review_status": "confirmed", "confidence": 1.0}),
            ).unwrap();
        }
        let out = confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[("r9".into(), "同来源事实".into())],
        )
        .unwrap();
        assert_eq!(out["confirmed"], 1);
    }

    #[test]
    fn conflicts_listed_and_resolved_both_ways_with_audit() {
        let db = setup();
        {
            let g = db.lock().unwrap();
            crate::brain::Brain::upsert_node(
                &g,
                "fact",
                "上线日期定了",
                serde_json::json!({"source": "file_index", "space": "work"}),
            )
            .unwrap();
        }
        confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[("r2".into(), "上线日期定了".into())],
        )
        .unwrap();
        let conflicts = list_channel_conflicts(&*db.lock().unwrap(), "work").unwrap();
        assert_eq!(conflicts.len(), 1);
        let c = &conflicts[0];
        assert_eq!(c["fact"], "上线日期定了");
        assert_eq!(c["existing_source"], "file_index");
        let conflict_id = c["conflict_id"].as_str().unwrap().to_string();
        let node_id = c["existing_node_id"].as_str().unwrap().to_string();

        // 裁决 A：保留本体既有版本
        let out = resolve_channel_conflict(&*db.lock().unwrap(), &conflict_id, true).unwrap();
        assert_eq!(out["resolution"], "kept_existing");
        {
            let g = db.lock().unwrap();
            let src: String = g
                .query_row(
                    "SELECT json_extract(props,'$.source') FROM ontology_nodes WHERE id=?1",
                    [&node_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(src, "file_index");
            let open: i64 = g
                .query_row(
                    "SELECT COUNT(*) FROM channel_fact_conflicts WHERE status='open'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(open, 0);
        }
        // 裁决后的冲突不能再裁决（如实报错）
        assert!(resolve_channel_conflict(&*db.lock().unwrap(), &conflict_id, false).is_err());

        // 场景 B：再撞一次，这次采用通道版本
        confirm_channel_facts(
            &mut *db.lock().unwrap(),
            "ch1",
            &[("r2".into(), "上线日期定了".into())],
        )
        .unwrap();
        let c2 = &list_channel_conflicts(&*db.lock().unwrap(), "work").unwrap()[0];
        let cid2 = c2["conflict_id"].as_str().unwrap().to_string();
        let out = resolve_channel_conflict(&*db.lock().unwrap(), &cid2, false).unwrap();
        assert_eq!(out["resolution"], "kept_channel");
        {
            let g = db.lock().unwrap();
            let (src, status, prev): (String, String, String) = g.query_row(
                "SELECT json_extract(props,'$.source'),json_extract(props,'$.review_status'),json_extract(props,'$.previous_source') FROM ontology_nodes WHERE id=?1",
                [&node_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
            assert_eq!(src, "channel:ch1");
            assert_eq!(status, "confirmed");
            assert_eq!(prev, "file_index"); // 原来源留痕
        }
        // 不存在的冲突如实报错
        assert!(resolve_channel_conflict(&*db.lock().unwrap(), "ghost", true).is_err());
        // 全程审计
        {
            let g = db.lock().unwrap();
            let audits: i64 = g
                .query_row(
                    "SELECT COUNT(*) FROM audit_logs WHERE event='channel_conflict_resolved'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(audits, 2);
        }
    }
}

// ── Tauri 命令 ───────────────────────────────────────────────────────────────

use tauri::{AppHandle, Manager};

/// 通道待确认条目（最近未删除的 source_items + 是否已确认进本体）。
#[tauri::command]
pub async fn cmd_list_channel_pending_items(
    app: AppHandle,
    channel_id: String,
    limit: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    list_channel_pending_items(&db, &channel_id, limit)
}

/// 用户勾选确认进本体；同名多来源事实如实返回冲突，不自动合并。
#[tauri::command]
pub async fn cmd_confirm_channel_facts(
    app: AppHandle,
    channel_id: String,
    items: Vec<crate::daemon::ChannelFactInput>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let pairs: Vec<(String, String)> = items.into_iter().map(|i| (i.remote_id, i.fact)).collect();
    let mut db = daemon.db.lock().unwrap();
    confirm_channel_facts(&mut db, &channel_id, &pairs)
}

/// 待裁决冲突清单（open 态）。
#[tauri::command]
pub async fn cmd_list_channel_conflicts(
    app: AppHandle,
    space: String,
) -> Result<Vec<serde_json::Value>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    list_channel_conflicts(&db, &space)
}

/// 冲突裁决：keep_existing=true 保留本体既有版本；false 采用通道版本。
#[tauri::command]
pub async fn cmd_resolve_channel_conflict(
    app: AppHandle,
    conflict_id: String,
    keep_existing: bool,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    resolve_channel_conflict(&db, &conflict_id, keep_existing)
}
