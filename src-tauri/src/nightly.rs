//! 夜间整理（V3.0 路线图：接电、空闲、应用后台可运行时，复核授权、按变化更新
//! 正文、向量和关系，保存检查点——对应本体的重复对象清理与关系巡检）。
//!
//! 诚实边界（哲学⑪）：机器休眠或关机时 CPU 不工作，系统无法在休眠中运行。
//! 实际口径 = 应用运行中 + 机器醒着 + 用户配置的安静时段 + （Windows）系统空闲
//! 达标。错过的窗口在唤醒后的追赶窗口内补跑一次。所有动作写审计日志；
//! 对本体数据的修改（合并）只生成建议，应用与否由用户决定（哲学⑥：数据
//! 修改是副作用，需授权）。

use serde::Serialize;
use tauri::{AppHandle, Manager};

const LOOP_TICK_SECS: u64 = 600;
const CATCHUP_GRACE_MINS: i64 = 120;
const MAX_SUGGESTIONS_PER_RUN: usize = 20;

#[derive(Serialize, Clone)]
pub struct NightlyStatus {
    pub enabled: bool,
    pub start_hour: u32,
    pub end_hour: u32,
    pub idle_threshold_minutes: u64,
    pub idle_minutes_now: Option<u64>,
    pub in_window_now: bool,
    pub last_run_date: Option<String>,
    pub last_report: Option<String>,
    pub open_suggestions: u32,
}

#[derive(Serialize, Clone)]
pub struct NightlySuggestion {
    pub id: String,
    pub kind: String, // merge | stale_file
    pub node_id: String,
    pub label: String,
    pub target_label: Option<String>,
    pub detail: String,
    pub created_at: String,
}

#[derive(Serialize, Clone)]
pub struct NightlyReport {
    pub date: String,
    pub ran_at: String,
    pub triggered_by: String, // window | catchup | manual
    pub rescan_triggered: bool,
    pub semantic_triggered: bool,
    pub duplicates_found: usize,
    pub stale_evidence_found: usize,
    pub notes: Vec<String>,
}

// ── 纯函数（单测覆盖） ────────────────────────────────────────────

/// 安静时段判定，支持跨零点（如 23→7）与零点内（如 2→5）。
pub fn in_window(hour: u32, start: u32, end: u32) -> bool {
    if start == end {
        return false; // 零长度窗口视为未配置，不运行
    }
    if start < end {
        hour >= start && hour < end
    } else {
        hour >= start || hour < end
    }
}

/// 标签归一化：去首尾空白、全角空格转半角、内部连续空白折叠、统一小写。
pub fn normalize_label(s: &str) -> String {
    let lowered = s.replace('\u{3000}', " ").trim().to_lowercase();
    lowered.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 纯函数：失效证据检测。输入 (edge_id, 目标对象 id, 证据文件路径) 与
/// 存在性检查函数，返回文件已不存在的 (target, path, [edge_ids]) 分组。
/// 同一文件的多条证据边合并为一组，应用时一次清理。
pub fn detect_stale_evidence(
    edges: &[(String, String, String)], // (edge_id, target_node_id, file_path)
    exists: &dyn Fn(&str) -> bool,
) -> Vec<(String, String, Vec<String>)> {
    let mut stale: std::collections::BTreeMap<(String, String), Vec<String>> =
        std::collections::BTreeMap::new();
    for (edge_id, target, path) in edges {
        if path.is_empty() || exists(path) {
            continue;
        }
        stale
            .entry((target.clone(), path.clone()))
            .or_default()
            .push(edge_id.clone());
    }
    stale
        .into_iter()
        .map(|((target, path), mut edge_ids)| {
            edge_ids.sort();
            (target, path, edge_ids)
        })
        .collect()
}

// ── 空闲判定 ─────────────────────────────────────────────────────

/// Windows：GetLastInputInfo 取系统最后一次输入距今的毫秒数。
/// 非 Windows 平台返回 None（只用安静时段判定，状态页如实标注）。
pub fn system_idle_minutes() -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::SystemInformation::GetTickCount64;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        unsafe {
            let mut info = LASTINPUTINFO {
                cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
                dwTime: 0,
            };
            if GetLastInputInfo(&mut info) == 0 {
                return None;
            }
            let idle_ms = GetTickCount64().saturating_sub(info.dwTime as u64);
            Some(idle_ms / 60_000)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

// ── 配置与持久化 ─────────────────────────────────────────────────

fn with_db<T>(
    app: &AppHandle,
    f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    f(&db)
}

fn with_db_mut<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    f(&mut db)
}

fn read_setting(db: &rusqlite::Connection, key: &str) -> Option<String> {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
        r.get(0)
    })
    .ok()
}

