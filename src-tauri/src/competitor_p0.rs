// 竞品 P0 剩余三条（规格 21 号文档，2026-12-22）：
// P0-1 本体事实新鲜度 + 导入记忆先审后存；
// P0-3 权限时长三档（只这一次 / 这个任务里可以 / 长期可以）+ 本体整包
//      导出清单、导入预览、导入前快照撤销；
// P0-4 的清理成果汇总在 disk_cleaner.rs，本模块只管简报回链所需数据。
// 铁律：查不到有效授权 = 拒绝；未确认的导入记忆不进本体、不参与回答；
// 导入不刷新最后确认时间；过期记忆只降权+请确认，绝不自动删除。
use rusqlite::Connection;
use tauri::{AppHandle, Manager};

// ── 通用 ─────────────────────────────────────────────────────────────────

pub fn ensure_tables(db: &Connection) {
    let _ = db.execute_batch(
        "CREATE TABLE IF NOT EXISTS pending_memory_imports (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            source_name TEXT NOT NULL DEFAULT '',
            batch_id TEXT NOT NULL DEFAULT '',
            space TEXT NOT NULL DEFAULT 'work',
            conflict_node_id TEXT,
            conflict_label TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS access_grants (
            id TEXT PRIMARY KEY,
            grantee TEXT NOT NULL,
            grantee_label TEXT NOT NULL DEFAULT '',
            scope TEXT NOT NULL DEFAULT 'read_only',
            duration_tier TEXT NOT NULL DEFAULT 'once'
                CHECK(duration_tier IN ('once','task','longterm')),
            task_id TEXT,
            status TEXT NOT NULL DEFAULT 'active'
                CHECK(status IN ('active','revoked','expired','consumed')),
            created_at TEXT NOT NULL,
            expires_at TEXT,
            revoked_at TEXT,
            last_used_at TEXT
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );",
    );
}

fn audit(db: &Connection, event: &str, detail: &str) {
    let _ = db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,?2,?3,'L1',?4)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            event,
            detail,
            chrono::Utc::now().to_rfc3339()
        ],
    );
}

fn parse_time(s: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|d| d.with_timezone(&chrono::Utc))
}

// ── P0-1 新鲜度 ──────────────────────────────────────────────────────────

/// 新鲜度三档写死：30 天内确认=还新鲜，30–90 天=有点旧了，
/// 90 天以上或从未确认=该确认一下了。不进设置让用户调。
pub fn freshness_tier(
    last_confirmed: Option<chrono::DateTime<chrono::Utc>>,
    now: chrono::DateTime<chrono::Utc>,
) -> &'static str {
    match last_confirmed {
        None => "stale",
        Some(t) => {
            let days = (now - t).num_days();
            if days <= 30 {
                "fresh"
            } else if days <= 90 {
                "aging"
            } else {
                "stale"
            }
        }
    }
}

/// 最后确认时间：只认 last_confirmed_at，其次已确认/已纠正的 reviewed_at。
/// 老节点两者都没有时返回 None，界面如实标「确认时间未知」，
/// 绝不拿节点更新时间 ts 编一个确认日期。
fn last_confirmed_at(props: &serde_json::Value) -> Option<String> {
    if let Some(s) = props.get("last_confirmed_at").and_then(|v| v.as_str()) {
        if parse_time(s).is_some() {
            return Some(s.to_string());
        }
    }
    let status = props
        .get("review_status")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if matches!(status, "confirmed" | "corrected") {
        if let Some(s) = props.get("reviewed_at").and_then(|v| v.as_str()) {
            if parse_time(s).is_some() {
                return Some(s.to_string());
            }
        }
    }
    None
}

/// 来源人话键，界面再翻译：user_said / file / channel / import:<名> /
/// backup / unknown。
fn source_key(props: &serde_json::Value) -> String {
    if let Some(s) = props.get("source_label").and_then(|v| v.as_str()) {
        if !s.is_empty() {
            return s.to_string();
        }
    }
    match props.get("source").and_then(|v| v.as_str()).unwrap_or("") {
        "manual" | "user" | "conversation" => "user_said".into(),
        "file_index" | "file" => "file".into(),
        "channel" => "channel".into(),
        "import" => "import:以前用的 AI".into(),
        _ => "unknown".into(),
    }
}

pub fn list_memory_freshness(
    db: &Connection,
    now: chrono::DateTime<chrono::Utc>,
) -> serde_json::Value {
    ensure_tables(db);
    let space = crate::brain::selected_ontology_space(db);
    let mut items: Vec<serde_json::Value> = Vec::new();
    if let Ok(mut stmt) = db.prepare(
        "SELECT id,kind,label,props FROM ontology_nodes
         WHERE space=?1 AND kind NOT IN ('document','directory')
         ORDER BY ts DESC LIMIT 1000",
    ) {
        if let Ok(rows) = stmt.query_map([&space], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        }) {
            for row in rows.flatten() {
                let (id, kind, label, props_raw) = row;
                let props: serde_json::Value =
                    serde_json::from_str(&props_raw).unwrap_or_else(|_| serde_json::json!({}));
                let confirmed = last_confirmed_at(&props);
                let tier = freshness_tier(confirmed.as_deref().and_then(parse_time), now);
                let age_days = confirmed
                    .as_deref()
                    .and_then(parse_time)
                    .map(|t| (now - t).num_days().max(0));
                items.push(serde_json::json!({
                    "id": id,
                    "kind": kind,
                    "label": label,
                    "source_key": source_key(&props),
                    "last_confirmed_at": confirmed,
                    "confirmed_known": confirmed.is_some(),
                    "tier": tier,
                    "age_days": age_days,
                }));
            }
        }
    }
    // 该确认的排前面，方便用户先处理；同档保持原顺序（最近更新在前）。
    let rank = |t: &str| match t {
        "stale" => 0,
        "aging" => 1,
        _ => 2,
    };
    items.sort_by_key(|i| rank(i["tier"].as_str().unwrap_or("fresh")));
    let stale: Vec<&serde_json::Value> = items.iter().filter(|i| i["tier"] == "stale").collect();
    // 晨报复核分批：每天最多推 5 条，避免存量记忆一夜刷屏。
    let review_batch: Vec<String> = stale
        .iter()
        .take(5)
        .filter_map(|i| i["id"].as_str().map(|s| s.to_string()))
        .collect();
    let total = items.len();
    serde_json::json!({
        "items": items,
        "total": total,
        "stale_count": stale.len(),
        "review_batch_ids": review_batch,
    })
}

