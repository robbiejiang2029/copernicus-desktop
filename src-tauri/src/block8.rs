// Block8 (1.0): 派活无终态修复 + 秘书真发送（飞书）。
// 诚实边界：发送只走用户已连接的飞书通道、草稿须先审阅 ready、
// 用户在界面二次确认后才调用；失败如实报错并写审计，绝不冒充已发送。
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 启动清扫：上次进程退出/崩溃遗留的 running 任务永远不会再有执行者，
/// 不清扫就会永久无终态。置 failed 并如实说明，可重新派活。
/// wait_approval 不动（等用户拍板是合法状态）。
pub fn sweep_orphan_running_tasks(db: &rusqlite::Connection) -> u32 {
    let now = chrono::Utc::now().to_rfc3339();
    let changed = db
        .execute(
            "UPDATE tasks SET status='failed',\
             result='应用重启时该任务仍在运行，已标记为中断。可重新派活。',updated_at=?1 \
             WHERE status='running'",
            rusqlite::params![now],
        )
        .unwrap_or(0);
    if changed > 0 {
        crate::daemon::write_audit(
            db,
            "orphan_tasks_swept",
            &format!("swept={changed}"),
            &crate::daemon::RiskLevel::L1,
        );
    }
    changed as u32
}

#[derive(Serialize)]
pub struct SecretarySendResult {
    pub draft_id: String,
    pub provider: String,
    pub message_id: Option<String>,
    pub sent_at: String,
}

/// 秘书真发送：审阅 ready 的草稿经已连接飞书通道发到指定群。
/// receive_id 为飞书 chat_id（界面从已同步群里点选，不让用户手输为默认路径）。
#[tauri::command]
pub async fn cmd_send_secretary_draft(
    app: AppHandle,
    draft_id: String,
    channel_id: String,
    receive_id: String,
) -> Result<SecretarySendResult, String> {
    if receive_id.trim().is_empty() {
        return Err("请先选择要发送到的群".into());
    }
    let (content, app_id, credential_ref) = {
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        let (content, state): (String, Option<String>) = db
            .query_row(
                "SELECT d.content, r.state FROM secretary_drafts d \
                 LEFT JOIN secretary_draft_reviews r ON r.draft_id=d.id WHERE d.id=?1",
                [&draft_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|_| "草稿不存在".to_string())?;
        if state.as_deref() == Some("sent") {
            return Err("这份草稿已经发送过，不重复发送".into());
        }
        if state.as_deref() != Some("ready") {
            return Err("草稿还没审阅通过，先点「审阅通过」再发送".into());
        }
        let (provider, account_id, credential_ref, enabled): (String, String, String, i64) = db
            .query_row(
                "SELECT provider,account_id,credential_ref,enabled FROM channel_configs WHERE id=?1",
                [&channel_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|_| "通道不存在，请先在连接器里连接飞书".to_string())?;
        if provider != "feishu" || enabled == 0 {
            return Err("目前真发送只支持已启用的飞书通道".into());
        }
        (content, account_id, credential_ref)
    };
    let secret = crate::router::load_provider_key(&credential_ref)
        .ok_or_else(|| "飞书凭证不存在，请在连接器里重新保存".to_string())?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let token: String = client
        .post("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal")
        .json(&serde_json::json!({"app_id": app_id, "app_secret": secret}))
        .send()
        .await
        .map_err(|e| format!("无法连接飞书：{e}"))?
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("飞书返回无法解析：{e}"))?
        .get("tenant_access_token")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| "飞书未返回租户凭证，请核对应用标识与密钥".to_string())?;
    let body: serde_json::Value = client
        .post("https://open.feishu.cn/open-apis/im/v1/messages")
        .query(&[("receive_id_type", "chat_id")])
        .bearer_auth(&token)
        .json(&serde_json::json!({
            "receive_id": receive_id.trim(),
            "msg_type": "text",
            "content": serde_json::json!({"text": content}).to_string(),
        }))
        .send()
        .await
        .map_err(|e| format!("发送失败：{e}"))?
        .json()
        .await
        .map_err(|e| format!("飞书返回无法解析：{e}"))?;
    if body.get("code").and_then(|v| v.as_i64()) != Some(0) {
        let msg = body
            .get("msg")
            .and_then(|v| v.as_str())
            .unwrap_or("未知错误");
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        crate::daemon::write_audit(
            &db,
            "secretary_send_failed",
            &format!("draft_id={draft_id}; {msg}"),
            &crate::daemon::RiskLevel::L2,
        );
        return Err(format!("飞书拒绝发送：{msg}"));
    }
    let message_id = body["data"]["message_id"].as_str().map(str::to_string);
    let sent_at = chrono::Utc::now().to_rfc3339();
    {
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        let _ = db.execute(
            "INSERT INTO secretary_draft_reviews(draft_id,state,reviewed_at) VALUES(?1,'sent',?2) \
             ON CONFLICT(draft_id) DO UPDATE SET state='sent',reviewed_at=excluded.reviewed_at",
            rusqlite::params![draft_id, sent_at],
        );
        crate::daemon::write_audit(
            &db,
            "secretary_sent",
            &format!(
                "draft_id={draft_id}; channel=feishu; message_id={}",
                message_id.as_deref().unwrap_or("-")
            ),
            &crate::daemon::RiskLevel::L2,
        );
    }
    Ok(SecretarySendResult {
        draft_id,
        provider: "feishu".into(),
        message_id,
        sent_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sweep_only_running() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE tasks(id TEXT,status TEXT,result TEXT,updated_at TEXT);
             CREATE TABLE audit_logs(id TEXT,event TEXT,detail TEXT,risk TEXT,created_at TEXT);
             INSERT INTO tasks VALUES('a','running',NULL,'t'),('b','wait_approval',NULL,'t'),('c','done','ok','t');",
        )
        .unwrap();
        assert_eq!(sweep_orphan_running_tasks(&db), 1);
        let status: String = db
            .query_row("SELECT status FROM tasks WHERE id='a'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "failed");
        let waiting: String = db
            .query_row("SELECT status FROM tasks WHERE id='b'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(waiting, "wait_approval");
    }
}