fn write_setting(db: &rusqlite::Connection, key: &str, value: &str) {
    let _ = db.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, value],
    );
}

fn today_local() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

// ── 本体优化（建议制） ───────────────────────────────────────────

/// 纯函数：按 (kind, 归一化 label) 分组，返回需要合并的重复组。
/// 每组输出一条建议：第一项为目标，其余为来源。
pub fn detect_duplicate_groups(
    nodes: &[(String, String, String)], // (id, kind, label)
) -> Vec<(String, String, Vec<String>)> {
    // (kind, normalized_label, [ids])
    let mut groups: std::collections::BTreeMap<(String, String), Vec<String>> =
        std::collections::BTreeMap::new();
    for (id, kind, label) in nodes {
        let key = (kind.clone(), normalize_label(label));
        if key.1.is_empty() {
            continue;
        }
        groups.entry(key).or_default().push(id.clone());
    }
    groups
        .into_iter()
        .filter(|(_, ids)| ids.len() > 1)
        .map(|((kind, norm), ids)| (kind, norm, ids))
        .collect()
}

fn ensure_tables(db: &rusqlite::Connection) {
    let _ = db.execute_batch(
        "CREATE TABLE IF NOT EXISTS nightly_suggestions (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            node_id TEXT NOT NULL,
            label TEXT NOT NULL,
            target_label TEXT,
            detail TEXT NOT NULL DEFAULT '',
            space TEXT NOT NULL DEFAULT 'work',
            created_at TEXT NOT NULL,
            resolved INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS nightly_suggestions_open
            ON nightly_suggestions(space, resolved);
        CREATE TABLE IF NOT EXISTS nightly_kind_dismissals (
            kind TEXT NOT NULL,
            space TEXT NOT NULL,
            dismissed_at TEXT NOT NULL,
            PRIMARY KEY(kind,space)
        );
        CREATE TABLE IF NOT EXISTS ontology_evidence_removals (
            id TEXT PRIMARY KEY,
            target_id TEXT NOT NULL,
            path TEXT NOT NULL,
            snapshot TEXT NOT NULL,
            removed_at TEXT NOT NULL,
            undone_at TEXT
        );
        CREATE INDEX IF NOT EXISTS evidence_removals_target
            ON ontology_evidence_removals(target_id, undone_at);",
    );
    // 旧库迁移：建议表补 evidence_path 列（失效文件路径，应用建议时定位证据边）。
    let _ = db.execute(
        "ALTER TABLE nightly_suggestions ADD COLUMN evidence_path TEXT",
        [],
    );
}

