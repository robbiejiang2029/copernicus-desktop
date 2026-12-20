//! 本机权限引导（0.5.0 阶段 2）。
//!
//! 安装/首次启动提供简洁的基础能力清单：逐项授权、可跳过，默认不扩大到整台电脑。
//! 本模块只定义能力目录与状态推导：纯函数、稳定键名（UI 负责本地化）、不触碰数据库。
//! 状态复用 `connection.rs` 的统一状态机；没有真实执行路径的能力（屏幕捕获）
//! 标记为 `unsupported_platform` 并拒绝授权，不提供假授权入口。

use crate::connection::{derive_state, ConnectionSignals, ConnectionState};

/// 基础能力目录中的一项。
pub struct PermissionCapability {
    /// 稳定能力标识，如 `local.desktop`。
    pub capability_id: &'static str,
    /// `folder` 本机文件夹、`automation` 命令行与自动化、`capture` 屏幕捕获。
    pub kind: &'static str,
    /// 标题稳定键，UI 负责本地化。
    pub title_key: &'static str,
    /// 能完成的任务稳定键。
    pub purpose_key: &'static str,
    /// 读写范围稳定键。
    pub scope_key: &'static str,
    /// 文件夹类能力相对于用户主目录的默认路径。
    pub default_relative_path: Option<&'static str>,
    /// 是否提供授权入口。没有真实执行路径的能力必须为 false。
    pub grantable: bool,
}

/// Windows 基础能力清单：桌面、文档、下载、用户选择的其他文件夹逐项授权；
/// 命令行与自动化、屏幕捕获单独授权。屏幕捕获当前没有执行路径，只列出并说明原因。
pub const CAPABILITIES: &[PermissionCapability] = &[
    PermissionCapability {
        capability_id: "local.desktop",
        kind: "folder",
        title_key: "桌面文件夹",
        purpose_key: "purpose_desktop",
        scope_key: "scope_folder",
        default_relative_path: Some("Desktop"),
        grantable: true,
    },
    PermissionCapability {
        capability_id: "local.documents",
        kind: "folder",
        title_key: "文档文件夹",
        purpose_key: "purpose_documents",
        scope_key: "scope_folder",
        default_relative_path: Some("Documents"),
        grantable: true,
    },
    PermissionCapability {
        capability_id: "local.downloads",
        kind: "folder",
        title_key: "下载文件夹",
        purpose_key: "purpose_downloads",
        scope_key: "scope_folder",
        default_relative_path: Some("Downloads"),
        grantable: true,
    },
    PermissionCapability {
        capability_id: "local.custom_folder",
        kind: "folder",
        title_key: "其他本地文件夹",
        purpose_key: "purpose_custom_folder",
        scope_key: "scope_folder",
        default_relative_path: None,
        grantable: true,
    },
    PermissionCapability {
        capability_id: "automation.command_line",
        kind: "automation",
        title_key: "命令行与自动化",
        purpose_key: "purpose_command_line",
        scope_key: "scope_command_line",
        default_relative_path: None,
        grantable: true,
    },
    PermissionCapability {
        capability_id: "capture.screen",
        kind: "capture",
        title_key: "屏幕捕获",
        purpose_key: "purpose_screen",
        scope_key: "scope_screen",
        default_relative_path: None,
        grantable: false,
    },
];

pub fn find_capability(capability_id: &str) -> Option<&'static PermissionCapability> {
    CAPABILITIES
        .iter()
        .find(|capability| capability.capability_id == capability_id)
}

/// 授权记录行（由调用方从数据库读出）。
/// folder 只在"其他本地文件夹"能力上有值：用户通过系统对话框真实选择的路径。
pub struct GrantRecord {
    pub decision: String,
    pub folder: Option<String>,
}

/// 面向用户的状态说明稳定键。
pub const DETAIL_GRANTED: &str = "detail_permission_granted";
pub const DETAIL_SKIPPED: &str = "detail_permission_skipped";
pub const DETAIL_REVOKED: &str = "detail_permission_revoked";
pub const DETAIL_FOLDER_MISSING: &str = "detail_permission_folder_missing";
pub const DETAIL_FOLDER_DENIED: &str = "detail_permission_folder_denied";
pub const DETAIL_NOT_GRANTABLE: &str = "detail_permission_not_grantable";
/// B10 未知值校验：授权位出现未知 decision 时如实标注，不静默当正常状态。
pub const DETAIL_UNKNOWN_DECISION: &str = "detail_permission_unknown_decision";

/// 文件夹能力的真实信号：授权后真实读盘得出，不做纯存在性推断。
/// `Readable` = read_dir 真实成功；`Denied` = 系统拒绝访问（macOS TCC 等）；
/// `Missing` = 路径不存在或未选择。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderSignal {
    Missing,
    Denied,
    Readable,
}

