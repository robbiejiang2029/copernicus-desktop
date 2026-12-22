use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// The Brain: user's personal ontology. Objects, relations, promises.
/// Auto-grows from conversations and file reads — user never fills forms.
#[derive(Default)]
pub struct Brain;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OntologyNode {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub props: serde_json::Value,
    pub space: String,
}

const REVIEW_STATUSES: [&str; 3] = ["unreviewed", "confirmed", "corrected"];

fn review_defaults(props: &mut serde_json::Value) {
    let Some(object) = props.as_object_mut() else {
        return;
    };
    if !object.contains_key("confidence") {
        let source = object.get("source").and_then(|v| v.as_str()).unwrap_or("");
        let confidence = match source {
            "manual" => 1.0,
            "file_index" => 0.75,
            "conversation" => 0.65,
            _ => 0.5,
        };
        object.insert("confidence".into(), serde_json::json!(confidence));
    }
    object
        .entry("review_status")
        .or_insert_with(|| serde_json::json!("unreviewed"));
}

fn review_metadata(props: &serde_json::Value) -> (f64, String) {
    let confidence = props
        .get("confidence")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.5)
        .clamp(0.0, 1.0);
    let status = props
        .get("review_status")
        .and_then(|v| v.as_str())
        .unwrap_or("unreviewed")
        .to_string();
    (confidence, status)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OntologyEdge {
    pub id: String,
    pub source: String,
    pub relation: String,
    pub target: String,
}

#[derive(Debug, Serialize)]
pub struct OntologyEdgeView {
    pub id: String,
    pub source: String,
    pub source_label: String,
    pub relation: String,
    pub target: String,
    pub target_label: String,
    pub confirmed: bool,
}

#[derive(Debug, Serialize)]
pub struct OntologyEvidence {
    pub source_type: String,
    pub path: String,
    pub excerpt: String,
    pub indexed_at: String,
}

#[derive(Serialize)]
pub struct OntologySpaceGrant {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub from_space: String,
    pub to_space: String,
    pub created_at: String,
}

pub(crate) fn selected_ontology_space(db: &Connection) -> String {
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    if mode == "life" {
        "life".into()
    } else {
        "work".into()
    }
}