fn scan_duplicates(db: &rusqlite::Connection, space: &str) -> Result<usize, String> {
    ensure_tables(db);
    let mut stmt = db
        .prepare("SELECT id,kind,label FROM ontology_nodes WHERE space=?1")
        .map_err(|e| e.to_string())?;
    let nodes: Vec<(String, String, String)> = stmt
        .query_map([space], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    let groups = detect_duplicate_groups(&nodes);
    let mut inserted = 0usize;
    for (kind, _norm, ids) in groups.iter().take(MAX_SUGGESTIONS_PER_RUN) {
        // 每组建议一次合并：来源=第二个 id，目标=第一个 id 的原 label。
        let (Some(target_id), Some(source_id)) = (ids.first(), ids.get(1)) else {
            continue;
        };
        let target_label: String = db
            .query_row(
                "SELECT label FROM ontology_nodes WHERE id=?1",
                [target_id],
                |r| r.get(0),
            )
            .unwrap_or_default();
        let source_label: String = db
            .query_row(
                "SELECT label FROM ontology_nodes WHERE id=?1",
                [source_id],
                |r| r.get(0),
            )
            .unwrap_or_default();
        // 同一来源只建一条未解决建议，避免每夜重复刷屏。
        let dup: bool = db
            .query_row(
                "SELECT COUNT(*) FROM nightly_suggestions WHERE node_id=?1 AND kind='merge' AND resolved=0",
                [source_id],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)
            > 0;
        if dup {
            continue;
        }
        let id = format!("ns-{}-{}", chrono::Utc::now().timestamp_millis(), source_id);
        let _ = db.execute(
            "INSERT INTO nightly_suggestions(id,kind,node_id,label,target_label,detail,space,created_at,resolved)
             VALUES(?1,'merge',?2,?3,?4,?5,?6,?7,0)",
            rusqlite::params![
                id,
                source_id,
                source_label,
                target_label,
                format!("与「{target_label}」疑似同一{}，合并后关系与授权迁移、可撤销", kind_label(&kind)),
                space,
                chrono::Utc::now().to_rfc3339(),
            ],
        );
        inserted += 1;
    }
    Ok(inserted)
}

fn kind_label(kind: &str) -> &'static str {
    match kind {
        "person" => "人物",
        "org" => "组织",
        "project" => "项目",
        "event" => "事件",
        "promise" => "承诺",
        "document" => "文档",
        "money" => "金额",
        _ => "对象",
    }
}

