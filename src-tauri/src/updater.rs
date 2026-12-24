//! 热更新（Tauri Updater）命令层。
//!
//! 能力边界（哲学⑪）：检查与安装都走真实 Updater——端点不可达、签名不匹配、
//! 已是最新，全部如实返回原因；绝不冒充"已更新"。安装 Windows 包会退出当前
//! 进程并启动安装器（passive 模式），Mac 替换 .app 后自动重启。
//!
//! 放量策略（成熟范式，见 update_rollout 模块头）：更新可用时按
//! latest.json 可选 rollout_percent 分批放量；未轮到的机器如实返回
//! 放量态（rollout_deferred），不冒充"已是最新"。放量只影响「是否主动
//! 提供」，cmd_install_update 不做放量拦截——门控修复路径不受影响。

use serde::Serialize;
use tauri::{AppHandle, Manager};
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
    /// 放量态：Some(放量百分比) = 更新已发布但本机桶位尚未轮到（不冒充已最新）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rollout_deferred: Option<u32>,
    /// 本机桶位 0–99（仅在服务器声明放量时返回，供前端如实展示）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rollout_bucket: Option<u32>,
}

/// 返回打包元数据里的应用版本（设置页脚用，前端不写死）。
/// 以 Cargo.toml/tauri.conf 打包信息为准，不估算、不冒充。
#[tauri::command]
pub fn cmd_get_app_version(app: AppHandle) -> Result<String, String> {
    Ok(app.package_info().version.to_string())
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
                rollout_deferred: None,
                rollout_bucket: None,
            })
        }
    };
    match updater.check().await {
        Ok(Some(update)) => {
            // 放量检查（成熟客户端 ④）：清单不可达/未声明/字段异常一律 fail-open 放行，
            // 不因网络抖动或服务器配置异常让用户错过更新。
            let mut rollout_deferred = None;
            let mut rollout_bucket = None;
            if let Ok(body) =
                crate::version_gate::fetch_manifest(crate::version_gate::GATE_ENDPOINTS).await
            {
                if let Ok(Some(percent)) = crate::update_rollout::extract_rollout_percent(&body) {
                    if let Ok(data_dir) = app.path().app_data_dir() {
                        if let Ok(id) = crate::update_rollout::get_or_create_install_id(&data_dir) {
                            let bucket = crate::update_rollout::rollout_bucket(&id);
                            rollout_bucket = Some(bucket);
                            if !crate::update_rollout::rollout_allows(bucket, percent) {
                                rollout_deferred = Some(percent);
                            }
                        }
                    }
                }
            }
            if let Some(percent) = rollout_deferred {
                // 未在放量批次内：写审计（L0，只记桶位与比例），如实返回放量态
                let daemon = app.state::<crate::daemon::Daemon>();
                let db = daemon.db.lock().unwrap();
                crate::daemon::write_audit(
                    &db,
                    "update_rollout_deferred",
                    &format!(
                        "bucket={}; rollout={}",
                        rollout_bucket.unwrap_or(0),
                        percent
                    ),
                    &crate::daemon::RiskLevel::L0,
                );
                return Ok(UpdateCheckResult {
                    available: false,
                    current_version: current,
                    version: Some(update.version.clone()),
                    notes: update.body.clone(),
                    error: None,
                    rollout_deferred: Some(percent),
                    rollout_bucket,
                });
            }
            Ok(UpdateCheckResult {
                available: true,
                current_version: current,
                version: Some(update.version.clone()),
                notes: update.body.clone(),
                error: None,
                rollout_deferred: None,
                rollout_bucket,
            })
        }
        Ok(None) => Ok(UpdateCheckResult {
            available: false,
            current_version: current,
            version: None,
            notes: None,
            error: None,
            rollout_deferred: None,
            rollout_bucket: None,
        }),
        Err(e) => Ok(UpdateCheckResult {
            available: false,
            current_version: current,
            version: None,
            notes: None,
            error: Some(format!("{e}")),
            rollout_deferred: None,
            rollout_bucket: None,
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
    // 用户明确点了安装：放行正常退出，否则防静默消失的 ExitRequested
    // 拦截会唤回窗口占住 exe，安装器替换不了文件。失败则收回放行。
    crate::allow_explicit_quit();
    let installed = update
        .download_and_install(
            |chunk, total| {
                let _ = (chunk, total); // 总量未知时不冒充百分比；安装器自显进度
            },
            || {},
        )
        .await;
    if let Err(e) = installed {
        crate::clear_explicit_quit();
        return Err(format!("下载或安装更新失败：{e}"));
    }
    // Windows 上安装器接管时进程已退出、走不到这里；Mac 等平台替换完成
    // 后必须主动重启，否则前端说「即将重启」而应用还跑着旧版。
    app.restart();
}