#[tauri::command]
pub async fn cmd_list_memory_freshness(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    Ok(list_memory_freshness(&db, chrono::Utc::now()))
}

/// 「还对」一键确认：刷新最后确认时间并写审计。可批量（晨报「都还对」）。
pub fn confirm_memory_fresh(db: &Connection, node_ids: &[String]) -> Result<usize, String> {
    ensure_tables(db);
    let now = chrono::Utc::now().to_rfc3339();
    let mut confirmed = 0usize;
    for id in node_ids {
        let props_raw: Option<String> = db
            .query_row("SELECT props FROM ontology_nodes WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .ok();
        let Some(props_raw) = props_raw else { continue };
        let mut props: serde_json::Value =
            serde_json::from_str(&props_raw).unwrap_or_else(|_| serde_json::json!({}));
        if !props.is_object() {
            props = serde_json::json!({});
        }
        if let Some(object) = props.as_object_mut() {
            object.insert("last_confirmed_at".into(), serde_json::json!(now));
            object.insert("reviewed_at".into(), serde_json::json!(now));
            object.insert("review_status".into(), serde_json::json!("confirmed"));
        }
        let n = db
            .execute(
                "UPDATE ontology_nodes SET props=?1 WHERE id=?2",
                rusqlite::params![props.to_string(), id],
            )
            .map_err(|e| e.to_string())?;
        if n > 0 {
            confirmed += 1;
            audit(db, "memory_confirmed_fresh", &format!("id={id}"));
        }
    }
    Ok(confirmed)
}

#[tauri::command]
pub async fn cmd_confirm_memory_fresh(
    app: AppHandle,
    node_ids: Vec<String>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let confirmed = confirm_memory_fresh(&db, &node_ids)?;
    Ok(serde_json::json!({ "confirmed": confirmed }))
}

// ── P0-1 导入记忆先审后存 ────────────────────────────────────────────────

/// 把外部 AI 导出的文件拆成记忆条目。支持：JSON 数组/对象（memories/items/
/// facts 数组，条目为字符串或带 label/text/content/memory/fact 字段）、
/// 纯文本一行一条（自动去项目符号与编号）。拆不准就整行一条让用户改，
/// 不硬拆。最多 500 条，超出如实标记 truncated。
pub fn parse_external_memory_text(raw: &str) -> Result<(Vec<String>, bool), String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("这个文件是空的，没有可搬的记忆。".into());
    }
    let mut labels: Vec<String> = Vec::new();
    if raw.starts_with('{') || raw.starts_with('[') {
        let value: serde_json::Value = serde_json::from_str(raw)
            .map_err(|_| "这个文件看着像 JSON 但读不出来。换一个从以前的 AI 导出的文件，或改成一行一条的文本文件再试。".to_string())?;
        collect_json_memories(&value, &mut labels, 0);
        if labels.is_empty() {
            return Err(
                "这个文件里没找到能搬的记忆。支持一行一条的文本，或带 memories 列表的 JSON。"
                    .into(),
            );
        }
    } else {
        for line in raw.lines() {
            let mut s = line.trim();
            if s.starts_with('#') {
                continue; // markdown 标题不是记忆
            }
            for prefix in ["- ", "* ", "• ", "· "] {
                if let Some(rest) = s.strip_prefix(prefix) {
                    s = rest.trim();
                    break;
                }
            }
            // 去掉「1. 」「2、」这类编号
            let digits: usize = s.chars().take_while(|c| c.is_ascii_digit()).count();
            if digits > 0 && digits <= 4 {
                let rest = &s[digits..];
                if let Some(stripped) = rest
                    .strip_prefix(". ")
                    .or_else(|| rest.strip_prefix("、"))
                    .or_else(|| rest.strip_prefix(") "))
                {
                    s = stripped.trim();
                }
            }
            if s.chars().count() >= 2 {
                labels.push(s.to_string());
            }
        }
        if labels.is_empty() {
            return Err("这个文件里没找到能搬的记忆。一行写一条，再导入试试。".into());
        }
    }
    // 去重（忽略大小写与首尾空格）、单条截到 500 字、总量截到 500 条。
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<String> = Vec::new();
    let mut truncated = false;
    for label in labels {
        let label: String = label.trim().chars().take(500).collect();
        if label.chars().count() < 2 {
            continue;
        }
        if !seen.insert(label.to_lowercase()) {
            continue;
        }
        if out.len() >= 500 {
            truncated = true;
            break;
        }
        out.push(label);
    }
    if out.is_empty() {
        return Err("这个文件里没找到能搬的记忆。".into());
    }
    Ok((out, truncated))
}

