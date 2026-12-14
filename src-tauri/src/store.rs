use tauri::AppHandle;

// Settings are stored in the SQLite db (settings table),
// not through tauri-plugin-store, to avoid API version drift.

pub fn get_string(handle: &AppHandle, key: &str) -> Option<String> {
    use tauri::Manager;
    let daemon = handle.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    crate::daemon::db_get(&db, key)
}

pub fn set_string(handle: &AppHandle, key: &str, value: &str) -> Result<(), String> {
    use tauri::Manager;
    let daemon = handle.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    crate::daemon::db_set(&db, key, value);
    Ok(())
}