impl FolderSignal {
    /// 兼容旧存在性判断入口：真实读盘失败但路径存在时视为 Denied 而非 Missing。
    pub fn probe(path: &std::path::Path) -> FolderSignal {
        match std::fs::read_dir(path) {
            Ok(_) => FolderSignal::Readable,
            Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                FolderSignal::Denied
            }
            Err(_) => FolderSignal::Missing,
        }
    }
}

/// 从授权位与真实信号推导统一状态。
///
/// - 屏幕捕获等不可授权能力：`unsupported_platform`（无恢复动作，只说明原因）；
/// - 未决定：`connectable`（默认不授权）；
/// - 已授权但文件夹缺失/未选择：`connectable` + 缺失说明——只有点授权位不算已授权；
/// - 已授权但系统拒绝读取（macOS TCC 拒绝等）：`system_restricted` + 拒绝说明
///   （B10 生产路径：系统限制的唯一恢复动作是打开系统设置）——不冒充已连接；
/// - 已授权且真实可读：`connected`；
/// - 跳过/撤销：`disconnected`。
pub fn derive_capability_state(
    capability: &PermissionCapability,
    grant: Option<&GrantRecord>,
    folder_signal: FolderSignal,
) -> (ConnectionState, Option<&'static str>) {
    if !capability.grantable {
        return (
            ConnectionState::UnsupportedPlatform,
            Some(DETAIL_NOT_GRANTABLE),
        );
    }
    match grant.map(|record| record.decision.as_str()) {
        None | Some("") => (ConnectionState::Connectable, None),
        Some("granted") => {
            if capability.kind == "folder" {
                match folder_signal {
                    FolderSignal::Missing => {
                        (ConnectionState::Connectable, Some(DETAIL_FOLDER_MISSING))
                    }
                    FolderSignal::Denied => (
                        ConnectionState::SystemRestricted,
                        Some(DETAIL_FOLDER_DENIED),
                    ),
                    FolderSignal::Readable => (ConnectionState::Connected, Some(DETAIL_GRANTED)),
                }
            } else {
                (ConnectionState::Connected, Some(DETAIL_GRANTED))
            }
        }
        Some("skipped") => (ConnectionState::Disconnected, Some(DETAIL_SKIPPED)),
        Some("revoked") => (ConnectionState::Disconnected, Some(DETAIL_REVOKED)),
        Some(_) => (
            ConnectionState::TemporarilyFailed,
            Some(DETAIL_UNKNOWN_DECISION),
        ),
    }
}

/// 验证授权决定取值。
pub fn valid_decision(decision: &str) -> bool {
    matches!(decision, "granted" | "skipped" | "revoked")
}

