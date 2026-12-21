use tauri::{AppHandle, Manager};
#[tauri::command]
pub async fn cmd_update_ontology_memory(
    app: AppHandle,
    node_id: String,
    label: String,
) -> Result<(), String> {
    if label.trim().is_empty() {
        return Err("记忆不能为空".into());
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let n = db
        .execute(
            "UPDATE ontology_nodes SET label=?1,ts=?2 WHERE id=?3",
            rusqlite::params![label.trim(), chrono::Utc::now().to_rfc3339(), node_id],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("记忆不存在".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn cmd_delete_ontology_memory(app: AppHandle, node_id: String) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM ontology_edges WHERE source=?1 OR target=?1",
        [&node_id],
    )
    .map_err(|e| e.to_string())?;
    let n = tx
        .execute("DELETE FROM ontology_nodes WHERE id=?1", [&node_id])
        .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'ontology_memory_deleted',?2,'L1',?3)", rusqlite::params![uuid::Uuid::new_v4().to_string(), node_id, chrono::Utc::now().to_rfc3339()]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("记忆不存在".into());
    }
    Ok(())
}
