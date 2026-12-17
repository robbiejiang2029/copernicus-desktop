//! 统一连接状态机（0.5.0 阶段 0）。
//!
//! 应用、设备、Agent 三类连接对象共用同一状态枚举与恢复动作，避免不同
//! 连接器之间的认知差异。本模块只定义契约：纯函数、不触碰数据库、不改变
//! 0.4.0 既有命令签名。状态来源见 `docs/Copernicus_0.5.0_实施与验收计划.md`
//! 第三节。UI 文案随八种语言本地化，本模块只返回稳定的状态与动作键名。

use serde::{Deserialize, Serialize};

/// 连接对象类型：应用、设备、Agent 共用同一状态语言。
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionKind {
    /// 邮箱、日历、文档、消息、会议、健康、MCP 等外部服务与数据来源。
    Application,
    /// Windows、Intel Mac、移动设备、浏览器扩展、受控云电脑等执行位置。
    Device,
    /// Codex、Claude Code、WorkBuddy 等受目录、权限、模型和预算约束的执行者。
    Agent,
}

impl ConnectionKind {
    pub const ALL: [ConnectionKind; 3] = [
        ConnectionKind::Application,
        ConnectionKind::Device,
        ConnectionKind::Agent,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            ConnectionKind::Application => "application",
            ConnectionKind::Device => "device",
            ConnectionKind::Agent => "agent",
        }
    }

    pub fn from_str(value: &str) -> Option<ConnectionKind> {
        ConnectionKind::ALL
            .iter()
            .copied()
            .find(|kind| kind.as_str() == value)
    }
}

/// 连接对象统一状态（15 个）。
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    /// 尚未扫描本机或服务目录。
    NotDetected,
    /// 已发现但未开始。
    Connectable,
    /// 已跳转官方授权或系统权限页。
    AwaitingAuthorization,
    /// 授权成功但未测试。
    Authorized,
    /// 部分 scope 未授予。
    PermissionLimited,
    /// 测试通过、可用。
    Connected,
    /// 在线通道仅认证通过：本版没有数据同步路径，不冒充"已连接"（哲学⑪）。
    AuthenticatedOnly,
    /// 首次或增量同步进行中。
    Syncing,
    /// 目标设备不在线。
    DeviceOffline,
    /// 令牌失效。
    AuthorizationExpired,
    /// 服务商 scope 调整。
    PermissionChanged,
    /// 网络、限流或服务端暂时错误。
    TemporarilyFailed,
    /// 系统策略或 TCC 限制。
    SystemRestricted,
    /// 当前平台无此能力。
    UnsupportedPlatform,
    /// 用户主动断开。
    Disconnected,
}