fn list_ontology_space_grants_in_space(
    db: &Connection,
    space: &str,
) -> Result<Vec<OntologySpaceGrant>, String> {
    let mut stmt = db
        .prepare(
            "SELECT n.id,n.label,n.kind,n.space,g.to_space,g.created_at
             FROM ontology_space_grants g
             JOIN ontology_nodes n ON n.id=g.node_id
             WHERE n.space=?1 OR g.to_space=?1
             ORDER BY g.created_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([space], |r| {
            Ok(OntologySpaceGrant {
                id: r.get(0)?,
                label: r.get(1)?,
                kind: r.get(2)?,
                from_space: r.get(3)?,
                to_space: r.get(4)?,
                created_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_share_ontology_node(
    app: AppHandle,
    node_id: String,
    to_space: String,
) -> Result<(), String> {
    if !matches!(to_space.as_str(), "work" | "life") {
        return Err("目标空间无效".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let (kind, label, from): (String, String, String) = db
        .query_row(
            "SELECT kind,label,space FROM ontology_nodes WHERE id=?1",
            [&node_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| e.to_string())?;
    if from != selected_ontology_space(&db) {
        return Err("只能从当前本体空间发起共享".into());
    }
    if kind == "document" || kind == "directory" {
        return Err("目录和原始文件不能跨空间共享；请在目标空间单独授权来源".into());
    }
    if from == to_space {
        return Err("对象已属于目标空间".into());
    }
    let now = chrono::Utc::now().to_rfc3339();
    if let Some(existing) = db
        .query_row(
            "SELECT id FROM ontology_nodes WHERE kind=?1 AND label=?2 AND space=?3",
            rusqlite::params![kind, label, to_space],
            |r| r.get::<_, String>(0),
        )
        .ok()
    {
        return Err(format!(
            "目标空间已有同名对象（{existing}）；请先手动合并，未创建共享授权"
        ));
    }
    db.execute("INSERT INTO ontology_space_grants(node_id,to_space,created_at) VALUES(?1,?2,?3) ON CONFLICT(node_id,to_space) DO UPDATE SET created_at=excluded.created_at",rusqlite::params![node_id,to_space,now]).map_err(|e|e.to_string())?;
    db.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_space_shared',?2,'L1',?3)",rusqlite::params![uuid::Uuid::new_v4().to_string(),format!("{kind}: {label}; {from}->{to_space}"),now]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn cmd_list_ontology_space_grants(
    app: AppHandle,
) -> Result<Vec<OntologySpaceGrant>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    list_ontology_space_grants_in_space(&db, &space)
}

#[tauri::command]
pub async fn cmd_revoke_ontology_space_grant(
    app: AppHandle,
    node_id: String,
    to_space: String,
) -> Result<(), String> {
    if !matches!(to_space.as_str(), "work" | "life") {
        return Err("目标空间无效".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let current_space = selected_ontology_space(&db);
    revoke_ontology_space_grant(&mut db, &node_id, &to_space, &current_space)
}

fn revoke_ontology_space_grant(
    db: &mut rusqlite::Connection,
    node_id: &str,
    to_space: &str,
    current_space: &str,
) -> Result<(), String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (kind, label, from_space): (String, String, String) = tx
        .query_row(
            "SELECT n.kind,n.label,n.space FROM ontology_nodes n JOIN ontology_space_grants g ON g.node_id=n.id WHERE n.id=?1 AND g.to_space=?2",
            rusqlite::params![node_id, to_space],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "共享授权不存在".to_string())?;
    if from_space != current_space && to_space != current_space {
        return Err("当前空间无权管理此共享授权".into());
    }
    let changed = tx
        .execute(
            "DELETE FROM ontology_space_grants WHERE node_id=?1 AND to_space=?2",
            rusqlite::params![node_id, to_space],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("共享授权不存在".into());
    }
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_space_revoked',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("{kind}: {label}; {from_space}->{to_space}"),
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

fn ontology_file_evidence(
    db: &Connection,
    node_id: &str,
    edge_id: Option<&str>,
    space: Option<&str>,
) -> Result<Vec<OntologyEvidence>, String> {
    let mut stmt = db
        .prepare(
            "SELECT json_extract(source.props,'$.path'), documents.content, documents.indexed_at,
                target.label, json_extract(target.props,'$.original_label')
         FROM ontology_edges edge
         JOIN ontology_nodes source ON source.id=edge.source AND source.kind IN ('document','spreadsheet')
         JOIN ontology_nodes target ON target.id=edge.target
         JOIN indexed_documents documents ON documents.path=json_extract(source.props,'$.path')
         WHERE edge.target=?1 AND edge.relation='mentions'
           AND (?2 IS NULL OR edge.id=?2)
           AND (?3 IS NULL OR (source.space=?3 AND target.space=?3))
         ORDER BY documents.indexed_at DESC LIMIT 20",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![node_id, edge_id, space], |row| {
            let path: String = row.get(0)?;
            let content: String = row.get(1)?;
            let indexed_at: String = row.get(2)?;
            let label: String = row.get(3)?;
            let original_label: Option<String> = row.get(4)?;
            let offset = content
                .find(&label)
                .or_else(|| original_label.as_deref().and_then(|old| content.find(old)))
                .unwrap_or(0);
            let start = content[..offset].chars().count().saturating_sub(60);
            let end = (start + 200).min(content.chars().count());
            let excerpt = content.chars().skip(start).take(end - start).collect();
            Ok(OntologyEvidence {
                source_type: "file".into(),
                path,
                excerpt,
                indexed_at,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn ontology_evidence(db: &Connection, node_id: &str) -> Result<Vec<OntologyEvidence>, String> {
    let mut evidence = ontology_file_evidence(db, node_id, None, None)?;
    let mut messages = db
        .prepare(
            "SELECT messages.id, messages.content, messages.ts FROM ontology_edges edge
         JOIN messages ON messages.id=edge.source AND messages.role='user'
         WHERE edge.target=?1 AND edge.relation='mentioned_in_chat'
         ORDER BY messages.ts DESC LIMIT 20",
        )
        .map_err(|e| e.to_string())?;
    let chat = messages
        .query_map([node_id], |row| {
            let id: String = row.get(0)?;
            let content: String = row.get(1)?;
            Ok(OntologyEvidence {
                source_type: "chat".into(),
                path: id,
                excerpt: content.chars().take(200).collect(),
                indexed_at: row.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    evidence.extend(
        chat.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?,
    );
    Ok(evidence)
}

fn relation_evidence_in_space(
    db: &Connection,
    edge_id: &str,
    space: &str,
) -> Result<Option<OntologyEvidence>, String> {
    use rusqlite::OptionalExtension;
    let target = db
        .query_row(
            "SELECT target FROM ontology_edges WHERE id=?1 AND relation='mentions'",
            [edge_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match target {
        Some(target) => Ok(
            ontology_file_evidence(db, &target, Some(edge_id), Some(space))?
                .into_iter()
                .next(),
        ),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn cmd_get_ontology_relation_evidence(
    app: AppHandle,
    edge_id: String,
) -> Result<Option<OntologyEvidence>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    relation_evidence_in_space(&db, &edge_id, &selected_ontology_space(&db))
}

fn confirm_ontology_relation(
    db: &mut Connection,
    edge_id: &str,
    space: &str,
    confirmed: bool,
) -> Result<(), String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    if relation_evidence_in_space(&tx, edge_id, space)?.is_none() {
        return Err("关系已变更、无原文或不属于当前空间，请刷新后重试。".into());
    }
    let changed = tx
        .execute(
            "UPDATE ontology_edges SET confirmed=?2 WHERE id=?1 AND confirmed<>?2",
            rusqlite::params![edge_id, confirmed],
        )
        .map_err(|e| e.to_string())?;
    if changed > 0 {
        tx.execute(
            "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_relation_reviewed',?2,'L1',?3)",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("edge={edge_id}; confirmed={confirmed}"), chrono::Utc::now().to_rfc3339()],
        ).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_confirm_ontology_relation(
    app: AppHandle,
    edge_id: String,
    confirmed: bool,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    confirm_ontology_relation(&mut db, &edge_id, &space, confirmed)
}

#[tauri::command]
pub async fn cmd_get_ontology_evidence(
    app: AppHandle,
    node_id: String,
) -> Result<Vec<OntologyEvidence>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode: String = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get(0)
        })
        .unwrap_or_else(|_| "work".into());
    let space = if mode == "life" { "life" } else { "work" };
    ontology_evidence_in_space(&db, &node_id, space)
}

fn ontology_evidence_in_space(
    db: &Connection,
    node_id: &str,
    space: &str,
) -> Result<Vec<OntologyEvidence>, String> {
    let owner: Option<String> = db
        .query_row(
            "SELECT space FROM ontology_nodes WHERE id=?1",
            [node_id],
            |r| r.get(0),
        )
        .ok();
    let Some(owner) = owner else {
        return Ok(Vec::new());
    };
    if owner != space {
        return Ok(Vec::new());
    }
    ontology_evidence(db, node_id)
}

// ── Entity extraction patterns (zh + en) ────────────────────────────────────
// Extracts: person (张总/李老师/王经理), org (X公司/X集团), project (X项目),
// dated events, money (¥X/€X), promise (我会在/记得/帮您)

const PERSON_SUFFIXES: [&str; 14] = [
    "总", "老师", "经理", "主任", "博士", "教授", "先生", "女士", "老板", "总监", "工", "师傅",
    "教授", "总",
];
const ORG_SUFFIXES: [&str; 8] = [
    "公司",
    "集团",
    "银行",
    "学院",
    "大学",
    "研究所",
    "事务所",
    "部门",
];
const PROMISE_MARKERS: [&str; 10] = [
    "我会在",
    "我会",
    "记得",
    "帮您",
    "帮你",
    "承诺",
    "约定",
    "下周",
    "明天",
    "届时",
];

impl Brain {
    pub fn link_chat_mentions(
        conn: &Connection,
        message_id: &str,
        text: &str,
    ) -> Result<usize, rusqlite::Error> {
        Self::link_chat_mentions_in_space(conn, message_id, text, "work")
    }
    pub fn link_chat_mentions_in_space(
        conn: &Connection,
        message_id: &str,
        text: &str,
        space: &str,
    ) -> Result<usize, rusqlite::Error> {
        let mut stmt = conn.prepare(
            "SELECT id,label,json_extract(props,'$.original_label') FROM ontology_nodes WHERE kind NOT IN ('document','directory') AND space=?1",
        )?;
        let nodes = stmt.query_map([space], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?;
        let mut linked = 0;
        for node in nodes {
            let (id, label, original_label) = node?;
            if (label.chars().count() >= 2 && text.contains(&label))
                || original_label
                    .as_deref()
                    .is_some_and(|old| old.chars().count() >= 2 && text.contains(old))
            {
                Brain::add_edge(conn, message_id, "mentioned_in_chat", &id)?;
                linked += 1;
            }
        }
        Ok(linked)
    }
    pub fn upsert_node(
        conn: &Connection,
        kind: &str,
        label: &str,
        mut props: serde_json::Value,
    ) -> Result<String, rusqlite::Error> {
        review_defaults(&mut props);
        let space = props
            .get("space")
            .and_then(|v| v.as_str())
            .unwrap_or("work")
            .to_string();
        if props.get("source").and_then(|v| v.as_str()) == Some("conversation") {
            let rejected: i64 = conn
                .query_row(
                "SELECT EXISTS(SELECT 1 FROM ontology_rejections WHERE kind=?1 AND label=?2 AND space=?3)",
                    rusqlite::params![kind, label, space],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if rejected != 0 {
                return Err(rusqlite::Error::InvalidQuery);
            }
        }
        let now = chrono::Utc::now().to_rfc3339();
        let existing: Option<String> = if let Some(path) =
            props.get("path").and_then(|v| v.as_str())
        {
            conn.query_row(
                "SELECT id FROM ontology_nodes WHERE kind=?1 AND json_extract(props,'$.path')=?2 AND space=?3",
                rusqlite::params![kind, path, space],
                |r| r.get(0),
            )
            .ok()
        } else {
            conn.query_row(
                    "SELECT id FROM ontology_nodes WHERE kind=?1 AND label=?2 AND space=?3 AND json_extract(props,'$.path') IS NULL",
                rusqlite::params![kind, label, space], |r| r.get(0),
            ).ok()
        };
        if props.get("source").and_then(|v| v.as_str()) == Some("conversation")
            && existing.is_none()
        {
            let shared:i64=conn.query_row("SELECT EXISTS(SELECT 1 FROM ontology_space_grants g JOIN ontology_nodes n ON n.id=g.node_id WHERE n.kind=?1 AND n.label=?2 AND g.to_space=?3)",rusqlite::params![kind,label,space],|r|r.get(0)).unwrap_or(0);
            if shared != 0 {
                return Err(rusqlite::Error::InvalidQuery);
            }
        }
        if let Some(id) = existing {
            // Automatic rescans may refresh source fields, but must never erase a user's review.
            if let Ok(old_props_text) =
                conn.query_row("SELECT props FROM ontology_nodes WHERE id=?1", [&id], |r| {
                    r.get::<_, String>(0)
                })
            {
                if let Ok(old_props) = serde_json::from_str::<serde_json::Value>(&old_props_text) {
                    if let Some(object) = props.as_object_mut() {
                        for key in ["confidence", "review_status", "reviewed_at"] {
                            if let Some(value) = old_props.get(key) {
                                object.insert(key.to_string(), value.clone());
                            }
                        }
                    }
                }
            }
            conn.execute(
                "UPDATE ontology_nodes SET props=?1,space=?2,ts=?3 WHERE id=?4",
                rusqlite::params![props.to_string(), space, now, id],
            )?;
            Ok(id)
        } else {
            if props.get("source").and_then(|v| v.as_str()) == Some("conversation") {
                let corrected: i64 = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM ontology_nodes WHERE kind=?1 AND space=?2 AND json_extract(props,'$.original_label')=?3)",
                    rusqlite::params![kind, space, label], |r| r.get(0),
                ).unwrap_or(0);
                if corrected != 0 {
                    return Err(rusqlite::Error::InvalidQuery);
                }
            }
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO ontology_nodes (id,kind,label,props,space,ts) VALUES (?1,?2,?3,?4,?5,?6)",
                rusqlite::params![id, kind, label, props.to_string(), space, now],
            )?;
            Ok(id)
        }
    }

    pub fn add_edge(
        conn: &Connection,
        source: &str,
        relation: &str,
        target: &str,
    ) -> Result<(), rusqlite::Error> {
        let now = chrono::Utc::now().to_rfc3339();
        let existing: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ontology_edges WHERE source=?1 AND relation=?2 AND target=?3",
                rusqlite::params![source, relation, target],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if existing == 0 {
            conn.execute(
                "INSERT INTO ontology_edges (id,source,relation,target,ts) VALUES (?1,?2,?3,?4,?5)",
                rusqlite::params![
                    uuid::Uuid::new_v4().to_string(),
                    source,
                    relation,
                    target,
                    now
                ],
            )?;
        }
        Ok(())
    }

    /// Extract entities from a piece of text and grow the ontology.
    /// Returns the number of new nodes created.
    pub fn extract_from_text(conn: &Connection, text: &str) -> usize {
        Self::extract_from_text_in_space(conn, text, "work")
    }

    pub fn extract_from_text_in_space(conn: &Connection, text: &str, space: &str) -> usize {
        let mut created = 0;
        let chars: Vec<char> = text.chars().collect();

        // Persons: 2-3 char names ending with title suffix
        for i in 0..chars.len() {
            for suffix in &PERSON_SUFFIXES {
                let s: String = suffix.chars().collect();
                let sl = s.chars().count();
                if i >= 2 && i + sl <= chars.len() {
                    let end: String = chars[i..i + sl].iter().collect();
                    if end == *suffix && chars[i - 1] != ' ' {
                        // take 2-3 chars before as the surname+given
                        for name_len in [2usize, 3] {
                            if i >= name_len {
                                let name: String = chars[i - name_len..i + sl - 1].iter().collect();
                                if !name.is_empty()
                                    && name.chars().all(|c| !c.is_whitespace())
                                    && name.chars().count() >= 2
                                {
                                    if Brain::upsert_node(
                                        conn,
                                        "person",
                                        &name,
                                        serde_json::json!({"source": "conversation", "space":space}),
                                    )
                                    .is_ok()
                                    {
                                        created += 1;
                                    }
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }

        // Orgs: substring before org suffix
        for suffix in &ORG_SUFFIXES {
            let mut from = 0;
            while let Some(pos) = text[from..].find(suffix) {
                let abs = from + pos;
                let start = text[..abs]
                    .char_indices()
                    .rev()
                    .take(6)
                    .last()
                    .map(|(i, _)| i)
                    .unwrap_or(0);
                let label = &text[start..abs + suffix.len()];
                if label.chars().count() >= 3 {
                    if Brain::upsert_node(
                        conn,
                        "org",
                        label,
                        serde_json::json!({"source": "conversation", "space":space}),
                    )
                    .is_ok()
                    {
                        created += 1;
                    }
                }
                from = abs + suffix.len();
            }
        }

        // Projects: "X项目"
        let mut from = 0;
        while let Some(pos) = text[from..].find("项目") {
            let abs = from + pos;
            let start = text[..abs]
                .char_indices()
                .rev()
                .take(8)
                .last()
                .map(|(i, _)| i)
                .unwrap_or(0);
            let project_end = abs + "项目".len();
            let label = &text[start..project_end];
            if label.chars().count() >= 4 {
                if Brain::upsert_node(
                    conn,
                    "project",
                    label,
                    serde_json::json!({"source": "conversation", "space":space}),
                )
                .is_ok()
                {
                    created += 1;
                }
            }
            from = project_end;
        }

        // Promises: sentences containing commitment markers
        for marker in &PROMISE_MARKERS {
            let mut from = 0;
            while let Some(pos) = text[from..].find(marker) {
                let abs = from + pos;
                // take up to 30 chars after marker as the promise content
                let end = text[abs..]
                    .char_indices()
                    .take(40)
                    .last()
                    .map(|(i, _)| abs + i)
                    .unwrap_or(text.len());
                let content = &text[abs..end.min(text.len())];
                if content.chars().count() >= 6 {
                    if Brain::upsert_node(
                        conn,
                        "promise",
                        content,
                        serde_json::json!({"status": "open", "source": "conversation", "space":space}),
                    )
                    .is_ok()
                    {
                        created += 1;
                    }
                }
                from = abs + marker.len();
            }
        }

        // Money amounts
        for unit in ["¥", "￥", "元", "美元"] {
            let mut from = 0;
            while let Some(pos) = text[from..].find(unit) {
                let abs = from + pos;
                let num: String = text[abs + unit.len()..]
                    .chars()
                    .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
                    .collect();
                if !num.is_empty() {
                    let label = format!("{}{}", unit, num);
                    if Brain::upsert_node(
                        conn,
                        "money",
                        &label,
                        serde_json::json!({"source": "conversation", "space":space}),
                    )
                    .is_ok()
                    {
                        created += 1;
                    }
                }
                from = abs + unit.len();
            }
        }

        // Only record events with an explicit date and an event noun nearby.
        // A bare date is not enough evidence for an event.
        let dated_event = regex::Regex::new(r"(?:\d{1,2}月\d{1,2}日|\d{4}-\d{1,2}-\d{1,2})[^。；\n]{0,24}(?:会议|开会|面试|活动|发布会|截止|交付)").unwrap();
        for item in dated_event.find_iter(text) {
            let label = item.as_str().trim();
            if Brain::upsert_node(
                conn,
                "event",
                label,
                serde_json::json!({"source":"conversation","extraction":"dated_event","space":space}),
            )
            .is_ok()
            {
                created += 1;
            }
        }

        created
    }

    pub fn link_mentions(
        conn: &Connection,
        source_id: &str,
        text: &str,
    ) -> Result<usize, rusqlite::Error> {
        let candidates: Vec<(String, String, Option<String>)> = {
            let mut stmt = conn.prepare(
                "SELECT id,label,json_extract(props,'$.original_label') FROM ontology_nodes WHERE id<>?1 AND kind IN ('person','org','project','promise','money','event') AND space=(SELECT space FROM ontology_nodes WHERE id=?1)",
            )?;
            let rows = stmt.query_map(rusqlite::params![source_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get::<_, Option<String>>(2)?))
            })?;
            rows.filter_map(|row| row.ok()).collect()
        };
        let mut linked = 0;
        for (target_id, label, original_label) in candidates {
            if (!label.is_empty() && text.contains(&label))
                || original_label
                    .as_deref()
                    .is_some_and(|old| !old.is_empty() && text.contains(old))
            {
                Brain::add_edge(conn, source_id, "mentions", &target_id)?;
                linked += 1;
            }
        }
        Ok(linked)
    }
}

#[derive(serde::Deserialize)]
pub struct ProjectUpdate {
    id: Option<String>,
    label: String,
    result: String,
    next_step: String,
    space: String,
}

fn save_progress(db: &mut Connection, update: ProjectUpdate) -> Result<(), String> {
    use rusqlite::OptionalExtension;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let space = selected_ontology_space(&tx);
    let label = update.label.trim();
    let next = update.next_step.trim();
    if update.space != space {
        return Err("空间已切换，请重新选择项目".into());
    }
    if label.is_empty()
        || label.chars().count() > 120
        || next.is_empty()
        || next.chars().count() > 500
        || update.result.chars().count() > 500
    {
        return Err("请填写项目名和下一步，进度与下一步各限 500 字".into());
    }
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM ontology_nodes WHERE kind='project' AND space=?1 AND label=?2",
            rusqlite::params![space, label],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let id = match (update.id, existing) {
        (Some(id), Some(found)) if id == found => id,
        (Some(_), _) => return Err("项目已变更，请重新打开".into()),
        (None, Some(_)) => return Err("已有同名项目，请从项目列表选择".into()),
        (None, None) => Brain::upsert_node(
            &tx,
            "project",
            label,
            serde_json::json!({"space":space,"source":"manual"}),
        )
        .map_err(|e| e.to_string())?,
    };
    tx.execute(
        "INSERT INTO project_progress(node_id,space,result,next_step,saved_at) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(node_id) DO UPDATE SET result=excluded.result,next_step=excluded.next_step,saved_at=excluded.saved_at",
        rusqlite::params![id,space,update.result.trim(),next,chrono::Utc::now().to_rfc3339()]
    ).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_save_project_progress(
    app: AppHandle,
    update: ProjectUpdate,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    save_progress(&mut db, update)
}

#[derive(Serialize)]
pub struct ProjectProgress {
    id: String,
    label: String,
    result: String,
    next_step: String,
    saved_at: String,
    updated_files: i64,
}

fn project_progress(db: &Connection, space: &str) -> rusqlite::Result<Vec<ProjectProgress>> {
    let mut stmt = db.prepare(
        "SELECT p.id,p.label,s.result,s.next_step,s.saved_at,
          (SELECT count(DISTINCT d.path) FROM ontology_edges e
           JOIN ontology_nodes f ON f.id=e.source AND f.space=p.space AND f.kind IN ('document','spreadsheet')
           JOIN indexed_documents d ON d.path=json_extract(f.props,'$.path')
           WHERE e.target=p.id AND e.relation='mentions' AND julianday(d.indexed_at)>julianday(s.saved_at))
         FROM project_progress s JOIN ontology_nodes p ON p.id=s.node_id AND p.space=s.space
         WHERE p.kind='project' AND p.space=?1 ORDER BY s.saved_at DESC")?;
    let rows = stmt.query_map([space], |r| {
        Ok(ProjectProgress {
            id: r.get(0)?,
            label: r.get(1)?,
            result: r.get(2)?,
            next_step: r.get(3)?,
            saved_at: r.get(4)?,
            updated_files: r.get(5)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn cmd_project_progress(app: AppHandle) -> Result<Vec<ProjectProgress>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    project_progress(&db, &selected_ontology_space(&db)).map_err(|e| e.to_string())
}

fn correct_ontology_node(
    db: &mut Connection,
    node_id: &str,
    label: &str,
    undo: bool,
    space: &str,
) -> Result<(), String> {
    let label = label.trim();
    if !undo && (label.is_empty() || label.chars().count() > 120) {
        return Err("名称需为 1 到 120 个字符".into());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (kind, old_label, props, node_space): (String, String, String, String) = tx
        .query_row(
            "SELECT kind,label,props,space FROM ontology_nodes WHERE id=?1",
            [node_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| e.to_string())?;
    if node_space != space || matches!(kind.as_str(), "document" | "directory") {
        return Err("只能修改当前空间的非文件对象".into());
    }
    let mut props: serde_json::Value = serde_json::from_str(&props).map_err(|e| e.to_string())?;
    let next_label = if undo {
        props
            .get("original_label")
            .and_then(|v| v.as_str())
            .ok_or("没有可撤销的更正")?
            .to_string()
    } else {
        label.to_string()
    };
    if next_label == old_label {
        return Err("名称没有变化".into());
    }
    let duplicate: i64 = tx.query_row("SELECT EXISTS(SELECT 1 FROM ontology_nodes WHERE id<>?1 AND kind=?2 AND label=?3 AND space=?4)",
        rusqlite::params![node_id,kind,next_label,space], |r| r.get(0)).map_err(|e| e.to_string())?;
    if duplicate != 0 {
        return Err("当前空间已有同类型同名对象".into());
    }
    let object = props.as_object_mut().ok_or("对象属性无效")?;
    if undo {
        object.remove("original_label");
        object.remove("reviewed_at");
        object.insert("review_status".into(), serde_json::json!("unreviewed"));
    } else {
        object
            .entry("original_label")
            .or_insert_with(|| serde_json::json!(old_label));
        object.insert("review_status".into(), serde_json::json!("corrected"));
        object.insert("confidence".into(), serde_json::json!(1.0));
        object.insert(
            "reviewed_at".into(),
            serde_json::json!(chrono::Utc::now().to_rfc3339()),
        );
    }
    tx.execute(
        "UPDATE ontology_nodes SET label=?1,props=?2,ts=?3 WHERE id=?4",
        rusqlite::params![
            next_label,
            props.to_string(),
            chrono::Utc::now().to_rfc3339(),
            node_id
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,?2,?3,'L1',?4)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            if undo {
                "ontology_correction_undone"
            } else {
                "ontology_corrected"
            },
            format!("id={node_id}; {old_label} -> {next_label}"),
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_correct_ontology_node(
    app: AppHandle,
    node_id: String,
    label: String,
    undo: bool,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let mode: String = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get(0)
        })
        .unwrap_or_else(|_| "work".into());
    correct_ontology_node(
        &mut db,
        &node_id,
        &label,
        undo,
        if mode == "life" { "life" } else { "work" },
    )
}

/// 事实级属性纠错保留键：这些键由系统治理（置信度、审核状态、更正历史等），
/// 不允许通过事实纠错通道改写——削弱来源与审计边界的修改属于治理回归。
const RESERVED_PROP_KEYS: [&str; 10] = [
    "id",
    "kind",
    "space",
    "ts",
    "source",
    "confidence",
    "review_status",
    "reviewed_at",
    "original_label",
    "original_props",
];

fn correct_ontology_prop_in_space(
    db: &mut Connection,
    node_id: &str,
    key: &str,
    value: &str,
    undo: bool,
    space: &str,
) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 80 {
        return Err("属性名需为 1 到 80 个字符".into());
    }
    if RESERVED_PROP_KEYS.contains(&key) {
        return Err("该属性由系统治理，不接受事实纠错".into());
    }
    let value = value.trim();
    if !undo && (value.is_empty() || value.chars().count() > 200) {
        return Err("属性值需为 1 到 200 个字符".into());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (kind, label, props, node_space): (String, String, String, String) = tx
        .query_row(
            "SELECT kind,label,props,space FROM ontology_nodes WHERE id=?1",
            [node_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| e.to_string())?;
    if node_space != space || matches!(kind.as_str(), "document" | "directory") {
        return Err("只能修改当前空间的非文件对象".into());
    }
    let mut props: serde_json::Value = serde_json::from_str(&props).map_err(|e| e.to_string())?;
    let object = props.as_object_mut().ok_or("对象属性无效")?;
    // 把更正历史移出成独立映射，避免与对象属性的可变借用冲突。
    let mut originals: serde_json::Map<String, serde_json::Value> = object
        .remove("original_props")
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let old_display: String;
    let next_status: &str;
    if undo {
        let original = originals.remove(key).ok_or("没有可撤销的更正")?;
        old_display = original
            .as_str()
            .map(|s| format!("{value} -> {s}"))
            .unwrap_or_else(|| format!("{value} -> (无)"));
        next_status = if originals.is_empty() && !object.contains_key("original_label") {
            "unreviewed"
        } else {
            "corrected"
        };
        match original {
            serde_json::Value::Null => {
                object.remove(key);
            }
            v => {
                object.insert(key.to_string(), v);
            }
        }
    } else {
        let previous = object.get(key).cloned().unwrap_or(serde_json::Value::Null);
        old_display = previous
            .as_str()
            .map(|s| format!("{s} -> {value}"))
            .unwrap_or_else(|| format!("(无) -> {value}"));
        originals.entry(key.to_string()).or_insert(previous);
        object.insert(key.to_string(), serde_json::json!(value));
        next_status = "corrected";
    }
    if !originals.is_empty() {
        object.insert(
            "original_props".into(),
            serde_json::Value::Object(originals),
        );
    }
    object.insert("review_status".into(), serde_json::json!(next_status));
    object.insert("confidence".into(), serde_json::json!(1.0));
    object.insert(
        "reviewed_at".into(),
        serde_json::json!(chrono::Utc::now().to_rfc3339()),
    );
    tx.execute(
        "UPDATE ontology_nodes SET props=?1,ts=?2 WHERE id=?3",
        rusqlite::params![props.to_string(), chrono::Utc::now().to_rfc3339(), node_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,?2,?3,'L1',?4)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            if undo {
                "ontology_prop_correction_undone"
            } else {
                "ontology_prop_corrected"
            },
            format!("id={node_id}; {kind}:{label}; {key}: {old_display}"),
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_correct_ontology_prop(
    app: AppHandle,
    node_id: String,
    key: String,
    value: String,
    undo: bool,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    correct_ontology_prop_in_space(&mut db, &node_id, &key, &value, undo, &space)
}

pub(crate) fn merge_ontology_node(
    db: &mut Connection,
    source_id: &str,
    target_label: &str,
    space: &str,
) -> Result<String, String> {
    let target_label = target_label.trim();
    if target_label.is_empty() {
        return Err("请输入要合并到的对象名称".into());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (kind, source_label, props, node_space, ts): (String, String, String, String, String) = tx
        .query_row(
            "SELECT kind,label,props,space,ts FROM ontology_nodes WHERE id=?1",
            [source_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|e| e.to_string())?;
    if node_space != space || matches!(kind.as_str(), "document" | "directory") {
        return Err("只能合并当前空间的非文件对象".into());
    }
    let target_id: String = tx
        .query_row(
            "SELECT id FROM ontology_nodes WHERE id<>?1 AND kind=?2 AND label=?3 AND space=?4",
            rusqlite::params![source_id, kind, target_label, space],
            |r| r.get(0),
        )
        .map_err(|_| "未找到当前空间内同类型、同名的目标对象".to_string())?;
    let edges: Vec<serde_json::Value> = {
        let mut stmt = tx.prepare("SELECT id,source,relation,target,ts,confirmed FROM ontology_edges WHERE source=?1 OR target=?1").map_err(|e|e.to_string())?;
        let rows = stmt.query_map([source_id], |r| Ok(serde_json::json!({"id":r.get::<_,String>(0)?,"source":r.get::<_,String>(1)?,"relation":r.get::<_,String>(2)?,"target":r.get::<_,String>(3)?,"ts":r.get::<_,String>(4)?,"confirmed":r.get::<_,i64>(5)?})))
            .map_err(|e|e.to_string())?.filter_map(Result::ok).collect();
        rows
    };
    let grants: Vec<serde_json::Value> = {
        let mut stmt = tx
            .prepare("SELECT to_space,created_at FROM ontology_space_grants WHERE node_id=?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([source_id], |r| {
            let to_space:String=r.get(0)?;
            let target_had:i64=tx.query_row("SELECT EXISTS(SELECT 1 FROM ontology_space_grants WHERE node_id=?1 AND to_space=?2)",rusqlite::params![target_id,to_space],|row|row.get(0))?;
            Ok(serde_json::json!({"to_space":to_space,"created_at":r.get::<_,String>(1)?,"target_had":target_had!=0}))
        }).map_err(|e|e.to_string())?.filter_map(Result::ok).collect();
        rows
    };
    let snapshot = serde_json::json!({"node":{"id":source_id,"kind":kind,"label":source_label,"props":props,"space":node_space,"ts":ts},"edges":edges,"grants":grants});
    tx.execute(
        "UPDATE ontology_edges SET source=?1 WHERE source=?2",
        rusqlite::params![target_id, source_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE ontology_edges SET target=?1 WHERE target=?2",
        rusqlite::params![target_id, source_id],
    )
    .map_err(|e| e.to_string())?;
    for grant in snapshot["grants"].as_array().into_iter().flatten() {
        tx.execute("INSERT OR IGNORE INTO ontology_space_grants(node_id,to_space,created_at) VALUES(?1,?2,?3)",rusqlite::params![target_id,grant["to_space"].as_str(),grant["created_at"].as_str()]).map_err(|e|e.to_string())?;
    }
    tx.execute(
        "DELETE FROM ontology_space_grants WHERE node_id=?1",
        [source_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM ontology_nodes WHERE id=?1", [source_id])
        .map_err(|e| e.to_string())?;
    let merge_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    tx.execute("INSERT INTO ontology_merges(id,source_id,target_id,snapshot,created_at) VALUES(?1,?2,?3,?4,?5)",rusqlite::params![merge_id,source_id,target_id,snapshot.to_string(),now]).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_merged',?2,'L1',?3)",rusqlite::params![uuid::Uuid::new_v4().to_string(),format!("{source_label} -> {target_label}"),now]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(target_id)
}

fn undo_ontology_merge(
    db: &mut Connection,
    target_id: &str,
    space: &str,
) -> Result<String, String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (merge_id,snapshot):(String,String)=tx.query_row("SELECT m.id,m.snapshot FROM ontology_merges m JOIN ontology_nodes n ON n.id=m.target_id WHERE m.target_id=?1 AND m.undone_at IS NULL AND n.space=?2 ORDER BY m.created_at DESC LIMIT 1",rusqlite::params![target_id,space],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"没有可撤销的合并".to_string())?;
    let data: serde_json::Value = serde_json::from_str(&snapshot).map_err(|e| e.to_string())?;
    let node = &data["node"];
    let source_id = node["id"].as_str().ok_or("合并快照无效")?;
    tx.execute(
        "INSERT INTO ontology_nodes(id,kind,label,props,space,ts) VALUES(?1,?2,?3,?4,?5,?6)",
        rusqlite::params![
            source_id,
            node["kind"].as_str(),
            node["label"].as_str(),
            node["props"].as_str(),
            node["space"].as_str(),
            node["ts"].as_str()
        ],
    )
    .map_err(|e| e.to_string())?;
    for edge in data["edges"].as_array().into_iter().flatten() {
        tx.execute("UPDATE ontology_edges SET source=?1,relation=?2,target=?3,ts=?4,confirmed=?5 WHERE id=?6",rusqlite::params![edge["source"].as_str(),edge["relation"].as_str(),edge["target"].as_str(),edge["ts"].as_str(),edge["confirmed"].as_i64(),edge["id"].as_str()]).map_err(|e|e.to_string())?;
    }
    for grant in data["grants"].as_array().into_iter().flatten() {
        let to_space = grant["to_space"].as_str();
        tx.execute("INSERT OR IGNORE INTO ontology_space_grants(node_id,to_space,created_at) VALUES(?1,?2,?3)",rusqlite::params![source_id,to_space,grant["created_at"].as_str()]).map_err(|e|e.to_string())?;
        if grant["target_had"].as_bool() == Some(false) {
            tx.execute(
                "DELETE FROM ontology_space_grants WHERE node_id=?1 AND to_space=?2",
                rusqlite::params![target_id, to_space],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    let now = chrono::Utc::now().to_rfc3339();
    tx.execute(
        "UPDATE ontology_merges SET undone_at=?1 WHERE id=?2",
        rusqlite::params![now, merge_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_merge_undone',?2,'L1',?3)",rusqlite::params![uuid::Uuid::new_v4().to_string(),format!("source={source_id}; target={target_id}"),now]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(source_id.to_string())
}

#[tauri::command]
pub async fn cmd_merge_ontology_node(
    app: AppHandle,
    source_id: String,
    target_label: String,
) -> Result<String, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    merge_ontology_node(
        &mut db,
        &source_id,
        &target_label,
        if mode == "life" { "life" } else { "work" },
    )
}

#[tauri::command]
pub async fn cmd_undo_ontology_merge(app: AppHandle, target_id: String) -> Result<String, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    undo_ontology_merge(
        &mut db,
        &target_id,
        if mode == "life" { "life" } else { "work" },
    )
}

// ── Tauri commands ───────────────────────────────────────────────────────────

pub(crate) fn reject_ontology_node_in_space(
    db: &mut Connection,
    node_id: &str,
    current_space: &str,
) -> Result<(), String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (kind, label, props, space, ts): (String, String, String, String, String) = tx
        .query_row(
            "SELECT kind,label,props,space,ts FROM ontology_nodes WHERE id=?1",
            [node_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|e| e.to_string())?;
    if space != current_space {
        return Err("对象不属于当前本体空间".into());
    }
    if matches!(kind.as_str(), "document" | "directory") {
        return Err("文件和目录请通过撤销索引授权管理".into());
    }
    let edges: Vec<serde_json::Value> = {
        let mut stmt = tx.prepare("SELECT id,source,relation,target,ts FROM ontology_edges WHERE source=?1 OR target=?1").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([node_id], |r| Ok(serde_json::json!({"id":r.get::<_,String>(0)?,"source":r.get::<_,String>(1)?,"relation":r.get::<_,String>(2)?,"target":r.get::<_,String>(3)?,"ts":r.get::<_,String>(4)?}))).map_err(|e|e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    let snapshot = serde_json::json!({"id":node_id,"kind":kind,"label":label,"props":serde_json::from_str::<serde_json::Value>(&props).unwrap_or(serde_json::Value::Null),"space":space,"ts":ts,"edges":edges}).to_string();
    tx.execute(
        "INSERT INTO ontology_rejections(kind,label,space,rejected_at,snapshot) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(kind,label,space) DO UPDATE SET rejected_at=excluded.rejected_at,snapshot=excluded.snapshot",
        rusqlite::params![kind, label, current_space, chrono::Utc::now().to_rfc3339(), snapshot],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM ontology_edges WHERE source=?1 OR target=?1",
        [node_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM ontology_nodes WHERE id=?1", [node_id])
        .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_rejected',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("{kind}: {label}"), chrono::Utc::now().to_rfc3339()]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[cfg(test)]
fn reject_ontology_node(db: &mut Connection, node_id: &str) -> Result<(), String> {
    reject_ontology_node_in_space(db, node_id, "work")
}

#[tauri::command]
pub async fn cmd_reject_ontology_node(app: AppHandle, node_id: String) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    reject_ontology_node_in_space(&mut db, &node_id, &space)
}

#[derive(Debug, Serialize)]
pub struct OntologyRejection {
    pub kind: String,
    pub label: String,
    pub rejected_at: String,
    pub recoverable: bool,
}

#[tauri::command]
pub async fn cmd_list_ontology_rejections(
    app: AppHandle,
) -> Result<Vec<OntologyRejection>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    let mut stmt = db.prepare("SELECT kind,label,rejected_at,snapshot FROM ontology_rejections WHERE space=?1 ORDER BY rejected_at DESC LIMIT 200")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([space], |row| {
            Ok(OntologyRejection {
                kind: row.get(0)?,
                label: row.get(1)?,
                rejected_at: row.get(2)?,
                recoverable: row
                    .get::<_, String>(3)
                    .map(|s| s != "{}" && !s.is_empty())
                    .unwrap_or(false),
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn undo_ontology_rejection_in_space(
    db: &mut Connection,
    kind: &str,
    label: &str,
    current_space: &str,
) -> Result<(), String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let snapshot: String = tx
        .query_row(
            "SELECT snapshot FROM ontology_rejections WHERE kind=?1 AND label=?2 AND space=?3",
            rusqlite::params![kind, label, current_space],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let data: serde_json::Value = serde_json::from_str(&snapshot).map_err(|e| e.to_string())?;
    if data
        .get("space")
        .and_then(|value| value.as_str())
        .is_some_and(|stored_space| stored_space != current_space)
        || (data.get("id").is_some() && data.get("space").is_none())
    {
        return Err("排除记录不属于当前本体空间".into());
    }
    if let Some(id) = data.get("id").and_then(|v| v.as_str()) {
        tx.execute("INSERT INTO ontology_nodes(id,kind,label,props,space,ts) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,label=excluded.label,props=excluded.props,space=excluded.space,ts=excluded.ts", rusqlite::params![id,kind,label,data.get("props").cloned().unwrap_or(serde_json::Value::Null).to_string(),data.get("space").and_then(|v|v.as_str()).unwrap_or("work"),data.get("ts").and_then(|v|v.as_str()).unwrap_or("")]).map_err(|e|e.to_string())?;
        if let Some(edges) = data.get("edges").and_then(|v| v.as_array()) {
            for edge in edges {
                let (Some(eid), Some(source), Some(relation), Some(target), Some(ts)) = (
                    edge.get("id").and_then(|v| v.as_str()),
                    edge.get("source").and_then(|v| v.as_str()),
                    edge.get("relation").and_then(|v| v.as_str()),
                    edge.get("target").and_then(|v| v.as_str()),
                    edge.get("ts").and_then(|v| v.as_str()),
                ) else {
                    continue;
                };
                let endpoints: i64 = tx
                    .query_row(
                        "SELECT COUNT(*) FROM ontology_nodes WHERE id IN (?1,?2)",
                        rusqlite::params![source, target],
                        |r| r.get(0),
                    )
                    .map_err(|e| e.to_string())?;
                if endpoints == 2 {
                    tx.execute("INSERT OR IGNORE INTO ontology_edges(id,source,relation,target,ts) VALUES(?1,?2,?3,?4,?5)",rusqlite::params![eid,source,relation,target,ts]).map_err(|e|e.to_string())?;
                }
            }
        }
    }
    tx.execute(
        "DELETE FROM ontology_rejections WHERE kind=?1 AND label=?2 AND space=?3",
        rusqlite::params![kind, label, current_space],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_rejection_undone',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("{kind}: {label}"), chrono::Utc::now().to_rfc3339()]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[cfg(test)]
fn undo_ontology_rejection(db: &mut Connection, kind: &str, label: &str) -> Result<(), String> {
    undo_ontology_rejection_in_space(db, kind, label, "work")
}

#[tauri::command]
pub async fn cmd_undo_ontology_rejection(
    app: AppHandle,
    kind: String,
    label: String,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let space = selected_ontology_space(&db);
    undo_ontology_rejection_in_space(&mut db, &kind, &label, &space)
}

#[tauri::command]
pub async fn cmd_search_ontology(
    app: AppHandle,
    query: String,
) -> Result<Vec<OntologyNode>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    search_ontology_nodes_in_space(&db, &query, if mode == "life" { "life" } else { "work" })
}

#[derive(Serialize)]
pub struct DocumentSearchHit {
    pub path: String,
    pub excerpt: String,
}

/// 搜索摘录：命中处前后各取一段，按字符切避免切碎多字节字。
fn search_excerpt(content: &str, query: &str) -> String {
    let offset = content.find(query).unwrap_or(0);
    let char_index = content[..offset].chars().count();
    let chars: Vec<char> = content.chars().collect();
    let start = char_index.saturating_sub(50);
    let end = (char_index + query.chars().count() + 80).min(chars.len());
    chars[start..end].iter().collect()
}

pub(crate) fn search_document_text(
    db: &Connection,
    query: &str,
) -> Result<Vec<DocumentSearchHit>, String> {
    search_document_text_in_space(db, query, "work")
}

pub(crate) fn search_document_text_in_space(
    db: &Connection,
    query: &str,
    space: &str,
) -> Result<Vec<DocumentSearchHit>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    if query.chars().count() > 200 {
        return Err("搜索词不能超过 200 字".into());
    }
    let pattern = format!(
        "%{}%",
        query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    let mut stmt = db.prepare("SELECT path,content FROM indexed_documents d WHERE content LIKE ?1 ESCAPE '\\' AND EXISTS(SELECT 1 FROM ontology_nodes n WHERE n.kind IN ('document','spreadsheet') AND json_extract(n.props,'$.path')=d.path AND (n.space=?2 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=n.id AND g.to_space=?2))) ORDER BY indexed_at DESC LIMIT 20")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![pattern, space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for row in rows {
        let (path, content) = row.map_err(|e| e.to_string())?;
        hits.push(DocumentSearchHit {
            path,
            excerpt: search_excerpt(&content, query),
        });
    }
    // B1：通道同步数据（飞书/企微/Slack/Notion 的 source_items）此前只写
    // 不读，用户同步完在搜索里看不到。现与本机文档同走正文搜索：同空间、
    // 未删除才命中；来源用 source_uri 标注，无链接时用 provider：标题，
    // 不冒充本机文件路径。旧库/测试库无此表时跳过，不拖垮文档搜索。
    if let Ok(mut stmt) = db.prepare(
        "SELECT provider,title,content,source_uri FROM source_items \
         WHERE deleted=0 AND space=?2 \
         AND (title LIKE ?1 ESCAPE '\\' OR content LIKE ?1 ESCAPE '\\') \
         ORDER BY synced_at DESC LIMIT 10",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![pattern, space], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        }) {
            for row in rows.flatten() {
                let (provider, title, content, source_uri) = row;
                let path = if source_uri.trim().is_empty() {
                    format!("{provider}：{title}")
                } else {
                    source_uri
                };
                let excerpt = if content.contains(query) {
                    search_excerpt(&content, query)
                } else {
                    title
                };
                hits.push(DocumentSearchHit { path, excerpt });
            }
        }
    }
    hits.truncate(30);
    Ok(hits)
}

/// Small, source-labelled local context for a question mentioning known entities.
/// No document content is returned for generic chat.
#[cfg(test)]
pub(crate) fn context_for_question(db: &Connection, question: &str) -> String {
    context_for_question_in_space(db, question, "work")
}

pub(crate) fn context_for_question_in_space(
    db: &Connection,
    question: &str,
    space: &str,
) -> String {
    if question.chars().count() > 500 {
        return String::new();
    }
    let mut context = Vec::new();
    let Ok(mut stmt) = db.prepare(
        "SELECT label,kind,CASE WHEN space=?1 THEN json_extract(props,'$.original_label') END FROM ontology_nodes n WHERE length(label)>=2 AND (space=?1 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=n.id AND g.to_space=?1)) ORDER BY ts DESC LIMIT 500",
    ) else {
        return String::new();
    };
    let Ok(nodes) = stmt.query_map([space], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    }) else {
        return String::new();
    };
    for row in nodes.flatten() {
        let (label, kind, original_label) = row;
        let original = original_label
            .as_deref()
            .filter(|old| old.chars().count() >= 2 && *old != label);
        if context.len() >= 3
            || !(question.contains(&label) || original.is_some_and(|old| question.contains(old)))
        {
            continue;
        }
        context.push(format!("本体对象：{label}（{kind}）"));
        let mut paths = std::collections::HashSet::new();
        for term in std::iter::once(label.as_str()).chain(original) {
            if let Ok(hits) = search_document_text_in_space(db, term, space) {
                for hit in hits {
                    if paths.len() >= 2 {
                        break;
                    }
                    if paths.insert(hit.path.clone()) {
                        context.push(format!("文件：{}\n摘录：{}", hit.path, hit.excerpt));
                    }
                }
            }
        }
    }
    context.join("\n").chars().take(2500).collect()
}

#[tauri::command]
pub async fn cmd_search_document_text(
    app: AppHandle,
    query: String,
) -> Result<Vec<DocumentSearchHit>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    search_document_text_in_space(&db, &query, if mode == "life" { "life" } else { "work" })
}

#[cfg(test)]
fn search_ontology_nodes(db: &Connection, query: &str) -> Result<Vec<OntologyNode>, String> {
    search_ontology_nodes_in_space(db, query, "work")
}

// 久未确认（90 天以上或从未确认）的事实排序降权，不屏蔽：界面标注可能已变。
fn search_ontology_nodes_in_space(
    db: &Connection,
    query: &str,
    space: &str,
) -> Result<Vec<OntologyNode>, String> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let escaped = query
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    let pattern = format!("%{escaped}%");
    let mut stmt = db.prepare(
        "SELECT DISTINCT n.id,n.kind,n.label,n.props,n.space FROM ontology_nodes n
         LEFT JOIN ontology_edges e ON e.source=n.id OR e.target=n.id
         LEFT JOIN ontology_nodes related ON related.id=CASE WHEN e.source=n.id THEN e.target ELSE e.source END
         WHERE ((n.space=?2) OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=n.id AND g.to_space=?2))
           AND (n.label LIKE ?1 ESCAPE '\\' OR (related.label LIKE ?1 ESCAPE '\\' AND
             (related.space=?2 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=related.id AND g.to_space=?2))))
         ORDER BY CASE WHEN COALESCE(json_extract(n.props,'$.last_confirmed_at'),json_extract(n.props,'$.reviewed_at'),'')=''
                        OR COALESCE(json_extract(n.props,'$.last_confirmed_at'),json_extract(n.props,'$.reviewed_at'),'')
                           < strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 days')
                       THEN 1 ELSE 0 END, n.ts DESC LIMIT 20",
    ).map_err(|e| e.to_string())?;
    let nodes = stmt
        .query_map(rusqlite::params![pattern, space], |r| {
            let props_str: String = r.get(3)?;
            let props = serde_json::from_str(&props_str).unwrap_or(serde_json::Value::Null);
            Ok(OntologyNode {
                id: r.get(0)?,
                kind: r.get(1)?,
                label: r.get(2)?,
                props,
                space: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(nodes)
}

#[tauri::command]
pub async fn cmd_list_ontology(
    app: AppHandle,
    kind: Option<String>,
) -> Result<Vec<OntologyNode>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    let space = if mode == "life" { "life" } else { "work" };
    let (sql, params): (&str, Vec<String>) = match kind {
        Some(k) if !k.is_empty() => (
            "SELECT id,kind,label,props,space FROM ontology_nodes WHERE kind=?1 AND (space=?2 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=ontology_nodes.id AND g.to_space=?2)) ORDER BY ts DESC LIMIT 200",
            vec![k, space.into()],
        ),
        _ => (
            "SELECT id,kind,label,props,space FROM ontology_nodes WHERE space=?1 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=ontology_nodes.id AND g.to_space=?1) ORDER BY ts DESC LIMIT 200",
            vec![space.into()],
        ),
    };
    let mut stmt = db.prepare(sql).map_err(|e| e.to_string())?;
    let nodes = stmt
        .query_map(rusqlite::params_from_iter(params.iter()), |r| {
            let props_str: String = r.get(3)?;
            let props = serde_json::from_str(&props_str).unwrap_or(serde_json::Value::Null);
            Ok(OntologyNode {
                id: r.get(0)?,
                kind: r.get(1)?,
                label: r.get(2)?,
                props,
                space: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(nodes)
}

#[tauri::command]
pub async fn cmd_review_ontology_node(
    app: AppHandle,
    node_id: String,
    status: String,
    confidence: Option<f64>,
) -> Result<OntologyNode, String> {
    if !REVIEW_STATUSES.contains(&status.as_str()) {
        return Err("无效的本体审核状态".into());
    }
    if confidence.is_some_and(|value| !value.is_finite() || !(0.0..=1.0).contains(&value)) {
        return Err("置信度必须在 0 到 1 之间".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let active_space: String = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get(0)
        })
        .unwrap_or_else(|_| "work".into());
    let active_space = if active_space == "life" {
        "life"
    } else {
        "work"
    };
    let (kind, label, props, space): (String, String, String, String) = db
        .query_row(
            "SELECT kind,label,props,space FROM ontology_nodes WHERE id=?1",
            [&node_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| e.to_string())?;
    if space != active_space || matches!(kind.as_str(), "document" | "directory") {
        return Err("只能审核当前空间的非文件本体对象".into());
    }
    let mut props: serde_json::Value =
        serde_json::from_str(&props).unwrap_or_else(|_| serde_json::json!({}));
    review_defaults(&mut props);
    let confidence = confidence.unwrap_or_else(|| {
        if status == "unreviewed" {
            review_metadata(&props).0
        } else {
            1.0
        }
    });
    if let Some(object) = props.as_object_mut() {
        object.insert("confidence".into(), serde_json::json!(confidence));
        object.insert("review_status".into(), serde_json::json!(status));
        object.insert(
            "reviewed_at".into(),
            serde_json::json!(chrono::Utc::now().to_rfc3339()),
        );
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE ontology_nodes SET props=?1,ts=?2 WHERE id=?3",
        rusqlite::params![props.to_string(), chrono::Utc::now().to_rfc3339(), node_id],
    )
    .map_err(|e| e.to_string())?;
    let (confidence, review_status) = review_metadata(&props);
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_reviewed',?2,'L1',?3)", rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("id={node_id}; {kind}: {label}; status={review_status}; confidence={confidence:.2}"), chrono::Utc::now().to_rfc3339()]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(OntologyNode {
        id: node_id,
        kind,
        label,
        props,
        space,
    })
}

#[tauri::command]
pub async fn cmd_list_ontology_edges(app: AppHandle) -> Result<Vec<OntologyEdgeView>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    let space = if mode == "life" { "life" } else { "work" };
    let mut stmt = db.prepare(
        "SELECT e.id,e.source,COALESCE(s.label,e.source),e.relation,e.target,COALESCE(t.label,e.target),
                CASE WHEN s.space=?1 AND t.space=?1 THEN e.confirmed ELSE 0 END
         FROM ontology_edges e
         LEFT JOIN ontology_nodes s ON s.id=e.source
         LEFT JOIN ontology_nodes t ON t.id=e.target
         WHERE (s.space=?1 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=s.id AND g.to_space=?1))
           AND (t.space=?1 OR EXISTS(SELECT 1 FROM ontology_space_grants g WHERE g.node_id=t.id AND g.to_space=?1))
         ORDER BY e.ts DESC LIMIT 200",
    ).map_err(|e| e.to_string())?;
    let edges = stmt
        .query_map([space], |row| {
            Ok(OntologyEdgeView {
                id: row.get(0)?,
                source: row.get(1)?,
                source_label: row.get(2)?,
                relation: row.get(3)?,
                target: row.get(4)?,
                target_label: row.get(5)?,
                confirmed: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|row| row.ok())
        .collect();
    Ok(edges)
}

#[derive(Serialize)]
pub struct OntologyStats {
    pub total: u32,
    pub by_kind: Vec<KindCount>,
}

#[derive(Serialize)]
pub struct KindCount {
    pub kind: String,
    pub count: u32,
}

#[tauri::command]
pub async fn cmd_ontology_stats(app: AppHandle) -> Result<OntologyStats, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mode = db
        .query_row("SELECT value FROM settings WHERE key='workMode'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| "work".into());
    let space = if mode == "life" { "life" } else { "work" };
    let total: u32 = db
        .query_row(
            "SELECT COUNT(*) FROM ontology_nodes WHERE space=?1",
            [space],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let mut stmt = db
        .prepare("SELECT kind, COUNT(*) as n FROM ontology_nodes WHERE space=?1 GROUP BY kind ORDER BY n DESC")
        .map_err(|e| e.to_string())?;
    let by_kind = stmt
        .query_map([space], |r| {
            Ok(KindCount {
                kind: r.get(0)?,
                count: r.get(1)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(OntologyStats { total, by_kind })
}

/// Export the ontology and locally indexed document text as JSON for migration.
/// This is "Ontology Sovereignty": the user owns and can carry their brain.
/// 本体整包导出值（v3）：节点/关系/正文 + manifest 清单。
/// 永远不含密码密钥、通道配置、模型 Key；不承诺整 Agent 打包。
pub(crate) fn export_ontology_value(db: &Connection) -> Result<serde_json::Value, String> {
    let mut stmt = db
        .prepare("SELECT id,kind,label,props,space,ts FROM ontology_nodes")
        .map_err(|e| e.to_string())?;
    let nodes: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            let props_str: String = r.get(3)?;
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "kind": r.get::<_, String>(1)?,
                "label": r.get::<_, String>(2)?,
                "props": serde_json::from_str::<serde_json::Value>(&props_str).unwrap_or(serde_json::Value::Null),
                "space": r.get::<_, String>(4)?,
                "ts": r.get::<_, String>(5)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    let mut stmt = db
        .prepare("SELECT id,source,relation,target,ts FROM ontology_edges")
        .map_err(|e| e.to_string())?;
    let edges: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "source": r.get::<_, String>(1)?,
                "relation": r.get::<_, String>(2)?,
                "target": r.get::<_, String>(3)?,
                "ts": r.get::<_, String>(4)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    let mut stmt = db
        .prepare("SELECT path,content,indexed_at FROM indexed_documents")
        .map_err(|e| e.to_string())?;
    let documents: Vec<serde_json::Value> = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "path": r.get::<_, String>(0)?,
                "content": r.get::<_, String>(1)?,
                "indexed_at": r.get::<_, String>(2)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;

    let exported_at = chrono::Utc::now().to_rfc3339();
    Ok(serde_json::json!({
        "format": "copernicus-ontology",
        "version": 3,
        "exported_at": exported_at.clone(),
        "manifest": {
            "counts": {"nodes": nodes.len(), "edges": edges.len(), "documents": documents.len()},
            "exported_at": exported_at,
            "app_version": env!("CARGO_PKG_VERSION"),
            "includes": ["nodes", "edges", "documents"],
            "excludes": ["passwords_and_keys", "channel_configs", "model_keys"],
        },
        "nodes": nodes,
        "edges": edges,
        "documents": documents,
    }))
}

#[tauri::command]
pub async fn cmd_export_ontology(app: AppHandle, path: String) -> Result<String, String> {
    let path = expand_home(&path);
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let export = export_ontology_value(&db)?;
    let (nodes, edges, documents) = (
        export["nodes"].as_array().map(|a| a.len()).unwrap_or(0),
        export["edges"].as_array().map(|a| a.len()).unwrap_or(0),
        export["documents"].as_array().map(|a| a.len()).unwrap_or(0),
    );
    let json = serde_json::to_string_pretty(&export).map_err(|e| e.to_string())?;
    if json.len() > 50 * 1024 * 1024 {
        return Err("导出文件超过 50MB 上限，请缩小索引范围".into());
    }
    std::fs::write(&path, json).map_err(|e| format!("write failed: {e}"))?;
    Ok(format!(
        "已导出 {} 个节点、{} 条关系、{} 份正文到 {}",
        nodes,
        edges,
        documents,
        path.display()
    ))
}

#[tauri::command]
pub async fn cmd_import_ontology(app: AppHandle, path: String) -> Result<String, String> {
    let path = expand_home(&path);
    let metadata = std::fs::metadata(&path).map_err(|e| format!("无法读取导入文件: {e}"))?;
    if metadata.len() > 50 * 1024 * 1024 {
        return Err("本体文件超过 50MB 安全上限".into());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("JSON 格式错误: {e}"))?;
    if value.get("format").and_then(|v| v.as_str()) != Some("copernicus-ontology")
        || !matches!(
            value.get("version").and_then(|v| v.as_u64()),
            Some(1 | 2 | 3)
        )
    {
        return Err("不是受支持的 Copernicus 本体格式（需要 version 1、2 或 3）".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let (node_count, edge_count) = import_ontology_value(&mut db, &value)?;
    Ok(format!("已导入 {node_count} 个节点、{edge_count} 条关系"))
}

fn import_ontology_value(
    db: &mut rusqlite::Connection,
    value: &serde_json::Value,
) -> Result<(usize, usize), String> {
    import_ontology_value_marked(db, value, true)
}

/// mark_import_source=true 时给没有来源标注的记忆标「从备份文件导入」；
/// 导入绝不刷新 last_confirmed_at（新鲜度不因搬家变新）。
pub(crate) fn import_ontology_value_marked(
    db: &mut rusqlite::Connection,
    value: &serde_json::Value,
    mark_import_source: bool,
) -> Result<(usize, usize), String> {
    let transaction = db.transaction().map_err(|e| e.to_string())?;
    let counts = import_ontology_value_tx(&transaction, value, mark_import_source)?;
    transaction.commit().map_err(|e| e.to_string())?;
    Ok(counts)
}

pub(crate) fn import_ontology_value_tx(
    transaction: &rusqlite::Transaction<'_>,
    value: &serde_json::Value,
    mark_import_source: bool,
) -> Result<(usize, usize), String> {
    if value.get("format").and_then(|v| v.as_str()) != Some("copernicus-ontology")
        || !matches!(
            value.get("version").and_then(|v| v.as_u64()),
            Some(1 | 2 | 3)
        )
    {
        return Err("不是受支持的 Copernicus 本体格式（需要 version 1、2 或 3）".into());
    }
    let nodes = value
        .get("nodes")
        .and_then(|v| v.as_array())
        .ok_or("缺少 nodes 数组")?;
    let edges = value
        .get("edges")
        .and_then(|v| v.as_array())
        .ok_or("缺少 edges 数组")?;
    let documents = if matches!(value.get("version").and_then(|v| v.as_u64()), Some(2 | 3)) {
        Some(
            value
                .get("documents")
                .and_then(|v| v.as_array())
                .ok_or("缺少 documents 数组")?,
        )
    } else {
        None
    };
    let mut node_count = 0;
    for node in nodes {
        let id = required_string(node, "id")?;
        let kind = required_string(node, "kind")?;
        let label = required_string(node, "label")?;
        let props = node
            .get("props")
            .cloned()
            .unwrap_or_else(|| serde_json::json!({}));
        let mut props = props;
        let imported_space = node.get("space").and_then(|v| v.as_str()).unwrap_or("work");
        if let Some(object) = props.as_object_mut() {
            object.insert(
                "space".into(),
                serde_json::Value::String(imported_space.into()),
            );
            if mark_import_source && !object.contains_key("source_label") {
                object.insert(
                    "source_label".into(),
                    serde_json::Value::String("import:backup".into()),
                );
            }
        }
        let ts = node.get("ts").and_then(|v| v.as_str()).unwrap_or("");
        transaction
            .execute(
                "INSERT INTO ontology_nodes(id,kind,label,props,space,ts) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(id) DO UPDATE SET kind=?2,label=?3,props=?4,space=?5,ts=?6",
                rusqlite::params![id, kind, label, props.to_string(), imported_space, ts],
            )
            .map_err(|e| e.to_string())?;
        node_count += 1;
    }
    let mut edge_count = 0;
    for edge in edges {
        let id = required_string(edge, "id")?;
        let source = required_string(edge, "source")?;
        let relation = required_string(edge, "relation")?;
        let target = required_string(edge, "target")?;
        let ts = edge.get("ts").and_then(|v| v.as_str()).unwrap_or("");
        let endpoints: i64 = transaction
            .query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE id IN (?1,?2)",
                rusqlite::params![source, target],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if endpoints < 2 && source != target {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO ontology_edges(id,source,relation,target,ts) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET source=?2,relation=?3,target=?4,ts=?5",
                rusqlite::params![id, source, relation, target, ts],
            )
            .map_err(|e| e.to_string())?;
        edge_count += 1;
    }
    if let Some(documents) = documents {
        for document in documents {
            let path = required_string(document, "path")?;
            let content = document
                .get("content")
                .and_then(|v| v.as_str())
                .ok_or("字段 content 缺失")?;
            let indexed_at = required_string(document, "indexed_at")?;
            transaction.execute(
                "INSERT INTO indexed_documents(path,content,indexed_at) VALUES(?1,?2,?3) ON CONFLICT(path) DO UPDATE SET content=excluded.content,indexed_at=excluded.indexed_at",
                rusqlite::params![path, content, indexed_at],
            ).map_err(|e| e.to_string())?;
        }
    }
    Ok((node_count, edge_count))
}

fn required_string<'a>(value: &'a serde_json::Value, field: &str) -> Result<&'a str, String> {
    value
        .get(field)
        .and_then(|v| v.as_str())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| format!("字段 {field} 缺失或为空"))
}

fn expand_home(path: &str) -> std::path::PathBuf {
    if path == "~" {
        return std::env::var_os("HOME")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| path.into());
    }
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME") {
            return std::path::PathBuf::from(home).join(rest);
        }
    }
    path.into()
}

#[cfg(test)]
mod tests {
    use super::{
        correct_ontology_prop_in_space, import_ontology_value, merge_ontology_node,
        ontology_evidence, reject_ontology_node, reject_ontology_node_in_space,
        search_ontology_nodes, undo_ontology_merge, undo_ontology_rejection,
        undo_ontology_rejection_in_space, Brain,
    };

    #[test]
    fn rejected_entity_stays_out_of_future_automatic_extraction() {
        let mut db = database();
        let node = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation"}),
        )
        .unwrap();
        db.execute(
            "INSERT INTO messages VALUES('m1','user','张总在这里','2026-12-09')",
            [],
        )
        .unwrap();
        Brain::link_chat_mentions(&db, "m1", "张总在这里").unwrap();
        reject_ontology_node(&mut db, &node).unwrap();
        assert!(Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation"})
        )
        .is_err());
        let remaining: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_edges WHERE target=?1",
                [&node],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
        assert!(Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"manual"})
        )
        .is_ok());
    }

    #[test]
    fn rejection_is_scoped_to_the_node_space() {
        let mut db = database();
        let life = Brain::upsert_node(
            &db,
            "person",
            "生活联系人",
            serde_json::json!({"source":"conversation","space":"life"}),
        )
        .unwrap();
        assert!(reject_ontology_node_in_space(&mut db, &life, "work").is_err());
        reject_ontology_node_in_space(&mut db, &life, "life").unwrap();
        assert!(
            db.query_row(
                "SELECT COUNT(*) FROM ontology_rejections WHERE kind='person' AND label='生活联系人' AND space='life'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .unwrap()
                == 1
        );
        assert!(undo_ontology_rejection_in_space(&mut db, "person", "生活联系人", "work").is_err());
        undo_ontology_rejection_in_space(&mut db, "person", "生活联系人", "life").unwrap();
    }

    #[test]
    fn undo_rejection_allows_future_automatic_extraction() {
        let mut db = database();
        let props = serde_json::json!({"source":"conversation"});
        let id = Brain::upsert_node(&db, "person", "张总", props.clone()).unwrap();
        reject_ontology_node(&mut db, &id).unwrap();
        assert!(Brain::upsert_node(&db, "person", "张总", props.clone()).is_err());
        undo_ontology_rejection(&mut db, "person", "张总").unwrap();
        assert!(Brain::upsert_node(&db, "person", "张总", props).is_ok());
        assert!(undo_ontology_rejection(&mut db, "person", "张总").is_err());
    }

    #[test]
    fn undo_rejection_restores_node_and_live_relationships() {
        let mut db = database();
        let person = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"manual"}),
        )
        .unwrap();
        let project =
            Brain::upsert_node(&db, "project", "星河项目", serde_json::json!({})).unwrap();
        Brain::add_edge(&db, &person, "负责", &project).unwrap();
        reject_ontology_node(&mut db, &person).unwrap();
        let count: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE id=?1",
                [&person],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        undo_ontology_rejection(&mut db, "person", "张总").unwrap();
        let restored: String = db
            .query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&person],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&restored).unwrap()["source"],
            "manual"
        );
        let edges: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_edges WHERE source=?1 AND target=?2",
                rusqlite::params![person, project],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(edges, 1);
    }

    #[test]
    fn legacy_rejection_schema_migrates_with_empty_snapshot_default() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE ontology_rejections(kind TEXT,label TEXT,rejected_at TEXT,PRIMARY KEY(kind,label)); INSERT INTO ontology_rejections VALUES('person','旧记录','now');").unwrap();
        db.execute(
            "ALTER TABLE ontology_rejections ADD COLUMN snapshot TEXT NOT NULL DEFAULT '{}'",
            [],
        )
        .unwrap();
        let snapshot: String = db
            .query_row("SELECT snapshot FROM ontology_rejections", [], |r| r.get(0))
            .unwrap();
        assert_eq!(snapshot, "{}");
    }

    #[test]
    fn work_and_life_entities_are_separate_and_only_explicit_share_crosses_spaces() {
        let db = database();
        let work = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"work"}),
        )
        .unwrap();
        let life = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"life"}),
        )
        .unwrap();
        assert_ne!(work, life);
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "work")
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            1
        );
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&work],
        )
        .unwrap();
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            2
        );
        db.execute(
            "DELETE FROM ontology_space_grants WHERE node_id=?1",
            [&work],
        )
        .unwrap();
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn revoking_space_grant_removes_visibility_and_writes_audit_atomically() {
        let mut db = database();
        let id = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"work"}),
        )
        .unwrap();
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&id],
        )
        .unwrap();
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            1
        );

        assert!(super::revoke_ontology_space_grant(&mut db, &id, "life", "other").is_err());
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            1
        );

        super::revoke_ontology_space_grant(&mut db, &id, "life", "work").unwrap();

        assert!(super::search_ontology_nodes_in_space(&db, "张总", "life")
            .unwrap()
            .is_empty());
        let (event, detail): (String, String) = db
            .query_row("SELECT event,detail FROM audit_logs", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(event, "ontology_space_revoked");
        assert!(detail.contains("张总") && detail.contains("work->life"));
        assert!(super::revoke_ontology_space_grant(&mut db, &id, "life", "work").is_err());
        let audit_count: i64 = db
            .query_row("SELECT COUNT(*) FROM audit_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(audit_count, 1);
    }

    #[test]
    fn shared_object_does_not_expose_source_evidence_in_other_space() {
        let db = database();
        let person =
            Brain::upsert_node(&db, "person", "张总", serde_json::json!({"space":"work"})).unwrap();
        let document = Brain::upsert_node(
            &db,
            "document",
            "note.txt",
            serde_json::json!({"space":"work","path":"/work/note.txt"}),
        )
        .unwrap();
        db.execute(
            "INSERT INTO indexed_documents VALUES('/work/note.txt','张总的工作笔记','now')",
            [],
        )
        .unwrap();
        Brain::add_edge(&db, &document, "mentions", &person).unwrap();
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&person],
        )
        .unwrap();
        assert_eq!(
            super::ontology_evidence_in_space(&db, &person, "work")
                .unwrap()
                .len(),
            1
        );
        assert!(super::ontology_evidence_in_space(&db, &person, "life")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn shared_entity_does_not_pull_private_document_into_other_space_context() {
        let db = database();
        let person =
            Brain::upsert_node(&db, "person", "张总", serde_json::json!({"space":"work"})).unwrap();
        Brain::upsert_node(
            &db,
            "document",
            "note.txt",
            serde_json::json!({"space":"work","path":"/work/note.txt"}),
        )
        .unwrap();
        db.execute(
            "INSERT INTO indexed_documents VALUES('/work/note.txt','张总的私人工作笔记','now')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&person],
        )
        .unwrap();
        let context = super::context_for_question_in_space(&db, "张总", "life");
        assert!(context.contains("本体对象：张总"));
        assert!(!context.contains("私人工作笔记"));
        assert!(!context.contains("/work/note.txt"));
    }

    #[test]
    fn ontology_search_does_not_use_hidden_related_object_label() {
        let db = database();
        let visible =
            Brain::upsert_node(&db, "person", "张总", serde_json::json!({"space":"life"})).unwrap();
        let hidden = Brain::upsert_node(
            &db,
            "project",
            "机密项目",
            serde_json::json!({"space":"work"}),
        )
        .unwrap();
        Brain::add_edge(&db, &visible, "related_to", &hidden).unwrap();
        assert!(
            super::search_ontology_nodes_in_space(&db, "机密项目", "life")
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            super::search_ontology_nodes_in_space(&db, "张总", "life")
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn document_text_is_hidden_across_spaces_until_its_document_node_is_shared() {
        let db = database();
        let work_doc = Brain::upsert_node(
            &db,
            "document",
            "work.txt",
            serde_json::json!({"path":"/work/work.txt","space":"work"}),
        )
        .unwrap();
        db.execute(
            "INSERT INTO indexed_documents VALUES('/work/work.txt','私密项目内容','now')",
            [],
        )
        .unwrap();
        assert_eq!(
            super::search_document_text_in_space(&db, "私密项目", "work")
                .unwrap()
                .len(),
            1
        );
        assert!(
            super::search_document_text_in_space(&db, "私密项目", "life")
                .unwrap()
                .is_empty()
        );
        assert!(
            super::search_document_text_in_space(&db, "私密项目", "work").unwrap()[0]
                .path
                .contains("work.txt")
        );
        // Document and directory sources are rejected by the explicit sharing command.
        let kind: String = db
            .query_row(
                "SELECT kind FROM ontology_nodes WHERE id=?1",
                [work_doc],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kind, "document");
    }

    #[test]
    fn evidence_points_to_source_path_and_text() {
        let db = database();
        let document = Brain::upsert_node(
            &db,
            "document",
            "meeting.txt",
            serde_json::json!({"path":"/notes/meeting.txt"}),
        )
        .unwrap();
        let person = Brain::upsert_node(&db, "person", "张总", serde_json::json!({})).unwrap();
        db.execute("INSERT INTO indexed_documents VALUES('/notes/meeting.txt','今天张总确认了交付日期。','2026-12-09')", []).unwrap();
        Brain::link_mentions(&db, &document, "今天张总确认了交付日期。").unwrap();
        let evidence = ontology_evidence(&db, &person).unwrap();
        assert_eq!(evidence.len(), 1);
        assert_eq!(evidence[0].path, "/notes/meeting.txt");
        assert!(evidence[0].excerpt.contains("张总"));
        assert!(ontology_evidence(&db, "unknown").unwrap().is_empty());
    }

    #[test]
    fn chat_evidence_is_deduplicated_and_disappears_with_message() {
        let db = database();
        db.execute(
            "INSERT INTO messages VALUES('m1','user','张总确认了安排','2026-12-09')",
            [],
        )
        .unwrap();
        let person = Brain::upsert_node(&db, "person", "张总", serde_json::json!({})).unwrap();
        Brain::link_chat_mentions(&db, "m1", "张总确认了安排").unwrap();
        Brain::link_chat_mentions(&db, "m1", "张总确认了安排").unwrap();
        let evidence = ontology_evidence(&db, &person).unwrap();
        assert_eq!(evidence.len(), 1);
        assert_eq!(evidence[0].source_type, "chat");
        assert!(evidence[0].excerpt.contains("张总"));
        db.execute("DELETE FROM messages WHERE id='m1'", [])
            .unwrap();
        assert!(ontology_evidence(&db, &person).unwrap().is_empty());
    }

    #[test]
    fn fact_prop_correction_is_audited_and_undoable() {
        let mut db = database();
        let node = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","company":"A 公司"}),
        )
        .unwrap();
        correct_ontology_prop_in_space(&mut db, &node, "company", "B 公司", false, "work").unwrap();
        let props: serde_json::Value = serde_json::from_str(
            &db.query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&node],
                |r| r.get::<_, String>(0),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(props["company"], "B 公司");
        assert_eq!(props["original_props"]["company"], "A 公司");
        assert_eq!(props["review_status"], "corrected");
        let audits: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event='ontology_prop_corrected'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(audits, 1);
        correct_ontology_prop_in_space(&mut db, &node, "company", "", true, "work").unwrap();
        let props: serde_json::Value = serde_json::from_str(
            &db.query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&node],
                |r| r.get::<_, String>(0),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(props["company"], "A 公司");
        assert!(props.get("original_props").is_none());
        assert_eq!(props["review_status"], "unreviewed");
    }

    #[test]
    fn fact_prop_correction_rejects_governed_keys_and_other_spaces() {
        let mut db = database();
        let node = Brain::upsert_node(
            &db,
            "person",
            "生活联系人",
            serde_json::json!({"source":"conversation","space":"life"}),
        )
        .unwrap();
        assert!(
            correct_ontology_prop_in_space(&mut db, &node, "company", "X", false, "work").is_err()
        );
        assert!(
            correct_ontology_prop_in_space(&mut db, &node, "confidence", "1.0", false, "life")
                .is_err()
        );
        assert!(correct_ontology_prop_in_space(
            &mut db,
            &node,
            "review_status",
            "confirmed",
            false,
            "life"
        )
        .is_err());
        assert!(
            correct_ontology_prop_in_space(&mut db, &node, "company", "  ", false, "life").is_err()
        );
        let untouched: String = db
            .query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&node],
                |r| r.get(0),
            )
            .unwrap();
        assert!(untouched.contains("life"));
    }

    #[test]
    fn fact_prop_correction_can_add_and_remove_absent_props() {
        let mut db = database();
        let node = Brain::upsert_node(
            &db,
            "person",
            "新对象",
            serde_json::json!({"source":"manual"}),
        )
        .unwrap();
        correct_ontology_prop_in_space(&mut db, &node, "company", "C 公司", false, "work").unwrap();
        let props: serde_json::Value = serde_json::from_str(
            &db.query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&node],
                |r| r.get::<_, String>(0),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(props["company"], "C 公司");
        assert_eq!(props["original_props"]["company"], serde_json::Value::Null);
        correct_ontology_prop_in_space(&mut db, &node, "company", "", true, "work").unwrap();
        let props: serde_json::Value = serde_json::from_str(
            &db.query_row(
                "SELECT props FROM ontology_nodes WHERE id=?1",
                [&node],
                |r| r.get::<_, String>(0),
            )
            .unwrap(),
        )
        .unwrap();
        assert!(props.get("company").is_none());
        assert!(props.get("original_props").is_none());
    }

    #[test]
    fn fact_prop_correction_rejects_document_and_directory_nodes() {
        let mut db = database();
        let node = Brain::upsert_node(
            &db,
            "document",
            "报告.md",
            serde_json::json!({"source":"scan"}),
        )
        .unwrap();
        assert!(
            correct_ontology_prop_in_space(&mut db, &node, "company", "X", false, "work").is_err()
        );
    }

    fn database() -> rusqlite::Connection {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE ontology_nodes(id TEXT PRIMARY KEY,kind TEXT,label TEXT,props TEXT,space TEXT NOT NULL DEFAULT 'work',ts TEXT);
             CREATE TABLE ontology_edges(id TEXT PRIMARY KEY,source TEXT,relation TEXT,target TEXT,ts TEXT,confirmed INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE indexed_documents(path TEXT PRIMARY KEY,content TEXT NOT NULL,indexed_at TEXT NOT NULL);
             CREATE TABLE messages(id TEXT PRIMARY KEY,role TEXT,content TEXT,ts TEXT);
             CREATE TABLE ontology_rejections(kind TEXT,label TEXT,space TEXT NOT NULL DEFAULT 'work',rejected_at TEXT,snapshot TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(kind,label,space));
             CREATE TABLE ontology_space_grants(node_id TEXT NOT NULL,to_space TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(node_id,to_space));
             CREATE TABLE ontology_merges(id TEXT PRIMARY KEY,source_id TEXT NOT NULL,target_id TEXT NOT NULL,snapshot TEXT NOT NULL,created_at TEXT NOT NULL,undone_at TEXT);
             CREATE TABLE audit_logs(id TEXT PRIMARY KEY,event TEXT,detail TEXT,risk TEXT,created_at TEXT);",
        ).unwrap();
        db
    }

    #[test]
    fn project_progress_reopens_in_its_own_space() {
        let path = std::env::temp_dir().join(format!("progress-{}.db", uuid::Uuid::new_v4()));
        let mut db = rusqlite::Connection::open(&path).unwrap();
        crate::daemon::migrate_schema(&db).unwrap();
        let update = || super::ProjectUpdate {
            id: None,
            label: "灯塔".into(),
            result: "第三版".into(),
            next_step: "检查日期".into(),
            space: "work".into(),
        };
        super::save_progress(&mut db, update()).unwrap();
        assert!(super::save_progress(&mut db, update()).is_err());
        drop(db);
        let mut db = rusqlite::Connection::open(&path).unwrap();
        crate::daemon::migrate_schema(&db).unwrap();
        let projects = super::project_progress(&db, "work").unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].next_step, "检查日期");
        assert!(super::project_progress(&db, "life").unwrap().is_empty());
        db.execute_batch("INSERT INTO ontology_nodes VALUES('doc','document','note','{\"path\":\"brief.txt\"}','work','now');
          INSERT INTO indexed_documents VALUES('brief.txt','灯塔','2099-01-01');
          INSERT INTO ontology_edges(id,source,relation,target,ts) SELECT 'edge','doc','mentions',id,'now' FROM ontology_nodes WHERE kind='project';").unwrap();
        assert_eq!(
            super::project_progress(&db, "work").unwrap()[0].updated_files,
            1
        );
        db.execute("DELETE FROM indexed_documents", []).unwrap();
        assert_eq!(
            super::project_progress(&db, "work").unwrap()[0].updated_files,
            0
        );
        crate::daemon::db_set(&db, "workMode", "life");
        let mut edit = update();
        edit.id = Some(projects[0].id.clone());
        assert!(super::save_progress(&mut db, edit).is_err());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn merge_moves_relationships_and_grants_and_undo_restores_them() {
        let mut db = database();
        let source = Brain::upsert_node(&db, "person", "小王", serde_json::json!({})).unwrap();
        let target = Brain::upsert_node(&db, "person", "王经理", serde_json::json!({})).unwrap();
        let project =
            Brain::upsert_node(&db, "project", "星河项目", serde_json::json!({})).unwrap();
        db.execute(
            "INSERT INTO ontology_edges VALUES('edge-1',?1,'负责',?2,'now',1)",
            rusqlite::params![source, project],
        )
        .unwrap();
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&source],
        )
        .unwrap();

        assert_eq!(
            merge_ontology_node(&mut db, &source, "王经理", "work").unwrap(),
            target
        );
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE id=?1",
                [&source],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        assert_eq!(
            db.query_row(
                "SELECT source FROM ontology_edges WHERE id='edge-1'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            target
        );
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM ontology_space_grants WHERE node_id=?1 AND to_space='life'",
                [&target],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );

        assert_eq!(
            undo_ontology_merge(&mut db, &target, "work").unwrap(),
            source
        );
        assert_eq!(
            db.query_row(
                "SELECT label FROM ontology_nodes WHERE id=?1",
                [&source],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "小王"
        );
        assert_eq!(
            db.query_row(
                "SELECT source FROM ontology_edges WHERE id='edge-1'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            source
        );
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM ontology_space_grants WHERE node_id=?1 AND to_space='life'",
                [&source],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM ontology_space_grants WHERE node_id=?1 AND to_space='life'",
                [&target],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
    }

    #[test]
    fn ontology_review_defaults_are_stable_and_manual_review_survives_upsert() {
        let db = database();
        let id = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"work"}),
        )
        .unwrap();
        let first: String = db
            .query_row("SELECT props FROM ontology_nodes WHERE id=?1", [&id], |r| {
                r.get(0)
            })
            .unwrap();
        let first: serde_json::Value = serde_json::from_str(&first).unwrap();
        assert_eq!(first["review_status"], "unreviewed");
        assert_eq!(first["confidence"], 0.65);
        db.execute("UPDATE ontology_nodes SET props=json_set(props,'$.confidence',1.0,'$.review_status','confirmed','$.reviewed_at','review-time') WHERE id=?1", [&id]).unwrap();
        Brain::upsert_node(&db,"person","张总",serde_json::json!({"source":"conversation","space":"work","confidence":0.65,"review_status":"unreviewed"})).unwrap();
        let after: String = db
            .query_row("SELECT props FROM ontology_nodes WHERE id=?1", [&id], |r| {
                r.get(0)
            })
            .unwrap();
        let after: serde_json::Value = serde_json::from_str(&after).unwrap();
        assert_eq!(after["confidence"], 1.0);
        assert_eq!(after["review_status"], "confirmed");
        assert_eq!(after["reviewed_at"], "review-time");
    }

    #[test]
    fn correction_keeps_identity_blocks_old_auto_extraction_and_can_undo() {
        let mut db = database();
        let id = Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"work"}),
        )
        .unwrap();
        let other = Brain::upsert_node(
            &db,
            "project",
            "星河项目",
            serde_json::json!({"space":"work"}),
        )
        .unwrap();
        Brain::add_edge(&db, &id, "负责", &other).unwrap();
        super::correct_ontology_node(&mut db, &id, "张伟", false, "work").unwrap();
        let document = Brain::upsert_node(
            &db,
            "document",
            "note.txt",
            serde_json::json!({"path":"/tmp/note.txt","space":"work"}),
        )
        .unwrap();
        assert_eq!(
            Brain::link_mentions(&db, &document, "张总负责此项目").unwrap(),
            1
        );
        db.execute(
            "INSERT INTO messages VALUES('old-name','user','张总负责此项目','now')",
            [],
        )
        .unwrap();
        assert_eq!(
            Brain::link_chat_mentions(&db, "old-name", "张总负责此项目").unwrap(),
            1
        );
        assert!(Brain::upsert_node(
            &db,
            "person",
            "张总",
            serde_json::json!({"source":"conversation","space":"work"})
        )
        .is_err());
        assert!(super::correct_ontology_node(&mut db, &id, "别名", false, "life").is_err());
        let edge_count: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_edges WHERE source=?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(edge_count, 1);
        super::correct_ontology_node(&mut db, &id, "", true, "work").unwrap();
        let label: String = db
            .query_row("SELECT label FROM ontology_nodes WHERE id=?1", [&id], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(label, "张总");
        assert!(super::correct_ontology_node(&mut db, &id, "", true, "work").is_err());
    }

    #[test]
    fn relation_provenance_only_returns_the_selected_file_in_its_own_space() {
        let mut db = database();
        let target = Brain::upsert_node(&db, "project", "星河项目", serde_json::json!({})).unwrap();
        let mut edges = Vec::new();
        for (path, text) in [
            ("/work/brief.csv", "星河项目,验收地点,上海"),
            ("/work/notes.txt", "星河项目备选地点为深圳。"),
        ] {
            let document = Brain::upsert_node(
                &db,
                if path.ends_with(".csv") {
                    "spreadsheet"
                } else {
                    "document"
                },
                path,
                serde_json::json!({"path":path,"space":"work"}),
            )
            .unwrap();
            db.execute(
                "INSERT INTO indexed_documents VALUES(?1,?2,'now')",
                rusqlite::params![path, text],
            )
            .unwrap();
            Brain::add_edge(&db, &document, "mentions", &target).unwrap();
            let id: String = db
                .query_row(
                    "SELECT id FROM ontology_edges WHERE source=?1 AND target=?2",
                    rusqlite::params![document, target],
                    |r| r.get(0),
                )
                .unwrap();
            db.execute(
                "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
                [&document],
            )
            .unwrap();
            edges.push(id);
        }
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&target],
        )
        .unwrap();
        let evidence = super::relation_evidence_in_space(&db, &edges[0], "work")
            .unwrap()
            .unwrap();
        assert_eq!(evidence.path, "/work/brief.csv");
        assert!(
            super::search_document_text_in_space(&db, "上海", "work").unwrap()[0]
                .path
                .ends_with(".csv")
        );
        assert!(evidence.excerpt.contains("上海") && !evidence.excerpt.contains("深圳"));
        assert!(super::relation_evidence_in_space(&db, &edges[0], "life")
            .unwrap()
            .is_none());
        assert!(super::confirm_ontology_relation(&mut db, &edges[0], "life", true).is_err());
        super::confirm_ontology_relation(&mut db, &edges[0], "work", true).unwrap();
        super::confirm_ontology_relation(&mut db, &edges[0], "work", true).unwrap();
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM audit_logs", [], |r| r
                .get::<_, i32>(0))
                .unwrap(),
            1
        );
        assert!(db
            .query_row(
                "SELECT confirmed FROM ontology_edges WHERE id=?1",
                [&edges[0]],
                |r| r.get::<_, bool>(0)
            )
            .unwrap());
        super::confirm_ontology_relation(&mut db, &edges[0], "work", false).unwrap();
        assert!(!db
            .query_row(
                "SELECT confirmed FROM ontology_edges WHERE id=?1",
                [&edges[0]],
                |r| r.get::<_, bool>(0)
            )
            .unwrap());
        db.execute(
            "DELETE FROM indexed_documents WHERE path='/work/brief.csv'",
            [],
        )
        .unwrap();
        assert!(super::relation_evidence_in_space(&db, &edges[0], "work")
            .unwrap()
            .is_none());
        assert!(super::confirm_ontology_relation(&mut db, &edges[0], "work", true).is_err());
        assert!(super::relation_evidence_in_space(&db, &edges[1], "work")
            .unwrap()
            .is_some());
    }

    #[test]
    fn corrected_name_keeps_original_evidence_and_local_question_context() {
        let mut db = database();
        let id = Brain::upsert_node(
            &db,
            "project",
            "星河项目",
            serde_json::json!({"space":"work"}),
        )
        .unwrap();
        let path = "/work/brief.txt";
        let source = Brain::upsert_node(
            &db,
            "document",
            "brief.txt",
            serde_json::json!({"path":path,"space":"work"}),
        )
        .unwrap();
        let content = format!("{}星河项目的交付地点是上海。", "背景。".repeat(100));
        db.execute(
            "INSERT INTO indexed_documents VALUES(?1,?2,'now')",
            rusqlite::params![path, &content],
        )
        .unwrap();
        super::correct_ontology_node(&mut db, &id, "银河计划", false, "work").unwrap();
        Brain::link_mentions(&db, &source, &content).unwrap();
        assert!(
            super::ontology_evidence_in_space(&db, &id, "work").unwrap()[0]
                .excerpt
                .contains("交付地点是上海")
        );

        for name in ["银河计划", "星河项目"] {
            let context =
                super::context_for_question_in_space(&db, &format!("{name}在哪交付？"), "work");
            assert!(context.contains("本体对象：银河计划"));
            assert!(context.contains("交付地点是上海"));
            assert_eq!(context.matches(path).count(), 1);
        }
        db.execute(
            "INSERT INTO ontology_space_grants VALUES(?1,'life','now')",
            [&id],
        )
        .unwrap();
        let shared = super::context_for_question_in_space(&db, "银河计划在哪交付？", "life");
        assert!(shared.contains("本体对象：银河计划"));
        assert!(!shared.contains(path) && !shared.contains("上海"));
        assert!(super::context_for_question_in_space(&db, "星河项目在哪交付？", "life").is_empty());
    }

    #[test]
    fn links_document_to_mentioned_entity_without_duplicates() {
        let db = database();
        let document =
            Brain::upsert_node(&db, "document", "brief.txt", serde_json::json!({})).unwrap();
        let person = Brain::upsert_node(&db, "person", "张总", serde_json::json!({})).unwrap();
        assert_eq!(
            Brain::link_mentions(&db, &document, "张总负责这个项目").unwrap(),
            1
        );
        assert_eq!(
            Brain::link_mentions(&db, &document, "张总再次出现").unwrap(),
            1
        );
        let count: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_edges WHERE source=?1 AND target=?2",
                rusqlite::params![document, person],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn extracts_dated_event_and_links_source_document() {
        let db = database();
        let document = Brain::upsert_node(
            &db,
            "document",
            "agenda.md",
            serde_json::json!({"path":"/agenda.md"}),
        )
        .unwrap();
        let text = "12月8日上海项目会议，讨论交付安排。另有12月9日的备忘。";
        Brain::extract_from_text(&db, text);
        assert!(Brain::link_mentions(&db, &document, text).unwrap() >= 1);
        let events: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE kind='event'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(events, 1);
    }

    #[test]
    fn imports_valid_nodes_and_skips_dangling_edges() {
        let mut db = database();
        let payload = serde_json::json!({
            "format": "copernicus-ontology",
            "version": 1,
            "nodes": [
                {"id":"a","kind":"person","label":"张总","props":{},"ts":"2026-12-03"},
                {"id":"b","kind":"project","label":"星河项目","props":{},"ts":"2026-12-03"}
            ],
            "edges": [
                {"id":"ok","source":"a","relation":"owns","target":"b","ts":"2026-12-03"},
                {"id":"bad","source":"a","relation":"owns","target":"missing","ts":"2026-12-03"}
            ]
        });
        assert_eq!(import_ontology_value(&mut db, &payload).unwrap(), (2, 1));
        let edges: i64 = db
            .query_row("SELECT COUNT(*) FROM ontology_edges", [], |row| row.get(0))
            .unwrap();
        assert_eq!(edges, 1);
    }

    #[test]
    fn rejects_unknown_import_format() {
        let mut db = database();
        let error =
            import_ontology_value(&mut db, &serde_json::json!({"version": 99})).unwrap_err();
        assert!(error.contains("version 1、2 或 3"));
    }

    #[test]
    fn keeps_same_named_files_separate_and_restores_document_text() {
        let mut db = database();
        let first = Brain::upsert_node(
            &db,
            "document",
            "brief.txt",
            serde_json::json!({"path":"/a/brief.txt"}),
        )
        .unwrap();
        let second = Brain::upsert_node(
            &db,
            "document",
            "brief.txt",
            serde_json::json!({"path":"/b/brief.txt"}),
        )
        .unwrap();
        assert_ne!(first, second);
        assert_eq!(
            first,
            Brain::upsert_node(
                &db,
                "document",
                "brief.txt",
                serde_json::json!({"path":"/a/brief.txt"})
            )
            .unwrap()
        );
        let payload = serde_json::json!({
            "format":"copernicus-ontology","version":2,
            "nodes":[],"edges":[],
            "documents":[{"path":"/a/brief.txt","content":"迁移后的正文","indexed_at":"2026-12-06"}]
        });
        assert_eq!(import_ontology_value(&mut db, &payload).unwrap(), (0, 0));
        assert_eq!(super::search_document_text(&db, "迁移后").unwrap().len(), 1);
    }

    #[test]
    fn searches_related_files_and_treats_sql_wildcards_literally() {
        let db = database();
        let document =
            Brain::upsert_node(&db, "document", "brief.txt", serde_json::json!({})).unwrap();
        let person = Brain::upsert_node(&db, "person", "张总", serde_json::json!({})).unwrap();
        Brain::add_edge(&db, &document, "mentions", &person).unwrap();
        assert_eq!(search_ontology_nodes(&db, "张总").unwrap().len(), 2);
        assert!(search_ontology_nodes(&db, "%").unwrap().is_empty());
    }

    #[test]
    fn channel_source_items_are_searchable_in_their_space_only() {
        // B1：通道同步条目进正文搜索；异空间与已删除条目不得命中。
        let db = database();
        db.execute_batch(
            "CREATE TABLE source_items(id TEXT PRIMARY KEY,source_id TEXT,provider TEXT,remote_id TEXT,item_type TEXT,title TEXT,content TEXT,source_uri TEXT,deleted INTEGER,space TEXT,synced_at TEXT);
             INSERT INTO source_items VALUES('s1','ch1','feishu','r1','message','周会纪要','星河项目交付日期定在周五','https://example.invalid/m1',0,'work','2026-12-20');
             INSERT INTO source_items VALUES('s2','ch1','feishu','r2','message','私事','星河项目私人安排','',0,'life','2026-12-20');
             INSERT INTO source_items VALUES('s3','ch1','slack','r3','message','旧消息','星河项目已删除内容','',1,'work','2026-12-20');",
        )
        .unwrap();
        let hits = super::search_document_text_in_space(&db, "星河项目", "work").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "https://example.invalid/m1");
        assert!(hits[0].excerpt.contains("交付日期"));
        // 无 source_items 表的旧库不报错（database() 本无此表时文档搜索照常）。
        let bare = database();
        assert!(super::search_document_text(&bare, "星河项目")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn question_context_only_uses_matching_local_sources() {
        let db = database();
        Brain::upsert_node(&db, "person", "张总", serde_json::json!({})).unwrap();
        db.execute(
            "INSERT INTO indexed_documents VALUES('/brief.txt','张总负责星河项目','2026-12-07')",
            [],
        )
        .unwrap();
        let document = Brain::upsert_node(
            &db,
            "document",
            "brief.txt",
            serde_json::json!({"path":"/brief.txt","space":"work"}),
        )
        .unwrap();
        let person = db
            .query_row(
                "SELECT id FROM ontology_nodes WHERE kind='person' AND label='张总'",
                [],
                |r| r.get::<_, String>(0),
            )
            .unwrap();
        Brain::add_edge(&db, &document, "mentions", &person).unwrap();
        let context = super::context_for_question(&db, "张总负责什么？");
        assert!(context.contains("/brief.txt"));
        assert!(context.contains("星河项目"));
        assert!(super::context_for_question(&db, "今天天气如何？").is_empty());
    }

    #[tokio::test]
    async fn real_local_model_answers_indexed_fact_when_enabled() {
        if std::env::var("COPERNICUS_OLLAMA_LIVE").ok().as_deref() != Some("1") {
            return;
        }
        let db = database();
        Brain::upsert_node(&db, "project", "星河项目", serde_json::json!({})).unwrap();
        Brain::upsert_node(
            &db,
            "document",
            "brief.txt",
            serde_json::json!({"path":"/test/brief.txt","space":"work"}),
        )
        .unwrap();
        db.execute("INSERT INTO indexed_documents VALUES('/test/brief.txt','星河项目的交付地点是上海。','now')", []).unwrap();
        let context = super::context_for_question(&db, "星河项目的交付地点在哪？");
        assert!(
            context.contains("/test/brief.txt") && context.contains("上海"),
            "{context}"
        );
        let router = crate::router::Router::default();
        let reply = router
            .chat_with_risk(
                &[
                    (
                        "system".into(),
                        format!("请根据以下文件回答并注明路径。\n{context}"),
                    ),
                    ("user".into(), "星河项目的交付地点在哪？".into()),
                ],
                "L2",
            )
            .await
            .unwrap();
        assert!(reply.contains("上海"), "{reply}");
    }
}