#[allow(dead_code)]
fn signals_available_for_lint() -> bool {
    // 保持对 connection.rs 信号的引用，便于后续接入系统策略等真实信号。
    let signals = ConnectionSignals {
        platform_supported: true,
        ..Default::default()
    };
    matches!(derive_state(&signals), ConnectionState::NotDetected)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grant(decision: &str) -> GrantRecord {
        GrantRecord {
            decision: decision.to_string(),
            folder: None,
        }
    }

    #[test]
    fn ungrantable_capability_is_unsupported_without_action() {
        let screen = find_capability("capture.screen").unwrap();
        let (state, detail) =
            derive_capability_state(screen, Some(&grant("granted")), FolderSignal::Readable);
        assert_eq!(state, ConnectionState::UnsupportedPlatform);
        assert_eq!(detail, Some(DETAIL_NOT_GRANTABLE));
        assert!(state.recovery_action().is_none());
    }

    #[test]
    fn undecided_capability_defaults_to_connectable() {
        let desktop = find_capability("local.desktop").unwrap();
        let (state, detail) = derive_capability_state(desktop, None, FolderSignal::Readable);
        assert_eq!(state, ConnectionState::Connectable);
        assert_eq!(detail, None);
        assert_eq!(
            state.recovery_action().map(|action| action.as_str()),
            Some("connect")
        );
    }

    #[test]
    fn granted_capability_is_connected_when_folder_exists() {
        let desktop = find_capability("local.desktop").unwrap();
        let (state, detail) =
            derive_capability_state(desktop, Some(&grant("granted")), FolderSignal::Readable);
        assert_eq!(state, ConnectionState::Connected);
        assert_eq!(detail, Some(DETAIL_GRANTED));
    }

    #[test]
    fn granted_folder_with_missing_path_stays_connectable() {
        let desktop = find_capability("local.desktop").unwrap();
        let (state, detail) =
            derive_capability_state(desktop, Some(&grant("granted")), FolderSignal::Missing);
        assert_eq!(state, ConnectionState::Connectable);
        assert_eq!(detail, Some(DETAIL_FOLDER_MISSING));
    }

    #[test]
    fn skip_and_revoke_disconnect_with_distinct_reasons() {
        let downloads = find_capability("local.downloads").unwrap();
        let (skipped_state, skipped_detail) =
            derive_capability_state(downloads, Some(&grant("skipped")), FolderSignal::Readable);
        assert_eq!(skipped_state, ConnectionState::Disconnected);
        assert_eq!(skipped_detail, Some(DETAIL_SKIPPED));
        let (revoked_state, revoked_detail) =
            derive_capability_state(downloads, Some(&grant("revoked")), FolderSignal::Readable);
        assert_eq!(revoked_state, ConnectionState::Disconnected);
        assert_eq!(revoked_detail, Some(DETAIL_REVOKED));
    }

    #[test]
    fn command_line_grant_does_not_depend_on_folder_signal() {
        let cli = find_capability("automation.command_line").unwrap();
        let (state, _) =
            derive_capability_state(cli, Some(&grant("granted")), FolderSignal::Missing);
        assert_eq!(state, ConnectionState::Connected);
    }

    #[test]
    fn decision_values_are_validated() {
        assert!(valid_decision("granted"));
        assert!(valid_decision("skipped"));
        assert!(valid_decision("revoked"));
        assert!(!valid_decision("always"));
        assert!(!valid_decision(""));
    }

    #[test]
    fn custom_folder_grant_without_chosen_path_is_not_connected() {
        // 只点授权位、没选真实路径：不算已授权，保持可连接并给缺失说明。
        let custom = find_capability("local.custom_folder").unwrap();
        let (state, detail) =
            derive_capability_state(custom, Some(&grant("granted")), FolderSignal::Missing);
        assert_eq!(state, ConnectionState::Connectable);
        assert_eq!(detail, Some(DETAIL_FOLDER_MISSING));
    }

    #[test]
    fn custom_folder_grant_with_real_path_is_connected() {
        let custom = find_capability("local.custom_folder").unwrap();
        let (state, detail) =
            derive_capability_state(custom, Some(&grant("granted")), FolderSignal::Readable);
        assert_eq!(state, ConnectionState::Connected);
        assert_eq!(detail, Some(DETAIL_GRANTED));
    }

    #[test]
    fn custom_folder_with_vanished_path_stays_connectable() {
        // 路径后来被删除：如实回到可连接 + 缺失说明，不冒充已连接。
        let custom = find_capability("local.custom_folder").unwrap();
        let (state, detail) =
            derive_capability_state(custom, Some(&grant("granted")), FolderSignal::Missing);
        assert_eq!(state, ConnectionState::Connectable);
        assert_eq!(detail, Some(DETAIL_FOLDER_MISSING));
    }

    #[test]
    fn granted_folder_denied_by_system_is_not_connected() {
        // 系统拒绝读取（macOS TCC 拒绝等）：如实 system_restricted + 拒绝说明，
        // 唯一恢复动作是打开系统设置；不冒充已连接。
        let desktop = find_capability("local.desktop").unwrap();
        let (state, detail) =
            derive_capability_state(desktop, Some(&grant("granted")), FolderSignal::Denied);
        assert_eq!(state, ConnectionState::SystemRestricted);
        assert_eq!(
            state.recovery_action().map(|action| action.as_str()),
            Some("open_system_settings")
        );
        assert_eq!(detail, Some(DETAIL_FOLDER_DENIED));
    }

    #[test]
    fn unknown_decision_is_flagged_not_silently_normal() {
        // B10：未知授权位取值如实 temporarily_failed + 未知值说明。
        let desktop = find_capability("local.desktop").unwrap();
        let (state, detail) = derive_capability_state(
            desktop,
            Some(&grant("always")),
            FolderSignal::Readable,
        );
        assert_eq!(state, ConnectionState::TemporarilyFailed);
        assert_eq!(detail, Some(DETAIL_UNKNOWN_DECISION));
    }

    #[test]
    fn probe_classifies_missing_denied_readable() {
        let tmp = std::env::temp_dir().join(format!("cop_perm_probe_{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        assert_eq!(FolderSignal::probe(&tmp), FolderSignal::Readable);
        let missing = tmp.join("不存在目录_xyz");
        assert_eq!(FolderSignal::probe(&missing), FolderSignal::Missing);
        std::fs::remove_dir_all(&tmp).unwrap();
        assert_eq!(FolderSignal::probe(&tmp), FolderSignal::Missing);
    }
}