/// 失效证据检测：本空间所有 mentions 证据边（文档/表格 → 对象），
/// 检查证据文件是否仍存在（移动/删除都会命中）。建议制入库，不直接改数据。
fn scan_stale_evidence(db: &rusqlite::Connection, space: &str) -> Result<usize, String> {
    let mut stmt = db
        .prepare(
            "SELECT edge.id, edge.target, json_extract(source.props,'$.path')
             FROM ontology_edges edge
             JOIN ontology_nodes source ON source.id=edge.source AND source.kind IN ('document','spreadsheet')
             JOIN ontology_nodes target ON target.id=edge.target
             WHERE edge.relation='mentions' AND target.space=?1 AND source.space=?1",
        )
        .map_err(|e| e.to_string())?;
    let edges: Vec<(String, String, String)> = stmt
        .query_map([space], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    let groups = detect_stale_evidence(&edges, &|p: &str| std::fs::metadata(p).is_ok());
    let mut inserted = 0usize;
    for (target_id, path, _edge_ids) in groups.iter().take(MAX_SUGGESTIONS_PER_RUN) {
        let label: String = db
            .query_row(
                "SELECT label FROM ontology_nodes WHERE id=?1",
                [target_id],
                |r| r.get(0),
            )
            .unwrap_or_default();
        // 同一对象同一失效文件只建一条未解决建议，避免每夜重复刷屏。
        let dup: bool = db
            .query_row(
                "SELECT COUNT(*) FROM nightly_suggestions
                 WHERE node_id=?1 AND kind='stale_file' AND resolved=0 AND evidence_path=?2",
                rusqlite::params![target_id, path],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)
            > 0;
        if dup {
            continue;
        }
        let id = format!("ns-{}-{}", chrono::Utc::now().timestamp_millis(), target_id);
        let _ = db.execute(
            "INSERT INTO nightly_suggestions(id,kind,node_id,label,target_label,detail,space,created_at,resolved,evidence_path)
             VALUES(?1,'stale_file',?2,?3,NULL,?4,?5,?6,0,?7)",
            rusqlite::params![
                id,
                target_id,
                label,
                format!(
                    "对象「{label}」的证据文件已不存在（被移动或删除）：{path}。清理该证据后对象本身保留，可撤销。"
                ),
                space,
                chrono::Utc::now().to_rfc3339(),
                path,
            ],
        );
        inserted += 1;
    }
    Ok(inserted)
}

/// 应用失效证据建议：删除该对象上指向失效文件的证据边（快照留存，可撤销）。
/// 对象本身与其余证据保留（哲学⑥：最小副作用；对象是否删除走既有误识别排除）。
pub(crate) fn apply_stale_evidence(
    db: &mut rusqlite::Connection,
    node_id: &str,
    path: &str,
    space: &str,
) -> Result<String, String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (label, node_space): (String, String) = tx
        .query_row(
            "SELECT label,space FROM ontology_nodes WHERE id=?1",
            [node_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| "对象不存在".to_string())?;
    if node_space != space {
        return Err("对象不属于当前本体空间".into());
    }
    let mut stmt = tx
        .prepare(
            "SELECT edge.id, edge.source, edge.relation, edge.target, edge.ts, edge.confirmed
             FROM ontology_edges edge
             JOIN ontology_nodes source ON source.id=edge.source AND source.kind IN ('document','spreadsheet')
             WHERE edge.target=?1 AND edge.relation='mentions' AND json_extract(source.props,'$.path')=?2",
        )
        .map_err(|e| e.to_string())?;
    let rows: Vec<(String, String, String, String, String, i64)> = stmt
        .query_map(rusqlite::params![node_id, path], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);
    if rows.is_empty() {
        return Err("没有指向该文件的证据边（可能已被清理）".into());
    }
    let snapshot = serde_json::json!(rows
        .iter()
        .map(
            |(id, source, relation, target, ts, confirmed)| serde_json::json!({
                "id": id, "source": source, "relation": relation,
                "target": target, "ts": ts, "confirmed": confirmed,
            })
        )
        .collect::<Vec<_>>())
    .to_string();
    let removal_id = format!("er-{}", chrono::Utc::now().timestamp_millis());
    tx.execute(
        "INSERT INTO ontology_evidence_removals(id,target_id,path,snapshot,removed_at)
         VALUES(?1,?2,?3,?4,?5)",
        rusqlite::params![
            removal_id,
            node_id,
            path,
            snapshot,
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    for (edge_id, ..) in &rows {
        tx.execute("DELETE FROM ontology_edges WHERE id=?1", [edge_id])
            .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_stale_evidence_removed',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("node={node_id}; path={path}; edges={}", rows.len()),
            chrono::Utc::now().to_rfc3339(),
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!(
        "已清理对象「{label}」的 {} 条失效证据（对象保留，可撤销）",
        rows.len()
    ))
}

/// 撤销最近一次失效证据清理：按快照恢复边（两端节点仍在才恢复）。
pub(crate) fn undo_stale_evidence_removal(
    db: &mut rusqlite::Connection,
    target_id: &str,
    space: &str,
) -> Result<String, String> {
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let (removal_id, snapshot): (String, String) = tx
        .query_row(
            "SELECT r.id,r.snapshot FROM ontology_evidence_removals r
             JOIN ontology_nodes n ON n.id=r.target_id AND n.space=?2
             WHERE r.target_id=?1 AND r.undone_at IS NULL
             ORDER BY r.removed_at DESC LIMIT 1",
            rusqlite::params![target_id, space],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| "没有可撤销的证据清理".to_string())?;
    let edges: Vec<serde_json::Value> =
        serde_json::from_str(&snapshot).map_err(|e| e.to_string())?;
    let mut restored = 0usize;
    for edge in &edges {
        let (Some(eid), Some(source), Some(relation), Some(target), Some(ts)) = (
            edge.get("id").and_then(|v| v.as_str()),
            edge.get("source").and_then(|v| v.as_str()),
            edge.get("relation").and_then(|v| v.as_str()),
            edge.get("target").and_then(|v| v.as_str()),
            edge.get("ts").and_then(|v| v.as_str()),
        ) else {
            continue;
        };
        let confirmed = edge.get("confirmed").and_then(|v| v.as_i64()).unwrap_or(0);
        let endpoints: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM ontology_nodes WHERE id IN (?1,?2)",
                rusqlite::params![source, target],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if endpoints == 2 {
            tx.execute(
                "INSERT OR IGNORE INTO ontology_edges(id,source,relation,target,ts,confirmed) VALUES(?1,?2,?3,?4,?5,?6)",
                rusqlite::params![eid, source, relation, target, ts, confirmed],
            )
            .map_err(|e| e.to_string())?;
            restored += 1;
        }
    }
    tx.execute(
        "UPDATE ontology_evidence_removals SET undone_at=?1 WHERE id=?2",
        rusqlite::params![chrono::Utc::now().to_rfc3339(), removal_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_stale_evidence_undo',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("node={target_id}; removal={removal_id}; restored={restored}"),
            chrono::Utc::now().to_rfc3339(),
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!("已恢复 {restored} 条证据边"))
}

// ── 维护执行 ─────────────────────────────────────────────────────

async fn run_maintenance(app: &AppHandle, triggered_by: &str) -> Result<NightlyReport, String> {
    let space = with_db(app, |db| Ok(crate::brain::selected_ontology_space(db)))?;
    // 0) 离线源探针（V3.0 §五 移动盘离线/网络中断态）：重扫前逐个探测授权目录，
    //    不可达的如实记入报告与审计、本轮跳过该来源；可达来源照常增量重扫，
    //    上次有效记录保留不删（恢复在线后由断点续扫继续，不丢工作）。
    let roots: Vec<String> = with_db(app, |db| Ok(crate::daemon::list_indexed_root_paths(db)))?;
    let mut offline_roots: Vec<String> = Vec::new();
    let mut online_roots: Vec<String> = Vec::new();
    for path in &roots {
        if std::path::Path::new(path).exists() {
            online_roots.push(path.clone());
        } else {
            offline_roots.push(path.clone());
        }
    }
    if !offline_roots.is_empty() {
        with_db(app, |db| {
            crate::daemon::write_audit(
                db,
                "nightly_sources_offline",
                &format!(
                    "offline_count={}; roots={}",
                    offline_roots.len(),
                    offline_roots.join(" | ")
                ),
                &crate::daemon::RiskLevel::L1,
            );
            Ok(())
        })?;
    }
    // 1) 触发既有静默增量重扫与语义索引（两者自带防并发守卫；让出资源态开启——
    //    用户中途回来即停，剩余来源交还下个窗口/启动续跑）。
    crate::daemon::spawn_scheduled_rescan(app.clone(), 2, true);
    crate::semantic::spawn_semantic_autobuild(app.clone(), 5);

    // 2) 本体优化：重复对象检测（建议制）
    let duplicates = with_db(app, |db| scan_duplicates(db, &space))?;

    // 3) 失效证据检测：证据文件移动/删除后的证据链清理（建议制，可撤销）
    let stale_evidence = with_db(app, |db| scan_stale_evidence(db, &space))?;

    let mut notes = vec![format!("空间：{space}")];
    if !offline_roots.is_empty() {
        notes.push(format!(
            "来源暂不可达（离线/断开，本轮跳过）：{}",
            offline_roots.join("、")
        ));
    }

    let report = NightlyReport {
        date: today_local(),
        ran_at: chrono::Local::now().to_rfc3339(),
        triggered_by: triggered_by.to_string(),
        rescan_triggered: true,
        semantic_triggered: true,
        duplicates_found: duplicates,
        stale_evidence_found: stale_evidence,
        notes,
    };
    let report_json = serde_json::to_string(&report).map_err(|e| e.to_string())?;
    with_db(app, |db| {
        write_setting(db, "nightly_last_report", &report_json);
        write_setting(db, "nightly_last_run_date", &today_local());
        crate::daemon::write_audit(
            db,
            "nightly_maintenance_done",
            &format!(
                "trigger={triggered_by}; duplicates_suggested={duplicates}; stale_evidence={stale_evidence}; rescan=1; semantic=1"
            ),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })?;
    Ok(report)
}

/// 后台监控循环：每 10 分钟检查一次是否该整理。
pub fn spawn_nightly_monitor(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(LOOP_TICK_SECS)).await;
            let _ = tick(&app).await;
        }
    });
}

async fn tick(app: &AppHandle) -> Result<(), String> {
    let (enabled, start, end, idle_threshold, last_run_date) = with_db(app, |db| {
        ensure_tables(db);
        Ok((
            read_setting(db, "nightly_enabled")
                .map(|v| v == "1")
                .unwrap_or(true),
            read_setting(db, "nightly_start_hour")
                .and_then(|v| v.parse().ok())
                .unwrap_or(23u32),
            read_setting(db, "nightly_end_hour")
                .and_then(|v| v.parse().ok())
                .unwrap_or(7u32),
            read_setting(db, "nightly_idle_minutes")
                .and_then(|v| v.parse().ok())
                .unwrap_or(30u64),
            read_setting(db, "nightly_last_run_date"),
        ))
    })?;
    if !enabled || last_run_date.as_deref() == Some(&today_local()) {
        return Ok(());
    }
    let now = chrono::Local::now();
    let hour = now.format("%H").to_string().parse::<u32>().unwrap_or(25);
    let idle = system_idle_minutes();
    let idle_ok = idle.map(|m| m >= idle_threshold).unwrap_or(true);

    // 安静时段内且系统空闲 → 正常运行
    if in_window(hour, start, end) {
        if !idle_ok {
            return Ok(());
        }
        run_maintenance(app, "window").await?;
        return Ok(());
    }
    // 追赶：错过窗口（如整夜休眠），唤醒后在窗口结束后 2 小时内补跑一次
    if let Some(window_end) = now
        .date_naive()
        .and_hms_opt(end, 0, 0)
        .map(|t| t.and_local_timezone(chrono::Local).single())
        .flatten()
    {
        let since_end = now.signed_duration_since(window_end);
        let crossed_window = match (&last_run_date, start < end) {
            (None, _) => true,
            (Some(d), _) => d.as_str() != &now.format("%Y-%m-%d").to_string(),
        };
        if crossed_window
            && since_end.num_minutes() >= 0
            && since_end.num_minutes() <= CATCHUP_GRACE_MINS
        {
            run_maintenance(app, "catchup").await?;
        }
    }
    Ok(())
}

// ── 命令 ─────────────────────────────────────────────────────────

#[tauri::command]
pub async fn cmd_get_nightly_status(app: AppHandle) -> Result<NightlyStatus, String> {
    let (enabled, start, end, last_run_date, last_report, open_suggestions) =
        with_db(&app, |db| {
            ensure_tables(db);
            let space = crate::brain::selected_ontology_space(db);
            let count: u32 = db
                .query_row(
                    "SELECT COUNT(*) FROM nightly_suggestions WHERE space=?1 AND resolved=0",
                    [&space],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            Ok((
                read_setting(db, "nightly_enabled")
                    .map(|v| v == "1")
                    .unwrap_or(true),
                read_setting(db, "nightly_start_hour")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(23u32),
                read_setting(db, "nightly_end_hour")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(7u32),
                read_setting(db, "nightly_last_run_date"),
                read_setting(db, "nightly_last_report"),
                count,
            ))
        })?;
    let hour = chrono::Local::now()
        .format("%H")
        .to_string()
        .parse::<u32>()
        .unwrap_or(25);
    let in_window_now = in_window(hour, start, end);
    Ok(NightlyStatus {
        enabled,
        start_hour: start,
        end_hour: end,
        idle_threshold_minutes: 30,
        idle_minutes_now: system_idle_minutes(),
        in_window_now,
        last_run_date,
        last_report,
        open_suggestions,
    })
}

#[tauri::command]
pub async fn cmd_set_nightly_config(
    app: AppHandle,
    enabled: bool,
    startHour: u32,
    endHour: u32,
) -> Result<(), String> {
    if startHour > 23 || endHour > 23 || startHour == endHour {
        return Err("时段无效：开始与结束需在 0-23 且不相同".to_string());
    }
    with_db(&app, |db| {
        write_setting(db, "nightly_enabled", if enabled { "1" } else { "0" });
        write_setting(db, "nightly_start_hour", &startHour.to_string());
        write_setting(db, "nightly_end_hour", &endHour.to_string());
        crate::daemon::write_audit(
            db,
            "nightly_config_changed",
            &format!("enabled={enabled}; window={startHour:02}-{endHour:02}"),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })
}

#[tauri::command]
pub async fn cmd_run_nightly_now(app: AppHandle) -> Result<NightlyReport, String> {
    let report = run_maintenance(&app, "manual").await?;
    Ok(report)
}

#[tauri::command]
pub async fn cmd_list_nightly_suggestions(
    app: AppHandle,
) -> Result<Vec<NightlySuggestion>, String> {
    with_db(&app, |db| {
        ensure_tables(db);
        let space = crate::brain::selected_ontology_space(db);
        let mut stmt = db
            .prepare(
                "SELECT id,kind,node_id,label,target_label,detail,created_at FROM nightly_suggestions
                 WHERE space=?1 AND resolved=0
                   AND NOT EXISTS(SELECT 1 FROM nightly_kind_dismissals d
                                 WHERE d.kind=nightly_suggestions.kind AND d.space=nightly_suggestions.space)
                 ORDER BY created_at DESC LIMIT 50",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([&space], |r| {
                Ok(NightlySuggestion {
                    id: r.get(0)?,
                    kind: r.get(1)?,
                    node_id: r.get(2)?,
                    label: r.get(3)?,
                    target_label: r.get(4)?,
                    detail: r.get(5)?,
                    created_at: r.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        Ok(rows)
    })
}

#[tauri::command]
pub async fn cmd_resolve_nightly_suggestion(
    app: AppHandle,
    id: String,
    apply: bool,
) -> Result<String, String> {
    let (kind, node_id, target_label, evidence_path, space) = with_db(&app, |db| {
        db.query_row(
            "SELECT kind,node_id,COALESCE(target_label,''),COALESCE(evidence_path,''),space FROM nightly_suggestions WHERE id=?1 AND resolved=0",
            [&id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)),
        )
        .map_err(|_| "建议不存在或已处理".to_string())
    })?;
    let result = if apply {
        match kind.as_str() {
            "merge" => with_db_mut(&app, |db| {
                crate::brain::merge_ontology_node(db, &node_id, &target_label, &space)
                    .map(|_| format!("已合并到「{target_label}」（可撤销）"))
            }),
            "stale_file" => with_db_mut(&app, |db| {
                apply_stale_evidence(db, &node_id, &evidence_path, &space)
            }),
            other => Err(format!("暂不支持自动应用的建议类型：{other}")),
        }
    } else {
        Ok("已忽略".to_string())
    };
    with_db(&app, |db| {
        db.execute(
            "UPDATE nightly_suggestions SET resolved=1 WHERE id=?1",
            [&id],
        )
        .map_err(|e| e.to_string())?;
        crate::daemon::write_audit(
            db,
            "nightly_suggestion_resolved",
            &format!("id={id}; apply={apply}; kind={kind}; result={result:?}"),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })?;
    result
}

/// 撤销某对象最近一次失效证据清理（恢复被删除的证据边，审计留痕）。
#[tauri::command]
pub async fn cmd_undo_nightly_stale_evidence(
    app: AppHandle,
    nodeId: String,
) -> Result<String, String> {
    let space = with_db(&app, |db| Ok(crate::brain::selected_ontology_space(db)))?;
    let result = with_db_mut(&app, |db| undo_stale_evidence_removal(db, &nodeId, &space))?;
    with_db(&app, |db| {
        crate::daemon::write_audit(
            db,
            "nightly_stale_evidence_undo_requested",
            &format!("node={nodeId}; result={result:?}"),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_with_wrap() {
        assert!(in_window(23, 23, 7));
        assert!(in_window(2, 23, 7));
        assert!(!in_window(12, 23, 7));
        assert!(in_window(3, 2, 5));
        assert!(!in_window(5, 2, 5));
        assert!(!in_window(3, 4, 4)); // 零长度窗口不运行
    }

    #[test]
    fn label_normalization() {
        assert_eq!(normalize_label("  张三 "), "张三");
        assert_eq!(normalize_label("星河　项目"), "星河 项目");
        assert_eq!(normalize_label("ABC"), "abc");
        assert_eq!(normalize_label("A  B"), "a b");
        assert_eq!(normalize_label("　"), "");
    }

    #[test]
    fn duplicate_detection() {
        let nodes = vec![
            ("a1".into(), "person".into(), "张三".into()),
            ("a2".into(), "person".into(), "张三 ".into()),
            ("a3".into(), "person".into(), "张三".into()),
            ("b1".into(), "project".into(), "星河项目".into()),
            ("c1".into(), "person".into(), "李四".into()),
        ];
        let groups = detect_duplicate_groups(&nodes);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].2.len(), 3); // a1/a2/a3 一组
        assert_eq!(groups[0].0, "person");
    }

    #[test]
    fn stale_evidence_detection() {
        let edges = vec![
            ("e1".into(), "t1".into(), "C:/a.docx".into()),
            ("e2".into(), "t2".into(), "C:/b.docx".into()),
            ("e3".into(), "t1".into(), "C:/a.docx".into()),
            ("e4".into(), "t3".into(), "C:/c.md".into()),
        ];
        // C:/a.docx 与 C:/b.docx 不存在 → 两组；e4 的文件存在 → 不命中
        let groups = detect_stale_evidence(&edges, &|p| p != "C:/a.docx" && p != "C:/b.docx");
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].0, "t1");
        assert_eq!(groups[0].1, "C:/a.docx");
        assert_eq!(groups[0].2, vec!["e1".to_string(), "e3".to_string()]);
        assert_eq!(groups[1].0, "t2");
        assert_eq!(groups[1].2, vec!["e2".to_string()]);
        // 全部存在 → 空结果
        let groups = detect_stale_evidence(&edges, &|_| true);
        assert!(groups.is_empty());
        // 空路径不参与检测
        let edges = vec![("e1".into(), "t1".into(), String::new())];
        let groups = detect_stale_evidence(&edges, &|_| false);
        assert!(groups.is_empty());
    }
}

// ── 关闭同类建议（早报交互闭环：用户可关闭某类建议，可恢复）────────────────

/// 关闭某类建议（kind+space）：open 建议全部关闭 + 记录关闭类别 + 审计。
#[tauri::command]
pub async fn cmd_dismiss_nightly_kind(
    app: AppHandle,
    kind: String,
    space: String,
) -> Result<String, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let (closed,) = with_db_mut(&app, |db| {
        ensure_tables(db);
        let closed = db
            .execute(
                "UPDATE nightly_suggestions SET resolved=1
             WHERE kind=?1 AND space=?2 AND resolved=0",
                rusqlite::params![kind, space],
            )
            .map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO nightly_kind_dismissals(kind,space,dismissed_at) VALUES(?1,?2,?3)
             ON CONFLICT(kind,space) DO UPDATE SET dismissed_at=?3",
            rusqlite::params![kind, space, now],
        )
        .map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'nightly_kind_dismissed',?2,'L1',?3)",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                format!("kind={kind}; space={space}; closed_open={closed}"),
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok((closed as u32,))
    })?;
    Ok(format!(
        "已关闭「{kind}」类建议（含 {closed} 条未处理项），可在设置页恢复"
    ))
}

/// 已关闭的建议类别清单（供设置页展示与恢复）。
#[tauri::command]
pub async fn cmd_list_dismissed_nightly_kinds(
    app: AppHandle,
) -> Result<Vec<serde_json::Value>, String> {
    with_db(&app, |db| {
        ensure_tables(db);
        let mut stmt = db
            .prepare("SELECT kind,space,dismissed_at FROM nightly_kind_dismissals ORDER BY dismissed_at DESC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "kind": r.get::<_, String>(0)?,
                    "space": r.get::<_, String>(1)?,
                    "dismissed_at": r.get::<_, String>(2)?,
                }))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    })
}

/// 恢复某类建议（撤销关闭）。
#[tauri::command]
pub async fn cmd_restore_nightly_kind(
    app: AppHandle,
    kind: String,
    space: String,
) -> Result<String, String> {
    with_db_mut(&app, |db| {
        ensure_tables(db);
        db.execute(
            "DELETE FROM nightly_kind_dismissals WHERE kind=?1 AND space=?2",
            rusqlite::params![kind, space],
        )
        .map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'nightly_kind_restored',?2,'L1',?3)",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                format!("kind={kind}; space={space}"),
                chrono::Utc::now().to_rfc3339()
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(format!("已恢复「{kind}」类建议"))
    })
}