impl ConnectionState {
    pub const ALL: [ConnectionState; 15] = [
        ConnectionState::NotDetected,
        ConnectionState::Connectable,
        ConnectionState::AwaitingAuthorization,
        ConnectionState::Authorized,
        ConnectionState::PermissionLimited,
        ConnectionState::Connected,
        ConnectionState::AuthenticatedOnly,
        ConnectionState::Syncing,
        ConnectionState::DeviceOffline,
        ConnectionState::AuthorizationExpired,
        ConnectionState::PermissionChanged,
        ConnectionState::TemporarilyFailed,
        ConnectionState::SystemRestricted,
        ConnectionState::UnsupportedPlatform,
        ConnectionState::Disconnected,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            ConnectionState::NotDetected => "not_detected",
            ConnectionState::Connectable => "connectable",
            ConnectionState::AwaitingAuthorization => "awaiting_authorization",
            ConnectionState::Authorized => "authorized",
            ConnectionState::PermissionLimited => "permission_limited",
            ConnectionState::Connected => "connected",
            ConnectionState::AuthenticatedOnly => "authenticated_only",
            ConnectionState::Syncing => "syncing",
            ConnectionState::DeviceOffline => "device_offline",
            ConnectionState::AuthorizationExpired => "authorization_expired",
            ConnectionState::PermissionChanged => "permission_changed",
            ConnectionState::TemporarilyFailed => "temporarily_failed",
            ConnectionState::SystemRestricted => "system_restricted",
            ConnectionState::UnsupportedPlatform => "unsupported_platform",
            ConnectionState::Disconnected => "disconnected",
        }
    }

    pub fn from_str(value: &str) -> Option<ConnectionState> {
        ConnectionState::ALL
            .iter()
            .copied()
            .find(|state| state.as_str() == value)
    }

    /// 每个异常状态面向普通用户的唯一恢复动作（稳定键名，UI 负责本地化）。
    /// `UnsupportedPlatform` 没有恢复动作，只明确说明原因。
    pub fn recovery_action(&self) -> Option<RecoveryAction> {
        match self {
            ConnectionState::NotDetected => Some(RecoveryAction::Detect),
            ConnectionState::Connectable => Some(RecoveryAction::Connect),
            ConnectionState::AwaitingAuthorization => Some(RecoveryAction::FinishAuthorization),
            ConnectionState::Authorized => Some(RecoveryAction::TestConnection),
            ConnectionState::PermissionLimited => Some(RecoveryAction::GrantMissingPermissions),
            ConnectionState::Connected => Some(RecoveryAction::OpenResults),
            // 仅认证通过没有独立恢复动作：本版没有数据同步路径，只如实说明状态。
            ConnectionState::AuthenticatedOnly => None,
            ConnectionState::Syncing => Some(RecoveryAction::ViewProgressOrStop),
            ConnectionState::DeviceOffline => Some(RecoveryAction::BringDeviceOnline),
            ConnectionState::AuthorizationExpired => Some(RecoveryAction::Reauthorize),
            ConnectionState::PermissionChanged => Some(RecoveryAction::ReconfirmPermissions),
            ConnectionState::TemporarilyFailed => Some(RecoveryAction::Retry),
            ConnectionState::SystemRestricted => Some(RecoveryAction::OpenSystemSettings),
            ConnectionState::UnsupportedPlatform => None,
            ConnectionState::Disconnected => Some(RecoveryAction::Reconnect),
        }
    }

    /// 从当前状态出发允许进入的状态集合。
    pub fn allowed_transitions(&self) -> &'static [ConnectionState] {
        match self {
            ConnectionState::NotDetected => &[
                ConnectionState::Connectable,
                ConnectionState::UnsupportedPlatform,
                ConnectionState::SystemRestricted,
                ConnectionState::TemporarilyFailed,
                ConnectionState::Disconnected,
            ],
            ConnectionState::Connectable => &[
                ConnectionState::AwaitingAuthorization,
                ConnectionState::Authorized,
                ConnectionState::Connected,
                ConnectionState::UnsupportedPlatform,
                ConnectionState::SystemRestricted,
                ConnectionState::TemporarilyFailed,
                ConnectionState::Disconnected,
            ],
            ConnectionState::AwaitingAuthorization => &[
                ConnectionState::Authorized,
                ConnectionState::PermissionLimited,
                ConnectionState::AuthorizationExpired,
                ConnectionState::TemporarilyFailed,
                ConnectionState::SystemRestricted,
                ConnectionState::Connectable,
                ConnectionState::Disconnected,
            ],
            ConnectionState::Authorized => &[
                ConnectionState::Connected,
                ConnectionState::AuthenticatedOnly,
                ConnectionState::Syncing,
                ConnectionState::PermissionLimited,
                ConnectionState::AuthorizationExpired,
                ConnectionState::TemporarilyFailed,
                ConnectionState::Disconnected,
            ],
            ConnectionState::PermissionLimited => &[
                ConnectionState::Authorized,
                ConnectionState::Connected,
                ConnectionState::AwaitingAuthorization,
                ConnectionState::AuthorizationExpired,
                ConnectionState::Disconnected,
            ],
            ConnectionState::Connected => &[
                ConnectionState::Syncing,
                ConnectionState::AuthenticatedOnly,
                ConnectionState::DeviceOffline,
                ConnectionState::AuthorizationExpired,
                ConnectionState::PermissionChanged,
                ConnectionState::TemporarilyFailed,
                ConnectionState::Disconnected,
            ],
            // 仅认证通过：接通数据同步后进入同步态；认证失效或用户断开也可到达。
            ConnectionState::AuthenticatedOnly => &[
                ConnectionState::Syncing,
                ConnectionState::AuthorizationExpired,
                ConnectionState::TemporarilyFailed,
                ConnectionState::Disconnected,
            ],
            ConnectionState::Syncing => &[
                ConnectionState::Connected,
                ConnectionState::TemporarilyFailed,
                ConnectionState::AuthorizationExpired,
                ConnectionState::DeviceOffline,
                ConnectionState::Disconnected,
            ],
            ConnectionState::DeviceOffline => &[
                ConnectionState::Connected,
                ConnectionState::AuthorizationExpired,
                ConnectionState::Disconnected,
            ],
            ConnectionState::AuthorizationExpired => &[
                ConnectionState::AwaitingAuthorization,
                ConnectionState::Disconnected,
            ],
            ConnectionState::PermissionChanged => &[
                ConnectionState::AwaitingAuthorization,
                ConnectionState::PermissionLimited,
                ConnectionState::Disconnected,
            ],
            ConnectionState::TemporarilyFailed => &[
                ConnectionState::Connectable,
                ConnectionState::AwaitingAuthorization,
                ConnectionState::Authorized,
                ConnectionState::Connected,
                ConnectionState::Syncing,
                ConnectionState::Disconnected,
            ],
            ConnectionState::SystemRestricted => &[
                ConnectionState::AwaitingAuthorization,
                ConnectionState::Authorized,
                ConnectionState::Connected,
                ConnectionState::Disconnected,
            ],
            // 平台不支持没有恢复路径，只允许用户断开清理。
            ConnectionState::UnsupportedPlatform => &[ConnectionState::Disconnected],
            ConnectionState::Disconnected => &[ConnectionState::Connectable],
        }
    }

    /// 判断一次状态跳转是否合法。
    pub fn can_transition(&self, target: ConnectionState) -> bool {
        self.allowed_transitions().contains(&target)
    }

    /// 执行状态跳转，非法跳转返回错误。原样返回目标状态便于链式记录。
    pub fn transition(&self, target: ConnectionState) -> Result<ConnectionState, String> {
        if self.can_transition(target) {
            Ok(target)
        } else {
            Err(format!(
                "连接状态不允许从 {} 跳转到 {}",
                self.as_str(),
                target.as_str()
            ))
        }
    }
}

