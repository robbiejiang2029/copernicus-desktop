// Block6 Orca P0 absorption around the ontology (issue #18):
// unified approval inbox, per-task isolated workspace, annotation acceptance,
// quota gauge, phone pairing port. No fake data: every number is read from DB.
use serde::Serialize;
use tauri::{AppHandle, Manager};

fn ensure_tables(db: &rusqlite::Connection) -> Result<(), String> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS task_workspaces(
            task_id TEXT PRIMARY KEY, path TEXT NOT NULL, created_at TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS task_annotations(
            id TEXT PRIMARY KEY, task_id TEXT NOT NULL, note TEXT NOT NULL,
            decision TEXT NOT NULL CHECK(decision IN ('accept','reject','comment')),
            created_at TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS pairing_codes(
            code TEXT PRIMARY KEY, expires_at TEXT NOT NULL,
            revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);",
    )
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct InboxItem {
    pub id: String,
    pub source: String,
    pub action: String,
    pub detail: String,
    pub risk: String,
    pub task_id: Option<String>,
    pub created_at: String,
    pub needs_double_confirm: bool,
    pub expires_at: Option<String>,
}

/// 统一审批箱：当前空间全部待拍板事项汇到一处（桌面/手机快捷回复同一入口）。
#[tauri::command]
pub async fn cmd_get_approval_inbox(app: AppHandle) -> Result<Vec<InboxItem>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    // 读审批箱前先清扫过期：没答应 = 不做，绝不默认同意。
    crate::daemon::sweep_expired_approvals(&db, &chrono::Utc::now());
    let space = crate::brain::selected_ontology_space(&db);
    let mut stmt = db
        .prepare("SELECT id,employee,action,detail,risk,task_id,created_at,expires_at FROM approvals WHERE resolved=0 AND space=?1 ORDER BY CASE risk WHEN 'L3' THEN 0 WHEN 'L2' THEN 1 ELSE 2 END, created_at ASC")
        .map_err(|e| e.to_string())?;
    let items = stmt
        .query_map([space], |r| {
            Ok(InboxItem {
                id: r.get(0)?,
                source: r.get(1)?,
                action: r.get(2)?,
                detail: r.get(3)?,
                risk: r.get::<_, String>(4)?.clone(),
                task_id: r.get(5)?,
                created_at: r.get(6)?,
                needs_double_confirm: r.get::<_, String>(4)? == "L3",
                expires_at: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(items)
}

fn sanitize(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// 任务隔离工作区：每任务独立目录，互不污染；清理时可整区回收（只建区，不自动删）。
#[tauri::command]
pub async fn cmd_ensure_task_workspace(app: AppHandle, task_id: String) -> Result<String, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let (title, base) = {
        let db = daemon.db.lock().unwrap();
        ensure_tables(&db)?;
        let space = crate::brain::selected_ontology_space(&db);
        let title: String = db
            .query_row(
                "SELECT title FROM tasks WHERE id=?1 AND space=?2",
                rusqlite::params![task_id, space],
                |r| r.get(0),
            )
            .map_err(|_| "任务不存在".to_string())?;
        let base = daemon
            .db_path
            .parent()
            .map(|d| d.to_path_buf())
            .ok_or("数据目录未知")?;
        (title, base)
    };
    let dir = base.join("task-workspaces").join(sanitize(&task_id));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let readme = dir.join("README.md");
    if !readme.exists() {
        std::fs::write(
            &readme,
            format!(
                "# 任务隔离工作区\n\n任务：{title}\n\n本任务的产物只放这里，与其他任务互不污染。\n"
            ),
        )
        .map_err(|e| e.to_string())?;
    }
    let path = dir.to_string_lossy().to_string();
    let db = daemon.db.lock().unwrap();
    db.execute(
        "INSERT INTO task_workspaces(task_id,path,created_at) VALUES(?1,?2,?3) ON CONFLICT(task_id) DO UPDATE SET path=?2",
        rusqlite::params![task_id, path, chrono::Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(path)
}

#[derive(Serialize)]
pub struct Annotation {
    pub id: String,
    pub task_id: String,
    pub note: String,
    pub decision: String,
    pub created_at: String,
}

/// 批注验收：成果页直接批注接受/打回，不来回截图；打回留痕进审计。
#[tauri::command]
pub async fn cmd_annotate_task(
    app: AppHandle,
    task_id: String,
    note: String,
    decision: String,
) -> Result<String, String> {
    if !["accept", "reject", "comment"].contains(&decision.as_str()) {
        return Err("批注类型无效".into());
    }
    if note.trim().is_empty() {
        return Err("批注不能为空".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    let space = crate::brain::selected_ontology_space(&db);
    let exists: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE id=?1 AND space=?2",
            rusqlite::params![task_id, space],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists == 0 {
        return Err("任务不存在".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    db.execute(
        "INSERT INTO task_annotations(id,task_id,note,decision,created_at) VALUES(?1,?2,?3,?4,?5)",
        rusqlite::params![id, task_id, note.trim(), decision, now],
    )
    .map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'task_annotated',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("task_id={task_id}; decision={decision}"), now],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub async fn cmd_list_task_annotations(
    app: AppHandle,
    task_id: String,
) -> Result<Vec<Annotation>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    let mut stmt = db
        .prepare("SELECT id,task_id,note,decision,created_at FROM task_annotations WHERE task_id=?1 ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;
    let items = stmt
        .query_map([task_id], |r| {
            Ok(Annotation {
                id: r.get(0)?,
                task_id: r.get(1)?,
                note: r.get(2)?,
                decision: r.get(3)?,
                created_at: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(items)
}

#[derive(Serialize)]
pub struct QuotaGauge {
    pub name: String,
    pub used: i64,
    pub limit: Option<i64>,
    pub percent: Option<i64>,
    pub warning: bool,
}

/// 额度油表：每个 Agent 已用/上限真实读库；无上限如实为空，不编数字。
#[tauri::command]
pub async fn cmd_get_quota_gauge(app: AppHandle) -> Result<Vec<QuotaGauge>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let mut stmt = db
        .prepare("SELECT name,budget_used,budget_calls FROM cli_adapters ORDER BY name")
        .map_err(|e| e.to_string())?;
    let items = stmt
        .query_map([], |r| {
            let used: i64 = r.get(1)?;
            let limit: Option<i64> = r.get(2)?;
            let percent = limit.filter(|l| *l > 0).map(|l| used * 100 / l);
            Ok(QuotaGauge {
                name: r.get(0)?,
                used,
                limit,
                percent,
                warning: percent.map(|p| p >= 80).unwrap_or(false),
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(items)
}

#[derive(Serialize)]
pub struct PairingStatus {
    pub active: bool,
    pub expires_at: Option<String>,
    pub note: String,
}

/// 手机扫码配对口：生成短时配对码（10 分钟、可吊销）。手机端未上线前只留口，不冒充已连。
#[tauri::command]
pub async fn cmd_create_pairing_code(app: AppHandle) -> Result<PairingStatus, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    db.execute("UPDATE pairing_codes SET revoked=1 WHERE revoked=0", [])
        .map_err(|e| e.to_string())?;
    let code = uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase();
    let expires = chrono::Utc::now() + chrono::Duration::minutes(10);
    db.execute(
        "INSERT INTO pairing_codes(code,expires_at,revoked,created_at) VALUES(?1,?2,0,?3)",
        rusqlite::params![code, expires.to_rfc3339(), chrono::Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(PairingStatus {
        active: true,
        expires_at: Some(expires.to_rfc3339()),
        note: format!("配对码 {code}，10 分钟内有效。手机端上线后扫码连本体，计算留本机。"),
    })
}

#[tauri::command]
pub async fn cmd_revoke_pairing_code(app: AppHandle) -> Result<PairingStatus, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    db.execute("UPDATE pairing_codes SET revoked=1 WHERE revoked=0", [])
        .map_err(|e| e.to_string())?;
    Ok(PairingStatus {
        active: false,
        expires_at: None,
        note: "配对码已吊销。".into(),
    })
}

#[tauri::command]
pub async fn cmd_get_pairing_status(app: AppHandle) -> Result<PairingStatus, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    let row: Option<String> = db
        .query_row(
            "SELECT expires_at FROM pairing_codes WHERE revoked=0 AND expires_at>?1 ORDER BY created_at DESC LIMIT 1",
            [chrono::Utc::now().to_rfc3339()],
            |r| r.get(0),
        )
        .ok();
    Ok(match row {
        Some(exp) => PairingStatus {
            active: true,
            expires_at: Some(exp),
            note: "有未过期配对码。".into(),
        },
        None => PairingStatus {
            active: false,
            expires_at: None,
            note: "暂无配对码，需要时生成。".into(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::sanitize;
    #[test]
    fn workspace_dir_sanitizes_task_id() {
        assert_eq!(sanitize("../etc/passwd"), "___etc_passwd");
        assert_eq!(sanitize("task-1_a"), "task-1_a");
    }
}
