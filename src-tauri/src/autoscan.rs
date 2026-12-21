//! 连接器完整自动扫描（Issue #19）：能拿到的权限一次扫完，一次授权，一次理解。
//! 只读检测本机已知 Agent 工作区与常见文件夹中的日历/邮件文件存在性（只统计
//! 数量，不读内容）；扫到的日历/邮件文件夹由前端一次点选授权（复用
//! cmd_save_connector_config + cmd_test_connector_config），拿不到的才请用户授权。
use std::path::{Path, PathBuf};

const AGENT_DIRS: &[(&str, &str)] = &[
    (".workbuddy", "WorkBuddy"),
    (".claude", "Claude Code"),
    (".codex", "Codex"),
    (".cursor", "Cursor"),
    (".copernicus", "Copernicus"),
];
const COMMON_DIRS: &[&str] = &["Documents", "Downloads", "Desktop", "文档", "下载", "桌面"];

fn count_ext(dir: &Path, ext: &str, depth: usize) -> usize {
    if depth == 0 {
        return 0;
    }
    let mut n = 0;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                n += count_ext(&p, ext, depth - 1);
            } else if p
                .extension()
                .map(|x| x.to_string_lossy().eq_ignore_ascii_case(ext))
                .unwrap_or(false)
            {
                n += 1;
            }
            if n >= 10000 {
                break;
            }
        }
    }
    n
}

pub fn scan_home(home: &Path) -> serde_json::Value {
    let mut items = Vec::new();
    for (dir, name) in AGENT_DIRS {
        let p = home.join(dir);
        if p.is_dir() {
            items.push(serde_json::json!({"kind":"agent_workspace","name":name,
                "path":p.to_string_lossy(),"count":null,"needs_authorization":false,
                "note":"已自动检测到，清理与本体扫描会自动覆盖，无需授权"}));
        }
    }
    for dir in COMMON_DIRS {
        let p: PathBuf = home.join(dir);
        if !p.is_dir() {
            continue;
        }
        for (ext, kind, label) in [
            ("ics", "calendar_ics", "本机日历"),
            ("eml", "email_eml", "本机邮件"),
        ] {
            let n = count_ext(&p, ext, 2);
            if n > 0 {
                items.push(
                    serde_json::json!({"kind":kind,"name":format!("{label}（{dir}）"),
                    "path":p.to_string_lossy(),"count":n,"needs_authorization":true,
                    "note":"点一次授权即可连接，不用输入任何东西"}),
                );
            }
        }
    }
    serde_json::json!({"items":items,"scanned_at":chrono::Utc::now().to_rfc3339(),
        "honest_note":"只检测存在性与数量，未读取文件内容；授权后才同步"})
}

#[tauri::command]
pub async fn cmd_connector_autoscan() -> Result<serde_json::Value, String> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(PathBuf::from)
        .map_err(|_| "无法确定用户目录".to_string())?;
    Ok(scan_home(&home))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn autoscan_detects_agents_and_counts_without_reading() {
        let base = std::env::temp_dir().join(format!("cop-autoscan-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(base.join(".codex")).unwrap();
        std::fs::create_dir_all(base.join("Documents/cal")).unwrap();
        std::fs::write(base.join("Documents/cal/a.ics"), "BEGIN:VCALENDAR").unwrap();
        std::fs::write(base.join("Documents/b.eml"), "Subject: x").unwrap();
        let out = scan_home(&base);
        let items = out["items"].as_array().unwrap();
        assert!(items
            .iter()
            .any(|i| i["kind"] == "agent_workspace" && i["needs_authorization"] == false));
        assert!(items
            .iter()
            .any(|i| i["kind"] == "calendar_ics" && i["count"] == 1));
        assert!(items
            .iter()
            .any(|i| i["kind"] == "email_eml" && i["count"] == 1));
        let _ = std::fs::remove_dir_all(&base);
    }
}