/// 状态对应的恢复动作键名。文案由前端按八种语言渲染。
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecoveryAction {
    Detect,
    Connect,
    FinishAuthorization,
    TestConnection,
    GrantMissingPermissions,
    OpenResults,
    ViewProgressOrStop,
    BringDeviceOnline,
    Reauthorize,
    ReconfirmPermissions,
    Retry,
    OpenSystemSettings,
    Reconnect,
}

impl RecoveryAction {
    pub fn as_str(&self) -> &'static str {
        match self {
            RecoveryAction::Detect => "detect",
            RecoveryAction::Connect => "connect",
            RecoveryAction::FinishAuthorization => "finish_authorization",
            RecoveryAction::TestConnection => "test_connection",
            RecoveryAction::GrantMissingPermissions => "grant_missing_permissions",
            RecoveryAction::OpenResults => "open_results",
            RecoveryAction::ViewProgressOrStop => "view_progress_or_stop",
            RecoveryAction::BringDeviceOnline => "bring_device_online",
            RecoveryAction::Reauthorize => "reauthorize",
            RecoveryAction::ReconfirmPermissions => "reconfirm_permissions",
            RecoveryAction::Retry => "retry",
            RecoveryAction::OpenSystemSettings => "open_system_settings",
            RecoveryAction::Reconnect => "reconnect",
        }
    }
}

/// 从既有配置信号推导统一状态的输入。全部字段都来自 0.4.0 已存在的数据：
/// 配置行、凭证引用存在性、最近测试结果、同步状态与最近错误。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ConnectionSignals {
    /// 当前平台是否支持该对象的能力。
    pub platform_supported: bool,
    /// 配置是否启用。停用视为已断开。
    pub enabled: bool,
    /// 用户是否主动断开（保留配置但不再使用）。
    pub disconnected: bool,
    /// 系统策略或 TCC 限制。
    pub system_restricted: bool,
    /// 设备在线状态。`None` 表示不是设备对象。
    pub device_online: Option<bool>,
    /// 授权是否已过期（令牌失效）。
    pub authorization_expired: bool,
    /// 服务商是否调整了权限。
    pub permission_changed: bool,
    /// 是否存在未授予的 scope。
    pub permission_limited: bool,
    /// 是否已完成授权（本地连接器存在路径、在线服务存在凭证引用）。
    pub authorized: bool,
    /// 是否正在等待用户完成授权。
    pub awaiting_authorization: bool,
    /// 最近一次连接测试结果。`None` 表示尚未测试。
    pub tested_ok: Option<bool>,
    /// 是否正在同步。
    pub syncing: bool,
}

