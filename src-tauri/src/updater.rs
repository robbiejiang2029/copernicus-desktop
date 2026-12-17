//! 热更新（Tauri Updater）命令层。
//!
//! 能力边界（哲学⑪）：检查与安装都走真实 Updater——端点不可达、签名不匹配、
//! 已是最新，全部如实返回原因；绝不冒充"已更新"。安装 Windows 包会退出当前
//! 进程并启动安装器（passive 模式），Mac 替换 .app 后自动重启。

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// 检查更新。无更新 / 检查失败都在结果里如实披露，不报错打断用户。
#[tauri::command]
pub async fn cmd_check_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current = app.package_info().version.to_string();
    let updater = match app.updater() {
        Ok(u) => u,
        Err(e) => {
            return Ok(UpdateCheckResult {
                available: false,
                current_version: current,
                version: None,
                notes: None,
                error: Some(format!("更新器不可用：{e}")),
            })
        }
    };
    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateCheckResult {
            available: true,
            current_version: current,
            version: Some(update.version.clone()),
            notes: update.body.clone(),
            error: None,
        }),
        Ok(None) => Ok(UpdateCheckResult {
            available: false,
            current_version: current,
            version: None,
            notes: None,
            error: None,
        }),
        Err(e) => Ok(UpdateCheckResult {
            available: false,
            current_version: current,
            version: None,
            notes: None,
            error: Some(format!("{e}")),
        }),
    }
}

/// 下载并安装更新。成功后应用会自行退出并重启；失败如实返回原因。
#[tauri::command]
pub async fn cmd_install_update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| format!("更新器不可用：{e}"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败：{e}"))?
        .ok_or("没有可安装的更新")?;
    update
        .download_and_install(
            |chunk, total| {
                let _ = (chunk, total); // 总量未知时不冒充百分比；安装器自显进度
            },
            || {},
        )
        .await
        .map_err(|e| format!("下载或安装更新失败：{e}"))?;
    Ok(())
}