fn collect_json_memories(value: &serde_json::Value, out: &mut Vec<String>, depth: usize) {
    if depth > 4 || out.len() > 2000 {
        return;
    }
    match value {
        serde_json::Value::String(s) => {
            if s.trim().chars().count() >= 2 {
                out.push(s.trim().to_string());
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                collect_json_memories(item, out, depth + 1);
            }
        }
        serde_json::Value::Object(map) => {
            for key in [
                "label", "text", "content", "memory", "fact", "name", "title",
            ] {
                if let Some(s) = map.get(key).and_then(|v| v.as_str()) {
                    if s.trim().chars().count() >= 2 {
                        out.push(s.trim().to_string());
                        return;
                    }
                }
            }
            for key in ["memories", "items", "facts", "data", "results"] {
                if let Some(v) = map.get(key) {
                    collect_json_memories(v, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

/// 冲突判断：与已有记忆完全重名，或同一主语（「我住在…」「地址是…」）
/// 说法不同，都单独标出让用户二选一，绝不自动覆盖。
fn subject_key(label: &str) -> Option<String> {
    for sep in ["住在", "是", "：", ":", "喜欢", "不喜欢", "在"] {
        if let Some(idx) = label.find(sep) {
            let subject = label[..idx].trim();
            let n = subject.chars().count();
            if (2..=12).contains(&n) {
                return Some(subject.to_lowercase());
            }
        }
    }
    None
}

fn find_conflict(db: &Connection, space: &str, label: &str) -> Option<(String, String)> {
    let mut stmt = db
        .prepare(
            "SELECT id,label FROM ontology_nodes
             WHERE space=?1 AND kind NOT IN ('document','directory') LIMIT 1000",
        )
        .ok()?;
    let rows = stmt
        .query_map([space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .ok()?;
    let subject = subject_key(label);
    let mut subject_hit: Option<(String, String)> = None;
    for row in rows.flatten() {
        let (id, existing) = row;
        if existing.trim().to_lowercase() == label.trim().to_lowercase() {
            return Some((id, existing));
        }
        if subject_hit.is_none() {
            if let (Some(a), Some(b)) = (&subject, subject_key(&existing)) {
                if *a == b {
                    subject_hit = Some((id, existing));
                }
            }
        }
    }
    subject_hit
}

pub fn stage_pending_memory_imports(
    db: &Connection,
    labels: &[String],
    source_name: &str,
) -> Result<serde_json::Value, String> {
    ensure_tables(db);
    let space = crate::brain::selected_ontology_space(db);
    let batch_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    let mut pending = Vec::new();
    let mut conflict_count = 0usize;
    for label in labels {
        let conflict = find_conflict(db, &space, label);
        if conflict.is_some() {
            conflict_count += 1;
        }
        let id = uuid::Uuid::new_v4().to_string();
        db.execute(
            "INSERT INTO pending_memory_imports(id,label,source_name,batch_id,space,conflict_node_id,conflict_label,status,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,'pending',?8)",
            rusqlite::params![
                id,
                label,
                source_name,
                batch_id,
                space,
                conflict.as_ref().map(|c| c.0.clone()),
                conflict.as_ref().map(|c| c.1.clone()),
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        pending.push(serde_json::json!({
            "id": id,
            "label": label,
            "source_name": source_name,
            "conflict_label": conflict.map(|c| c.1),
        }));
    }
    audit(
        db,
        "memory_import_pending",
        &format!(
            "batch={batch_id}; items={}; conflicts={conflict_count}; source={source_name}",
            labels.len()
        ),
    );
    Ok(serde_json::json!({
        "batch_id": batch_id,
        "total": pending.len(),
        "conflict_count": conflict_count,
        "pending": pending,
    }))
}

pub fn list_pending_memory_imports(db: &Connection) -> serde_json::Value {
    ensure_tables(db);
    let mut items = Vec::new();
    if let Ok(mut stmt) = db.prepare(
        "SELECT id,label,source_name,batch_id,conflict_label,created_at
         FROM pending_memory_imports WHERE status='pending' ORDER BY created_at, rowid",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "label": r.get::<_, String>(1)?,
                "source_name": r.get::<_, String>(2)?,
                "batch_id": r.get::<_, String>(3)?,
                "conflict_label": r.get::<_, Option<String>>(4)?,
                "created_at": r.get::<_, String>(5)?,
            }))
        }) {
            items = rows.flatten().collect();
        }
    }
    let total = items.len();
    serde_json::json!({ "pending": items, "total": total })
}

/// 点选外部记忆文件（txt/json/md），不让用户手输路径。
#[tauri::command]
pub async fn cmd_pick_memory_import_source(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择以前的 AI 导出的记忆文件")
            .add_filter("记忆文件", &["txt", "json", "md"])
            .blocking_pick_file()
            .and_then(|path| path.into_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

/// 导入外部记忆：只进「等你点头」待确认区，不直接进本体。
/// path 与 text 二选一（text 是粘贴次选）。
#[tauri::command]
pub async fn cmd_import_external_memory_preview(
    app: AppHandle,
    path: Option<String>,
    text: Option<String>,
) -> Result<serde_json::Value, String> {
    let (raw, source_name) = if let Some(path) = path.filter(|p| !p.trim().is_empty()) {
        let metadata =
            std::fs::metadata(&path).map_err(|_| "这个文件读不出来，换一个再试。".to_string())?;
        if metadata.len() > 10 * 1024 * 1024 {
            return Err("这个文件太大了（超过 10MB），不像记忆导出文件。".into());
        }
        let raw = std::fs::read_to_string(&path).map_err(|_| {
            "这个文件读不出来，可能是二进制文件。换一个文本或 JSON 文件再试。".to_string()
        })?;
        let name = std::path::Path::new(&path)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "以前用的 AI".into());
        (raw, name)
    } else if let Some(text) = text.filter(|t| !t.trim().is_empty()) {
        (text, "粘贴的内容".to_string())
    } else {
        return Err("先选一个文件，或粘贴要搬的记忆。".into());
    };
    let (labels, truncated) = parse_external_memory_text(&raw)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mut result = stage_pending_memory_imports(&db, &labels, &source_name)?;
    result["truncated"] = serde_json::json!(truncated);
    result["source_name"] = serde_json::json!(source_name);
    Ok(result)
}

#[tauri::command]
pub async fn cmd_list_pending_memory_imports(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    Ok(list_pending_memory_imports(&db))
}

/// 确认/拒绝待确认记忆，可批量。确认才进本体；冲突条目确认=以搬来的
/// 为准更新已有那条（用户二选一的结果），拒绝=保留已有、丢弃搬来的。
pub fn resolve_pending_memory(
    db: &Connection,
    ids: &[String],
    accept: bool,
) -> Result<serde_json::Value, String> {
    ensure_tables(db);
    let now = chrono::Utc::now().to_rfc3339();
    let (mut accepted, mut rejected, mut merged) = (0usize, 0usize, 0usize);
    for id in ids {
        let row: Option<(String, String, String, Option<String>)> = db
            .query_row(
                "SELECT label,source_name,space,conflict_node_id
                 FROM pending_memory_imports WHERE id=?1 AND status='pending'",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .ok();
        let Some((label, source_name, space, conflict_node_id)) = row else {
            continue;
        };
        if accept {
            if let Some(existing_id) = conflict_node_id {
                // 二选一选了搬来的：更新已有条目，来源与确认时间如实记。
                let props_raw: String = db
                    .query_row(
                        "SELECT props FROM ontology_nodes WHERE id=?1",
                        [&existing_id],
                        |r| r.get(0),
                    )
                    .unwrap_or_else(|_| "{}".into());
                let mut props: serde_json::Value =
                    serde_json::from_str(&props_raw).unwrap_or_else(|_| serde_json::json!({}));
                if !props.is_object() {
                    props = serde_json::json!({});
                }
                if let Some(object) = props.as_object_mut() {
                    object.insert(
                        "source_label".into(),
                        serde_json::json!(format!("import:{source_name}")),
                    );
                    object.insert("last_confirmed_at".into(), serde_json::json!(now));
                    object.insert("reviewed_at".into(), serde_json::json!(now));
                    object.insert("review_status".into(), serde_json::json!("confirmed"));
                }
                db.execute(
                    "UPDATE ontology_nodes SET label=?1,props=?2,ts=?3 WHERE id=?4",
                    rusqlite::params![label, props.to_string(), now, existing_id],
                )
                .map_err(|e| e.to_string())?;
                merged += 1;
                audit(
                    db,
                    "memory_import_accepted",
                    &format!("merged_into={existing_id}; label={label}"),
                );
            } else {
                let props = serde_json::json!({
                    "space": space,
                    "source": "import",
                    "source_label": format!("import:{source_name}"),
                    "review_status": "confirmed",
                    "confidence": 1.0,
                    "last_confirmed_at": now,
                    "reviewed_at": now,
                });
                db.execute(
                    "INSERT INTO ontology_nodes(id,kind,label,props,space,ts) VALUES(?1,'fact',?2,?3,?4,?5)",
                    rusqlite::params![
                        uuid::Uuid::new_v4().to_string(),
                        label,
                        props.to_string(),
                        space,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
                accepted += 1;
                audit(
                    db,
                    "memory_import_accepted",
                    &format!("label={label}; source={source_name}"),
                );
            }
        } else {
            rejected += 1;
            audit(
                db,
                "memory_import_rejected",
                &format!("label={label}; source={source_name}"),
            );
        }
        db.execute("DELETE FROM pending_memory_imports WHERE id=?1", [id])
            .map_err(|e| e.to_string())?;
    }
    Ok(serde_json::json!({
        "accepted": accepted,
        "merged": merged,
        "rejected": rejected,
    }))
}

#[tauri::command]
pub async fn cmd_resolve_pending_memory(
    app: AppHandle,
    ids: Vec<String>,
    accept: bool,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    resolve_pending_memory(&db, &ids, accept)
}

// ── P0-3 权限时长三档 ────────────────────────────────────────────────────

fn scope_rank(scope: &str) -> Option<i64> {
    match scope {
        "read_only" => Some(1),
        "workspace" => Some(2),
        "full_access" => Some(3),
        _ => None,
    }
}

fn task_is_terminal(db: &Connection, task_id: &str) -> bool {
    match db.query_row("SELECT status FROM tasks WHERE id=?1", [task_id], |r| {
        r.get::<_, String>(0)
    }) {
        Ok(status) => matches!(
            status.as_str(),
            "done" | "failed" | "cancelled" | "completed"
        ),
        Err(_) => true, // 任务不存在 = 授权失效，默认拒绝
    }
}

/// 到期/任务结束自动失效并留痕。查不到有效授权一律拒绝（默认拒绝）。
pub fn sweep_access_grants(db: &Connection, now: chrono::DateTime<chrono::Utc>) {
    ensure_tables(db);
    let now_s = now.to_rfc3339();
    let _ = db.execute(
        "UPDATE access_grants SET status='expired'
         WHERE status='active' AND expires_at IS NOT NULL AND expires_at < ?1",
        [&now_s],
    );
    // 任务档：任务结束（或已不存在）即失效。
    let task_grants: Vec<(String, Option<String>)> = db
        .prepare(
            "SELECT id,task_id FROM access_grants WHERE status='active' AND duration_tier='task'",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    for (id, task_id) in task_grants {
        let expired = match task_id.as_deref() {
            Some(t) if !t.is_empty() => task_is_terminal(db, t),
            _ => true,
        };
        if expired {
            let _ = db.execute(
                "UPDATE access_grants SET status='expired' WHERE id=?1 AND status='active'",
                [&id],
            );
        }
    }
}

/// 以前就开着的外部助手（CLI 适配器）本来就能动：给它们补一条长期授权
/// 并在清单里明示，用户随时可收回。已收回过的不再自动补（收回说了算）。
pub fn seed_existing_adapter_grants(db: &Connection) {
    ensure_tables(db);
    let has_adapters: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='cli_adapters'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if has_adapters == 0 {
        return;
    }
    let adapters: Vec<(String, String, String)> = db
        .prepare(
            "SELECT id,name,permission_tier FROM cli_adapters
             WHERE enabled=1 AND COALESCE(disabled,0)=0",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    for (id, name, tier) in adapters {
        let grantee = format!("cli_adapter:{id}");
        let existing: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM access_grants WHERE grantee=?1",
                [&grantee],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if existing > 0 {
            continue;
        }
        let _ = db.execute(
            "INSERT INTO access_grants(id,grantee,grantee_label,scope,duration_tier,status,created_at)
             VALUES(?1,?2,?3,?4,'longterm','active',?5)",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                grantee,
                name,
                if scope_rank(&tier).is_some() { tier } else { "read_only".into() },
                chrono::Utc::now().to_rfc3339()
            ],
        );
    }
}

pub fn create_access_grant(
    db: &Connection,
    grantee: &str,
    grantee_label: &str,
    scope: &str,
    duration_tier: &str,
    task_id: Option<&str>,
    confirmed_longterm: bool,
) -> Result<serde_json::Value, String> {
    ensure_tables(db);
    if grantee.trim().is_empty() {
        return Err("没说清给谁授权。".into());
    }
    if scope_rank(scope).is_none() {
        return Err("授权范围不对。".into());
    }
    let now = chrono::Utc::now();
    let (task_id, expires_at) = match duration_tier {
        // 只这一次：用完即失效；一直不用，24 小时后也自动失效。
        "once" => (None, Some((now + chrono::Duration::hours(24)).to_rfc3339())),
        "task" => {
            let task_id = task_id
                .filter(|t| !t.trim().is_empty())
                .ok_or("选「这个任务里可以」要先选一个任务，任务结束授权自动失效。")?;
            if task_is_terminal(db, task_id) {
                return Err("这个任务已经结束了，换一个任务或换一档授权。".into());
            }
            (Some(task_id.to_string()), None)
        }
        "longterm" => {
            if !confirmed_longterm {
                return Err("长期授权要再确认一次：以后它每次都能动，不再问你。".into());
            }
            (None, None)
        }
        _ => return Err("授权时长不对，只能选只这一次、这个任务里可以、长期可以。".into()),
    };
    let id = uuid::Uuid::new_v4().to_string();
    let label = if grantee_label.trim().is_empty() {
        grantee
    } else {
        grantee_label.trim()
    };
    db.execute(
        "INSERT INTO access_grants(id,grantee,grantee_label,scope,duration_tier,task_id,status,created_at,expires_at)
         VALUES(?1,?2,?3,?4,?5,?6,'active',?7,?8)",
        rusqlite::params![
            id,
            grantee.trim(),
            label,
            scope,
            duration_tier,
            task_id,
            now.to_rfc3339(),
            expires_at
        ],
    )
    .map_err(|e| e.to_string())?;
    audit(
        db,
        "access_grant_created",
        &format!("grantee={grantee}; scope={scope}; tier={duration_tier}"),
    );
    Ok(serde_json::json!({ "id": id }))
}

/// 查有效授权。consume=true 时「只这一次」用掉即失效。
/// 返回 Ok(Some(grant_id)) 放行，Ok(None) 拒绝（默认拒绝）。
pub fn check_access(
    db: &Connection,
    grantee: &str,
    scope: &str,
    task_id: Option<&str>,
    consume: bool,
) -> Result<Option<String>, String> {
    ensure_tables(db);
    sweep_access_grants(db, chrono::Utc::now());
    let need = scope_rank(scope).ok_or("授权范围不对。")?;
    let mut stmt = db
        .prepare(
            "SELECT id,scope,duration_tier,task_id FROM access_grants
             WHERE grantee=?1 AND status='active'
             ORDER BY CASE duration_tier WHEN 'once' THEN 0 WHEN 'task' THEN 1 ELSE 2 END,
                      created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows: Vec<(String, String, String, Option<String>)> = stmt
        .query_map([grantee], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();
    for (id, grant_scope, tier, grant_task) in rows {
        if scope_rank(&grant_scope).unwrap_or(0) < need {
            continue; // 范围不够，不放行
        }
        if tier == "task" {
            if let Some(want) = task_id {
                if grant_task.as_deref() != Some(want) {
                    continue;
                }
            }
            // sweep 已把任务结束的置失效，这里剩下的任务都还活着。
        }
        if consume {
            let now = chrono::Utc::now().to_rfc3339();
            if tier == "once" {
                let n = db
                    .execute(
                        "UPDATE access_grants SET status='consumed',last_used_at=?1
                         WHERE id=?2 AND status='active'",
                        rusqlite::params![now, id],
                    )
                    .map_err(|e| e.to_string())?;
                if n == 0 {
                    continue; // 已被别人用掉，继续找下一条
                }
            } else {
                let _ = db.execute(
                    "UPDATE access_grants SET last_used_at=?1 WHERE id=?2",
                    rusqlite::params![now, id],
                );
            }
            audit(
                db,
                "access_grant_used",
                &format!("grantee={grantee}; tier={tier}"),
            );
        }
        return Ok(Some(id));
    }
    Ok(None)
}

/// 外部助手（CLI 适配器）执行前的授权闸门：没有有效授权就不许动。
/// consume=false 只查不耗（审批还没过时不能把「只这一次」先用掉）。
pub fn enforce_cli_adapter_grant(
    db: &Connection,
    adapter_id: &str,
    adapter_name: &str,
    tier: &str,
    consume: bool,
) -> Result<(), String> {
    seed_existing_adapter_grants(db);
    let grantee = format!("cli_adapter:{adapter_id}");
    match check_access(db, &grantee, tier, None, consume)? {
        Some(_) => Ok(()),
        None => {
            audit(
                db,
                "access_grant_denied",
                &format!("grantee={grantee}; scope={tier}"),
            );
            Err(format!(
                "「{adapter_name}」现在没有你的授权（可能已收回或已过期），这件事没做。去「谁能动你的东西」里重新给它授权。"
            ))
        }
    }
}

pub fn list_access_grants(db: &Connection) -> serde_json::Value {
    ensure_tables(db);
    seed_existing_adapter_grants(db);
    sweep_access_grants(db, chrono::Utc::now());
    let mut grants = Vec::new();
    if let Ok(mut stmt) = db.prepare(
        "SELECT id,grantee,grantee_label,scope,duration_tier,task_id,status,created_at,expires_at
         FROM access_grants
         ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC LIMIT 200",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "grantee": r.get::<_, String>(1)?,
                "grantee_label": r.get::<_, String>(2)?,
                "scope": r.get::<_, String>(3)?,
                "duration_tier": r.get::<_, String>(4)?,
                "task_id": r.get::<_, Option<String>>(5)?,
                "status": r.get::<_, String>(6)?,
                "created_at": r.get::<_, String>(7)?,
                "expires_at": r.get::<_, Option<String>>(8)?,
            }))
        }) {
            grants = rows.flatten().collect();
        }
    }
    serde_json::json!({ "grants": grants })
}

#[tauri::command]
pub async fn cmd_list_access_grants(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    Ok(list_access_grants(&db))
}

#[tauri::command]
pub async fn cmd_create_access_grant(
    app: AppHandle,
    grantee: String,
    grantee_label: String,
    scope: String,
    duration_tier: String,
    task_id: Option<String>,
    confirmed_longterm: bool,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    create_access_grant(
        &db,
        &grantee,
        &grantee_label,
        &scope,
        &duration_tier,
        task_id.as_deref(),
        confirmed_longterm,
    )
}

#[tauri::command]
pub async fn cmd_revoke_access_grant(
    app: AppHandle,
    id: String,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db);
    let n = db
        .execute(
            "UPDATE access_grants SET status='revoked',revoked_at=?1
             WHERE id=?2 AND status='active'",
            rusqlite::params![chrono::Utc::now().to_rfc3339(), id],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("这条授权已经不在了（可能已过期或已收回）。".into());
    }
    audit(&db, "access_grant_revoked", &format!("id={id}"));
    Ok(serde_json::json!({ "revoked": true }))
}

/// 外部调用方真正动手前查授权：「只这一次」查到即用掉。
#[tauri::command]
pub async fn cmd_check_access_grant(
    app: AppHandle,
    grantee: String,
    scope: String,
    task_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let allowed = check_access(&db, &grantee, &scope, task_id.as_deref(), true)?.is_some();
    if !allowed {
        audit(
            &db,
            "access_grant_denied",
            &format!("grantee={grantee}; scope={scope}"),
        );
    }
    Ok(serde_json::json!({ "allowed": allowed }))
}

// ── P0-3 本体整包：导出清单 / 导入预览 / 快照撤销 ────────────────────────

pub fn ontology_export_summary(db: &Connection) -> serde_json::Value {
    let count = |sql: &str| -> i64 { db.query_row(sql, [], |r| r.get(0)).unwrap_or(0) };
    serde_json::json!({
        "nodes": count("SELECT COUNT(*) FROM ontology_nodes"),
        "edges": count("SELECT COUNT(*) FROM ontology_edges"),
        "documents": count("SELECT COUNT(*) FROM indexed_documents"),
        "includes": ["助手记得的事", "它们之间的关系", "已索引的文件正文"],
        "excludes": ["密码和密钥", "通道配置", "模型 Key"],
    })
}

#[tauri::command]
pub async fn cmd_ontology_export_summary(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    Ok(ontology_export_summary(&db))
}

fn read_ontology_file(path: &str) -> Result<serde_json::Value, String> {
    let metadata =
        std::fs::metadata(path).map_err(|_| "这个文件读不出来，换一个再试。".to_string())?;
    if metadata.len() > 50 * 1024 * 1024 {
        return Err("本体文件超过 50MB 安全上限，没导入。".into());
    }
    let raw =
        std::fs::read_to_string(path).map_err(|_| "这个文件读不出来，换一个再试。".to_string())?;
    let value: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|_| "这个文件不是哥白尼的本体备份，读不出来。".to_string())?;
    if value.get("format").and_then(|v| v.as_str()) != Some("copernicus-ontology")
        || !matches!(
            value.get("version").and_then(|v| v.as_u64()),
            Some(1 | 2 | 3)
        )
    {
        return Err("这不是受支持的哥白尼本体备份文件。".into());
    }
    Ok(value)
}

/// 导入预览：只读解析，不落库。说清多少条、新增多少、会覆盖多少。
pub fn preview_ontology_import(
    db: &Connection,
    value: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let nodes = value
        .get("nodes")
        .and_then(|v| v.as_array())
        .ok_or("这个备份文件不完整（缺记忆列表），没导入。")?;
    let edges = value
        .get("edges")
        .and_then(|v| v.as_array())
        .ok_or("这个备份文件不完整（缺关系列表），没导入。")?;
    let documents = value
        .get("documents")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    let (mut new_nodes, mut overwrite_nodes, mut same_label) = (0usize, 0usize, 0usize);
    for node in nodes {
        let id = node.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let label = node.get("label").and_then(|v| v.as_str()).unwrap_or("");
        let exists: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if exists > 0 {
            overwrite_nodes += 1;
        } else {
            new_nodes += 1;
            let dup: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM ontology_nodes WHERE label=?1 AND id<>?2",
                    rusqlite::params![label, id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if dup > 0 {
                same_label += 1;
            }
        }
    }
    Ok(serde_json::json!({
        "version": value.get("version").and_then(|v| v.as_u64()),
        "nodes": nodes.len(),
        "edges": edges.len(),
        "documents": documents,
        "new_nodes": new_nodes,
        "overwrite_nodes": overwrite_nodes,
        "same_label_nodes": same_label,
        "exported_at": value.get("exported_at").and_then(|v| v.as_str()),
        "manifest": value.get("manifest").cloned().unwrap_or(serde_json::Value::Null),
    }))
}

#[tauri::command]
pub async fn cmd_preview_ontology_import(
    app: AppHandle,
    path: String,
) -> Result<serde_json::Value, String> {
    let value = read_ontology_file(&path)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    preview_ontology_import(&db, &value)
}

fn snapshot_path(db_path: &std::path::Path) -> std::path::PathBuf {
    db_path
        .parent()
        .map(|p| p.join("ontology-import-snapshot.json"))
        .unwrap_or_else(|| std::path::PathBuf::from("ontology-import-snapshot.json"))
}

fn write_setting(db: &Connection, key: &str, value: &str) {
    let _ = db.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        rusqlite::params![key, value],
    );
}

fn read_setting(db: &Connection, key: &str) -> Option<String> {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
        r.get::<_, String>(0)
    })
    .ok()
}

/// 导入本体（带撤销）：导入前自动在本机留一份导入前快照，只留最近一次。
#[tauri::command]
pub async fn cmd_import_ontology_with_undo(
    app: AppHandle,
    path: String,
) -> Result<serde_json::Value, String> {
    let value = read_ontology_file(&path)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let snap_path = snapshot_path(&daemon.db_path);
    let mut db = daemon.db.lock().unwrap();
    ensure_tables(&db);
    // 先快照再导入：快照写失败就不导入，绝不无撤销地覆盖。
    let snapshot = crate::brain::export_ontology_value(&db)?;
    let snapshot_json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    std::fs::write(&snap_path, &snapshot_json)
        .map_err(|_| "导入前备份没存下来，为安全起见这次没导入。".to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    write_setting(&db, "ontology_import_snapshot_at", &now);
    write_setting(
        &db,
        "ontology_import_snapshot_bytes",
        &snapshot_json.len().to_string(),
    );
    write_setting(&db, "ontology_import_snapshot_source", &path);
    audit(&db, "ontology_import_snapshot", &format!("source={path}"));
    let (node_count, edge_count) =
        crate::brain::import_ontology_value_marked(&mut db, &value, true)?;
    audit(
        &db,
        "ontology_imported",
        &format!("nodes={node_count}; edges={edge_count}; source={path}"),
    );
    Ok(serde_json::json!({
        "nodes": node_count,
        "edges": edge_count,
        "snapshot_at": now,
        "snapshot_bytes": snapshot_json.len(),
    }))
}

#[tauri::command]
pub async fn cmd_get_ontology_import_snapshot(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let snap_path = snapshot_path(&daemon.db_path);
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db);
    if !snap_path.exists() {
        return Ok(serde_json::json!({ "exists": false }));
    }
    Ok(serde_json::json!({
        "exists": true,
        "snapshot_at": read_setting(&db, "ontology_import_snapshot_at"),
        "snapshot_bytes": read_setting(&db, "ontology_import_snapshot_bytes")
            .and_then(|s| s.parse::<i64>().ok()),
        "source": read_setting(&db, "ontology_import_snapshot_source"),
    }))
}

/// 撤销这次导入：用导入前快照整体恢复本体（节点/关系/正文）。
/// 快照不含空间共享授权，恢复后清掉指向已不存在节点的授权行。
#[tauri::command]
pub async fn cmd_undo_last_ontology_import(
    app: AppHandle,
    confirmed: bool,
) -> Result<serde_json::Value, String> {
    if !confirmed {
        return Err("撤销导入要再确认一次：会回到导入前的样子，导入进来的内容会被去掉。".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let snap_path = snapshot_path(&daemon.db_path);
    let raw = std::fs::read_to_string(&snap_path)
        .map_err(|_| "没有可撤销的导入（导入前备份不在了）。".to_string())?;
    let snapshot: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|_| "导入前备份读不出来，没敢动你的本体。".to_string())?;
    let mut db = daemon.db.lock().unwrap();
    ensure_tables(&db);
    let (node_count, edge_count) = {
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM ontology_edges", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM ontology_nodes", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM indexed_documents", [])
            .map_err(|e| e.to_string())?;
        let counts = crate::brain::import_ontology_value_tx(&tx, &snapshot, false)?;
        let _ = tx.execute(
            "DELETE FROM ontology_space_grants
             WHERE node_id NOT IN (SELECT id FROM ontology_nodes)",
            [],
        );
        tx.commit().map_err(|e| e.to_string())?;
        counts
    };
    audit(
        &db,
        "ontology_import_undone",
        &format!("nodes={node_count}; edges={edge_count}"),
    );
    Ok(serde_json::json!({ "nodes": node_count, "edges": edge_count }))
}

#[tauri::command]
pub async fn cmd_delete_ontology_import_snapshot(
    app: AppHandle,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let snap_path = snapshot_path(&daemon.db_path);
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db);
    let _ = std::fs::remove_file(&snap_path);
    let _ = db.execute(
        "DELETE FROM settings WHERE key LIKE 'ontology_import_snapshot%'",
        [],
    );
    audit(&db, "ontology_import_snapshot_deleted", "");
    Ok(serde_json::json!({ "deleted": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE ontology_nodes(id TEXT PRIMARY KEY,kind TEXT NOT NULL,label TEXT NOT NULL,props TEXT NOT NULL DEFAULT '{}',space TEXT NOT NULL DEFAULT 'work',ts TEXT NOT NULL);
             CREATE TABLE ontology_edges(id TEXT PRIMARY KEY,source TEXT NOT NULL,relation TEXT NOT NULL,target TEXT NOT NULL,ts TEXT NOT NULL,confirmed INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE ontology_space_grants(node_id TEXT NOT NULL,to_space TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(node_id,to_space));
             CREATE TABLE indexed_documents(path TEXT PRIMARY KEY,content TEXT NOT NULL,indexed_at TEXT NOT NULL);
             CREATE TABLE audit_logs(id TEXT PRIMARY KEY,event TEXT NOT NULL,detail TEXT NOT NULL,risk TEXT NOT NULL,created_at TEXT NOT NULL);
             CREATE TABLE tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending');
             CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
             INSERT INTO settings(key,value) VALUES('workMode','work');",
        )
        .unwrap();
        ensure_tables(&db);
        db
    }

    fn insert_node(db: &Connection, id: &str, label: &str, props: serde_json::Value) {
        db.execute(
            "INSERT INTO ontology_nodes(id,kind,label,props,space,ts) VALUES(?1,'fact',?2,?3,'work','2026-01-01T00:00:00Z')",
            rusqlite::params![id, label, props.to_string()],
        )
        .unwrap();
    }

    #[test]
    fn freshness_three_tiers_and_unknown() {
        let now = parse_time("2026-12-22T00:00:00Z").unwrap();
        assert_eq!(
            freshness_tier(parse_time("2026-12-01T00:00:00Z"), now),
            "fresh"
        );
        assert_eq!(
            freshness_tier(parse_time("2026-10-01T00:00:00Z"), now),
            "aging"
        );
        assert_eq!(
            freshness_tier(parse_time("2026-01-01T00:00:00Z"), now),
            "stale"
        );
        assert_eq!(freshness_tier(None, now), "stale");
    }

    #[test]
    fn freshness_list_marks_unknown_not_fabricated() {
        let db = test_db();
        insert_node(
            &db,
            "a",
            "我住在朝阳",
            serde_json::json!({"source":"manual"}),
        );
        insert_node(
            &db,
            "b",
            "我喜欢咖啡",
            serde_json::json!({"source":"manual","last_confirmed_at":"2026-12-20T00:00:00Z"}),
        );
        let now = parse_time("2026-12-22T00:00:00Z").unwrap();
        let list = list_memory_freshness(&db, now);
        assert_eq!(list["stale_count"], 1);
        let a = list["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == "a")
            .unwrap();
        assert_eq!(a["confirmed_known"], false);
        assert_eq!(a["source_key"], "user_said");
        // 还对一键确认后变新鲜
        confirm_memory_fresh(&db, &["a".to_string()]).unwrap();
        let list = list_memory_freshness(&db, chrono::Utc::now());
        let a = list["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == "a")
            .unwrap();
        assert_eq!(a["tier"], "fresh");
    }

    #[test]
    fn parse_external_text_and_json() {
        let (labels, _) =
            parse_external_memory_text("- 我住在朝阳\n2. 我喜欢咖啡\n# 标题\n").unwrap();
        assert_eq!(labels, vec!["我住在朝阳", "我喜欢咖啡"]);
        let (labels, _) =
            parse_external_memory_text(r#"{"memories":[{"text":"我养了一只猫"},"我爱跑步"]}"#)
                .unwrap();
        assert_eq!(labels.len(), 2);
        assert!(parse_external_memory_text("  ").is_err());
        assert!(parse_external_memory_text("{}").is_err());
    }

    #[test]
    fn pending_import_review_before_store() {
        let db = test_db();
        insert_node(
            &db,
            "old",
            "我住在朝阳",
            serde_json::json!({"source":"manual"}),
        );
        let staged = stage_pending_memory_imports(
            &db,
            &["我住在海淀".to_string(), "我喜欢咖啡".to_string()],
            "旧AI",
        )
        .unwrap();
        assert_eq!(staged["conflict_count"], 1);
        // 未确认不进本体
        let count: i64 = db
            .query_row("SELECT COUNT(*) FROM ontology_nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let ids: Vec<String> = staged["pending"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].as_str().unwrap().to_string())
            .collect();
        let result = resolve_pending_memory(&db, &ids, true).unwrap();
        assert_eq!(result["merged"], 1);
        assert_eq!(result["accepted"], 1);
        let label: String = db
            .query_row("SELECT label FROM ontology_nodes WHERE id='old'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(label, "我住在海淀");
        assert_eq!(list_pending_memory_imports(&db)["total"], 0);
    }

    #[test]
    fn pending_import_reject_keeps_existing() {
        let db = test_db();
        insert_node(&db, "old", "我住在朝阳", serde_json::json!({}));
        let staged =
            stage_pending_memory_imports(&db, &["我住在海淀".to_string()], "旧AI").unwrap();
        let id = staged["pending"][0]["id"].as_str().unwrap().to_string();
        resolve_pending_memory(&db, &[id], false).unwrap();
        let label: String = db
            .query_row("SELECT label FROM ontology_nodes WHERE id='old'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(label, "我住在朝阳");
    }

    #[test]
    fn grants_once_task_longterm_and_default_deny() {
        let db = test_db();
        // 无授权默认拒绝
        assert!(check_access(&db, "cli_adapter:x", "read_only", None, true)
            .unwrap()
            .is_none());
        // 只这一次：用完即失效
        create_access_grant(&db, "cli_adapter:x", "X", "workspace", "once", None, false).unwrap();
        assert!(check_access(&db, "cli_adapter:x", "read_only", None, true)
            .unwrap()
            .is_some());
        assert!(check_access(&db, "cli_adapter:x", "read_only", None, true)
            .unwrap()
            .is_none());
        // 范围不够不放行
        create_access_grant(&db, "cli_adapter:x", "X", "read_only", "once", None, false).unwrap();
        assert!(
            check_access(&db, "cli_adapter:x", "full_access", None, true)
                .unwrap()
                .is_none()
        );
        // 长期必须二次确认
        assert!(create_access_grant(
            &db,
            "cli_adapter:x",
            "X",
            "read_only",
            "longterm",
            None,
            false
        )
        .is_err());
        create_access_grant(
            &db,
            "cli_adapter:x",
            "X",
            "read_only",
            "longterm",
            None,
            true,
        )
        .unwrap();
        assert!(check_access(&db, "cli_adapter:x", "read_only", None, true)
            .unwrap()
            .is_some());
        // 任务档：任务结束自动失效
        db.execute(
            "INSERT INTO tasks(id,title,status) VALUES('t1','活','running')",
            [],
        )
        .unwrap();
        create_access_grant(
            &db,
            "cli_adapter:y",
            "Y",
            "read_only",
            "task",
            Some("t1"),
            false,
        )
        .unwrap();
        assert!(
            check_access(&db, "cli_adapter:y", "read_only", Some("t1"), true)
                .unwrap()
                .is_some()
        );
        assert!(
            check_access(&db, "cli_adapter:y", "read_only", Some("other"), true)
                .unwrap()
                .is_none()
        );
        db.execute("UPDATE tasks SET status='done' WHERE id='t1'", [])
            .unwrap();
        assert!(
            check_access(&db, "cli_adapter:y", "read_only", Some("t1"), true)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn preview_counts_new_and_overwrite() {
        let db = test_db();
        insert_node(&db, "a", "旧记忆", serde_json::json!({}));
        let value = serde_json::json!({
            "format": "copernicus-ontology", "version": 3,
            "nodes": [
                {"id":"a","kind":"fact","label":"旧记忆新版"},
                {"id":"b","kind":"fact","label":"新记忆"}
            ],
            "edges": [], "documents": []
        });
        let preview = preview_ontology_import(&db, &value).unwrap();
        assert_eq!(preview["new_nodes"], 1);
        assert_eq!(preview["overwrite_nodes"], 1);
    }
}