/// 按固定优先级把配置信号推导为统一状态。优先级（高到低）：
/// 平台不支持 > 已断开/停用 > 系统限制 > 设备离线 > 授权过期 > 权限变化 >
/// 同步中 > 测试失败 > 权限受限 > 已连接 > 已授权未测试 > 等待授权 > 可连接。
///
/// 规则对应实施计划第三节：离线设备不被假定为可执行；测试失败不能显示为
/// 已连接；规划中能力保持规划状态，不进入本推导。
pub fn derive_state(signals: &ConnectionSignals) -> ConnectionState {
    if !signals.platform_supported {
        return ConnectionState::UnsupportedPlatform;
    }
    if signals.disconnected || !signals.enabled {
        return ConnectionState::Disconnected;
    }
    if signals.system_restricted {
        return ConnectionState::SystemRestricted;
    }
    if signals.device_online == Some(false) {
        return ConnectionState::DeviceOffline;
    }
    if signals.authorization_expired {
        return ConnectionState::AuthorizationExpired;
    }
    if signals.permission_changed {
        return ConnectionState::PermissionChanged;
    }
    if signals.syncing {
        return ConnectionState::Syncing;
    }
    if signals.tested_ok == Some(false) {
        return ConnectionState::TemporarilyFailed;
    }
    if signals.permission_limited {
        return ConnectionState::PermissionLimited;
    }
    if signals.authorized && signals.tested_ok == Some(true) {
        return ConnectionState::Connected;
    }
    if signals.authorized {
        return ConnectionState::Authorized;
    }
    if signals.awaiting_authorization {
        return ConnectionState::AwaitingAuthorization;
    }
    ConnectionState::Connectable
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_state_has_stable_key_and_one_recovery_action() {
        let mut keys = std::collections::BTreeSet::new();
        for state in ConnectionState::ALL {
            let key = state.as_str();
            assert!(!key.is_empty());
            assert!(keys.insert(key), "重复状态键：{key}");
            ConnectionState::from_str(key).unwrap();
        }
        assert_eq!(keys.len(), 15);
        // 平台不支持与仅认证通过没有恢复动作，其余状态必须给出唯一动作。
        for state in ConnectionState::ALL {
            if matches!(
                state,
                ConnectionState::UnsupportedPlatform | ConnectionState::AuthenticatedOnly
            ) {
                assert!(state.recovery_action().is_none());
            } else {
                assert!(
                    state.recovery_action().is_some(),
                    "{key} 缺少恢复动作",
                    key = state.as_str()
                );
            }
        }
        let mut actions = std::collections::BTreeSet::new();
        for state in ConnectionState::ALL {
            if let Some(action) = state.recovery_action() {
                assert!(actions.insert(action.as_str()));
            }
        }
    }

    #[test]
    fn kinds_and_states_round_trip_through_serde() {
        for kind in ConnectionKind::ALL {
            let json = serde_json::to_string(&kind).unwrap();
            assert_eq!(json, format!("\"{}\"", kind.as_str().replace('_', "_")));
            assert_eq!(serde_json::from_str::<ConnectionKind>(&json).unwrap(), kind);
            ConnectionKind::from_str(kind.as_str()).unwrap();
        }
        for state in ConnectionState::ALL {
            let json = serde_json::to_string(&state).unwrap();
            assert_eq!(json, format!("\"{}\"", state.as_str()));
            assert_eq!(
                serde_json::from_str::<ConnectionState>(&json).unwrap(),
                state
            );
        }
        assert!(ConnectionState::from_str("connected").is_some());
        assert!(ConnectionState::from_str("nope").is_none());
    }

    #[test]
    fn illegal_transitions_are_rejected() {
        assert!(!ConnectionState::NotDetected.can_transition(ConnectionState::Connected));
        assert!(ConnectionState::NotDetected
            .transition(ConnectionState::Connected)
            .is_err());
        // 已连接不能跳回等待授权，必须先经过失败或断开路径。
        assert!(!ConnectionState::Connected.can_transition(ConnectionState::AwaitingAuthorization));
        assert!(!ConnectionState::Disconnected.can_transition(ConnectionState::Syncing));
        assert!(!ConnectionState::UnsupportedPlatform.can_transition(ConnectionState::Connected));
        assert!(!ConnectionState::Connected.can_transition(ConnectionState::Connected));
    }

    #[test]
    fn legal_transitions_are_accepted() {
        assert!(ConnectionState::NotDetected.can_transition(ConnectionState::Connectable));
        assert!(ConnectionState::Connectable.can_transition(ConnectionState::AwaitingAuthorization));
        assert!(ConnectionState::AwaitingAuthorization.can_transition(ConnectionState::Authorized));
        assert!(ConnectionState::Authorized.can_transition(ConnectionState::Connected));
        assert!(ConnectionState::Connected.can_transition(ConnectionState::Syncing));
        assert!(ConnectionState::Syncing.can_transition(ConnectionState::TemporarilyFailed));
        assert!(ConnectionState::TemporarilyFailed.can_transition(ConnectionState::Connected));
        assert!(ConnectionState::Connected.can_transition(ConnectionState::DeviceOffline));
        assert!(ConnectionState::DeviceOffline.can_transition(ConnectionState::Connected));
        assert!(ConnectionState::Connected.can_transition(ConnectionState::AuthorizationExpired));
        assert!(ConnectionState::AuthorizationExpired
            .can_transition(ConnectionState::AwaitingAuthorization));
        assert!(ConnectionState::UnsupportedPlatform.can_transition(ConnectionState::Disconnected));
        assert!(ConnectionState::Disconnected.can_transition(ConnectionState::Connectable));
        let target = ConnectionState::Syncing
            .transition(ConnectionState::Connected)
            .unwrap();
        assert_eq!(target, ConnectionState::Connected);
    }

    #[test]
    fn derive_state_resolves_high_priority_signals_first() {
        let base = ConnectionSignals {
            platform_supported: true,
            enabled: true,
            authorized: true,
            tested_ok: Some(true),
            ..Default::default()
        };
        // 已连接基线。
        assert_eq!(derive_state(&base), ConnectionState::Connected);
        // 平台不支持压过一切。
        let unsupported = ConnectionSignals {
            platform_supported: false,
            ..base.clone()
        };
        assert_eq!(
            derive_state(&unsupported),
            ConnectionState::UnsupportedPlatform
        );
        // 停用与主动断开都视为已断开。
        let disabled = ConnectionSignals {
            enabled: false,
            ..base.clone()
        };
        assert_eq!(derive_state(&disabled), ConnectionState::Disconnected);
        // 授权过期压过同步中。
        let expired = ConnectionSignals {
            authorization_expired: true,
            syncing: true,
            ..base.clone()
        };
        assert_eq!(
            derive_state(&expired),
            ConnectionState::AuthorizationExpired
        );
        // 测试失败不能显示为已连接。
        let failed = ConnectionSignals {
            tested_ok: Some(false),
            ..base.clone()
        };
        assert_eq!(derive_state(&failed), ConnectionState::TemporarilyFailed);
        // 已授权但未测试。
        let untested = ConnectionSignals {
            authorized: true,
            tested_ok: None,
            ..base.clone()
        };
        assert_eq!(derive_state(&untested), ConnectionState::Authorized);
        // 等待授权只作用于尚未授权的对象；已授权且测试通过的对象保持已连接。
        let waiting = ConnectionSignals {
            platform_supported: true,
            enabled: true,
            awaiting_authorization: true,
            ..Default::default()
        };
        assert_eq!(
            derive_state(&waiting),
            ConnectionState::AwaitingAuthorization
        );
        let waiting_after_connected = ConnectionSignals {
            awaiting_authorization: true,
            ..base.clone()
        };
        assert_eq!(
            derive_state(&waiting_after_connected),
            ConnectionState::Connected
        );
        let fresh = ConnectionSignals {
            platform_supported: true,
            enabled: true,
            ..Default::default()
        };
        assert_eq!(derive_state(&fresh), ConnectionState::Connectable);
    }

    #[test]
    fn device_offline_requires_a_device_that_is_offline() {
        let base = ConnectionSignals {
            platform_supported: true,
            enabled: true,
            authorized: true,
            tested_ok: Some(true),
            device_online: Some(false),
            ..Default::default()
        };
        assert_eq!(derive_state(&base), ConnectionState::DeviceOffline);
        // 非设备对象（None）不受离线信号影响。
        let non_device = ConnectionSignals {
            device_online: None,
            ..base
        };
        assert_eq!(derive_state(&non_device), ConnectionState::Connected);
    }
}
