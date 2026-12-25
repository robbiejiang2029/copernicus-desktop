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
                // 重测发现已成立的连接实际缺 scope（如管理员未开通权限）：
                // 连接仍在但能力受限，允许进入受限态（范式库「已连接但缺权限」）。
                ConnectionState::PermissionLimited,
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
                // 重试揭示凭证已被第三方拒绝（成熟范式 reauthorization_required）：
                // 暂时失败可以是凭证问题的第一次误判，允许进入授权失效态。
                ConnectionState::AuthorizationExpired,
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
    /// 本机是否检测到该对象（如 Agent 程序文件真实存在）。未检测到进入
    /// NotDetected（B10 生产路径：CLI 适配器程序文件缺失），不冒充暂时失败。
    /// Default 为 false：构造信号时必须显式声明检测结果，漏填如实暴露。
    pub detected: bool,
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
/// 平台不支持 > 已断开/停用 > 未检测到 > 系统限制 > 设备离线 > 授权过期 > 权限变化 >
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
    if !signals.detected {
        return ConnectionState::NotDetected;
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

// ── 敏感信息脱敏（设计哲学⑬：成熟客户端 实证范式落地）────────────────────────
// 来源：解包 成熟桌面客户端的网络层安全清单——SENSITIVE_REDIRECT_HEADERS
// （authorization/cookie/xapikey/privatetoken/...）与 SENSITIVE_FIELD_PATTERNS
// （token/password/secret/authorization/credential/apikey/passphrase/…key）。
// 用于审计日志与 last_error 持久化前的脱敏，密钥本体永不入日志。

const REDACTED: &str = "[已脱敏]";

/// 把已知密钥值的所有出现替换为占位符（统一占位不外泄长度）。
/// 长度 <8 的值不替换：过短串可能误伤普通文本，如实保守。
pub fn redact_secret_values(detail: &str, secrets: &[&str]) -> String {
    let mut out = detail.to_string();
    for secret in secrets {
        let secret = secret.trim();
        if secret.len() < 8 {
            continue;
        }
        out = out.replace(secret, REDACTED);
    }
    out
}

/// 把 `敏感键=值` / `敏感键: 值`（含 JSON `"key":"value"`、query `key=value`）中的值替换为占位符。
/// 敏感键：含 secret/token/password/passwd/authorization/credential/apikey/passphrase/cookie，
/// 或以 key 结尾（成熟客户端 的 *key 后缀规则）。键名不分大小写、允许 `_`/`-`/`.`。
pub fn redact_key_value_pairs(detail: &str) -> String {
    // ① Bearer/Basic 方案头先剥（裸凭证，键名不一定在前面；先剥避免键值规则只吃掉 "Bearer" 一词）。
    let scheme = regex::Regex::new(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._+/=-]{16,}")
        .expect("脱敏正则编译失败");
    let out = scheme
        .replace_all(detail, |caps: &regex::Captures| {
            format!(
                "{} {}",
                caps.get(1).unwrap().as_str().to_lowercase(),
                REDACTED
            )
        })
        .into_owned();
    // ② 再处理键值对形式："app_secret": "xxx" / app_secret=xxx / Authorization: xxx
    let pair = regex::Regex::new(
        r#"(?i)("?[A-Za-z0-9_.-]*(?:secret|token|password|passwd|authorization|credential|apikey|passphrase|cookie)[A-Za-z0-9_.-]*"?|[A-Za-z0-9_.-]*key)((?:\s*[:=]\s*))("([^"]*)"|[^\s,;&}]+)"#,
    )
    .expect("脱敏正则编译失败");
    pair.replace_all(&out, |caps: &regex::Captures| {
        let key = caps.get(1).unwrap().as_str();
        let sep = caps.get(2).unwrap().as_str();
        match caps.get(3) {
            Some(value) => {
                let raw = value.as_str();
                if raw.contains(REDACTED)
                    || raw.eq_ignore_ascii_case("bearer")
                    || raw.eq_ignore_ascii_case("basic")
                {
                    // 已被方案头规则脱敏，或值本身就是方案词（非机密），保持原样。
                    return caps.get(0).unwrap().as_str().to_string();
                }
                let quoted = raw.starts_with('"');
                let (prefix, suffix) = if quoted { ("\"", "\"") } else { ("", "") };
                format!("{}{}{}{}{}", key, sep, prefix, REDACTED, suffix)
            }
            None => caps.get(0).unwrap().as_str().to_string(),
        }
    })
    .into_owned()
}

/// 组合：先按键值对脱敏，再按已知密钥值替换。审计与 last_error 的统一入口。
pub fn redact_for_storage(detail: &str, secrets: &[&str]) -> String {
    redact_secret_values(&redact_key_value_pairs(detail), secrets)
}

// ── 通道凭证拒绝分类（设计哲学⑬：成熟范式 reauthorization_required 落地）──
// 来源：成熟连接器产品的账号状态机——active / reauthorization_required / disconnected。
// 通道测试第一跳（token 端点）是纯凭证校验：请求里只有应用标识与密钥，服务端拒绝
// 即凭证问题，「重试」永远不会成功；只有网络/限流类暂时错误才归重试路径。恢复
// 动作相应分开：凭证被拒=重新填写凭证，暂时失败=稍后重试。

/// 通道测试失败分类：凭证被第三方拒绝，或网络/限流类暂时错误。
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChannelFailureKind {
    /// 凭证被拒：恢复路径是重新填写凭证（重新授权），不是重试。
    AuthRejected,
    /// 暂时失败：恢复路径是稍后重试。
    Transient,
}

impl ChannelFailureKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ChannelFailureKind::AuthRejected => "auth_rejected",
            ChannelFailureKind::Transient => "transient",
        }
    }
}

/// 已知的暂时性错误码（限流/系统繁忙）。三家 token 端点都是纯凭证校验，
/// 其余拒绝一律按凭证问题处理，错误原文随 last_error 如实透传给用户。
const CHANNEL_TRANSIENT_FEISHU_CODES: [i64; 1] = [
    99991400, // 飞书：请求频率超过限制
];
const CHANNEL_TRANSIENT_WECOM_CODES: [i64; 2] = [
    -1,    // 企业微信：系统繁忙
    45009, // 企业微信：接口调用超过频率限制
];
const CHANNEL_TRANSIENT_SLACK_ERRORS: [&str; 1] = ["ratelimited"];

/// 从 token 端点的业务响应体分类失败原因。请求发送失败/响应不可解析不在本函数
/// 职责内（调用方按暂时失败处理，不冒充分类结论）。
pub fn channel_failure_kind(provider: &str, body: &serde_json::Value) -> ChannelFailureKind {
    match provider {
        "feishu" => {
            let code = body.get("code").and_then(|value| value.as_i64());
            if CHANNEL_TRANSIENT_FEISHU_CODES.contains(&code.unwrap_or(i64::MIN)) {
                ChannelFailureKind::Transient
            } else {
                ChannelFailureKind::AuthRejected
            }
        }
        "wecom" => {
            let code = body.get("errcode").and_then(|value| value.as_i64());
            if CHANNEL_TRANSIENT_WECOM_CODES.contains(&code.unwrap_or(i64::MIN)) {
                ChannelFailureKind::Transient
            } else {
                ChannelFailureKind::AuthRejected
            }
        }
        "slack" => {
            let error = body
                .get("error")
                .and_then(|value| value.as_str())
                .unwrap_or("");
            if CHANNEL_TRANSIENT_SLACK_ERRORS
                .iter()
                .any(|known| known.eq_ignore_ascii_case(error))
            {
                ChannelFailureKind::Transient
            } else {
                ChannelFailureKind::AuthRejected
            }
        }
        // Notion 错误体：object=error + code（unauthorized/rate_limited/...）。
        "notion" => {
            let code = body
                .get("code")
                .and_then(|value| value.as_str())
                .unwrap_or("");
            if code.eq_ignore_ascii_case("rate_limited") {
                ChannelFailureKind::Transient
            } else {
                ChannelFailureKind::AuthRejected
            }
        }
        // Linear GraphQL：限流错误 extensions.code=RATELIMITED（官方文档，
        // HTTP 429）；authentication_error/forbidden 等按凭证问题处理。
        "linear" => {
            let code = body
                .get("errors")
                .and_then(|errors| errors.get(0))
                .and_then(|first| first.get("extensions"))
                .and_then(|extensions| extensions.get("code"))
                .and_then(|value| value.as_str())
                .unwrap_or("");
            if code.eq_ignore_ascii_case("ratelimited") {
                ChannelFailureKind::Transient
            } else {
                ChannelFailureKind::AuthRejected
            }
        }
        // Todoist REST v2 错误体不保证 JSON（401/429 常为纯文本），纯文本在
        // 调用方按 HTTP 状态分类，不会进本函数；能解析成 JSON 的错误对象
        // 无机器码字段可用，不冒充限流结论，按凭证问题处理。
        "todoist" => ChannelFailureKind::AuthRejected,
        // 未知 provider 不做分类假设，按凭证问题处理（调用方在更早处已拒绝）。
        _ => ChannelFailureKind::AuthRejected,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn redaction_masks_sensitive_key_values() {
        // JSON 风格
        assert_eq!(
            super::redact_key_value_pairs(r#"{"app_secret": "sk-abcdef123456", "name": "x"}"#),
            r#"{"app_secret": "[已脱敏]", "name": "x"}"#
        );
        // query 形式
        assert_eq!(
            super::redact_key_value_pairs("corpsecret=abc123456789&corpid=ww123"),
            "corpsecret=[已脱敏]&corpid=ww123"
        );
        // 头部形式 + Bearer 裸凭证
        assert_eq!(
            super::redact_key_value_pairs("Authorization: Bearer xoxb-1234567890abcdef"),
            "Authorization: bearer [已脱敏]"
        );
        // 普通键不受影响
        assert_eq!(
            super::redact_key_value_pairs("provider=feishu; account_id=cli_xxx; code=0"),
            "provider=feishu; account_id=cli_xxx; code=0"
        );
    }

    #[test]
    fn redaction_replaces_known_secret_values_and_skips_short() {
        let secret = "xoxb-very-long-secret-value";
        assert_eq!(
            super::redact_secret_values(&format!("认证失败 token={secret} 重试"), &[secret]),
            "认证失败 token=[已脱敏] 重试"
        );
        // 短值不动（误伤普通文本，如实保守）
        assert_eq!(
            super::redact_secret_values("code=abc123", &["abc123"]),
            "code=abc123"
        );
    }

    #[test]
    fn redaction_combined_is_the_storage_entrypoint() {
        let secret = "sk-live-abcdef123456";
        let detail = format!("通道认证失败（HTTP 400）：app_secret={secret} 或已过期");
        let out = super::redact_for_storage(&detail, &[secret]);
        assert!(!out.contains(secret), "密钥本体不得出现在持久化文本：{out}");
        assert!(out.contains("[已脱敏]"));
    }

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
            detected: true,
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
            detected: true,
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
            detected: true,
            enabled: true,
            ..Default::default()
        };
        assert_eq!(derive_state(&fresh), ConnectionState::Connectable);
        // B10：未检测到（程序文件缺失）独立成态，停用仍优先已断开。
        let undetected = ConnectionSignals {
            detected: false,
            ..base.clone()
        };
        assert_eq!(derive_state(&undetected), ConnectionState::NotDetected);
        let undetected_disabled = ConnectionSignals {
            detected: false,
            enabled: false,
            ..base.clone()
        };
        assert_eq!(
            derive_state(&undetected_disabled),
            ConnectionState::Disconnected
        );
        // B10：同步中/权限已变化/系统限制均有真实信号入口。
        let syncing = ConnectionSignals {
            syncing: true,
            ..base.clone()
        };
        assert_eq!(derive_state(&syncing), ConnectionState::Syncing);
        let changed = ConnectionSignals {
            permission_changed: true,
            ..base.clone()
        };
        assert_eq!(derive_state(&changed), ConnectionState::PermissionChanged);
        let restricted = ConnectionSignals {
            system_restricted: true,
            ..base.clone()
        };
        assert_eq!(derive_state(&restricted), ConnectionState::SystemRestricted);
    }

    #[test]
    fn device_offline_requires_a_device_that_is_offline() {
        let base = ConnectionSignals {
            platform_supported: true,
            detected: true,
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

    #[test]
    fn channel_failure_classification_separates_credentials_from_transient() {
        use serde_json::json;
        use ChannelFailureKind as K;
        // 飞书：凭证错误=auth_rejected，限流=transient。
        assert_eq!(
            channel_failure_kind(
                "feishu",
                &json!({"code": 10003_i64, "msg": "invalid app_id"})
            ),
            K::AuthRejected
        );
        assert_eq!(
            channel_failure_kind(
                "feishu",
                &json!({"code": 99991400_i64, "msg": "frequency limit"})
            ),
            K::Transient
        );
        // 企业微信：凭证错误=auth_rejected，系统繁忙/限流=transient。
        assert_eq!(
            channel_failure_kind(
                "wecom",
                &json!({"errcode": 40001_i64, "errmsg": "invalid credential"})
            ),
            K::AuthRejected
        );
        assert_eq!(
            channel_failure_kind(
                "wecom",
                &json!({"errcode": -1_i64, "errmsg": "system busy"})
            ),
            K::Transient
        );
        assert_eq!(
            channel_failure_kind(
                "wecom",
                &json!({"errcode": 45009_i64, "errmsg": "api freq out of limit"})
            ),
            K::Transient
        );
        // Slack：invalid_auth=auth_rejected，ratelimited=transient（不分大小写）。
        assert_eq!(
            channel_failure_kind("slack", &json!({"ok": false, "error": "invalid_auth"})),
            K::AuthRejected
        );
        assert_eq!(
            channel_failure_kind("slack", &json!({"ok": false, "error": "RateLimited"})),
            K::Transient
        );
        // 未知 provider 不冒充分类结论之外的假设：按凭证问题处理。
        assert_eq!(
            channel_failure_kind("other", &json!({"error": "x"})),
            K::AuthRejected
        );
        // Linear GraphQL：errors[0].extensions.code=RATELIMITED=transient（不分
        // 大小写），authentication_error 等其余=auth_rejected。
        assert_eq!(
            channel_failure_kind(
                "linear",
                &json!({"errors": [{"message": "Rate limit exceeded",
                    "extensions": {"code": "RATELIMITED"}}]})
            ),
            K::Transient
        );
        assert_eq!(
            channel_failure_kind(
                "linear",
                &json!({"errors": [{"message": "Authentication required",
                    "extensions": {"code": "authentication_error"}}]})
            ),
            K::AuthRejected
        );
        // Linear 错误体缺 extensions.code 时不下限流结论：按凭证问题处理。
        assert_eq!(
            channel_failure_kind("linear", &json!({"errors": [{"message": "boom"}]})),
            K::AuthRejected
        );
        // Todoist REST v2 错误体无机器码字段：JSON 错误对象一律按凭证问题处理
        // （纯文本错误体在调用方按 HTTP 状态分类，不进本函数）。
        assert_eq!(
            channel_failure_kind("todoist", &json!({"error": "Forbidden"})),
            K::AuthRejected
        );
        // 序列化键名稳定，前端/审计可依赖。
        assert_eq!(K::AuthRejected.as_str(), "auth_rejected");
        assert_eq!(K::Transient.as_str(), "transient");
        let json = serde_json::to_string(&K::AuthRejected).unwrap();
        assert_eq!(json, "\"auth_rejected\"");
    }

    #[test]
    fn temporarily_failed_can_reveal_expired_credentials_on_retry() {
        // 成熟范式：第一次失败可能是网络抖动（暂时失败），重试揭示凭证已被拒。
        assert!(ConnectionState::TemporarilyFailed
            .can_transition(ConnectionState::AuthorizationExpired));
        assert_eq!(
            ConnectionState::TemporarilyFailed
                .transition(ConnectionState::AuthorizationExpired)
                .unwrap(),
            ConnectionState::AuthorizationExpired
        );
        // 授权失效的唯一恢复动作是重新授权（重新填写凭证），不是重试。
        assert_eq!(
            ConnectionState::AuthorizationExpired.recovery_action(),
            Some(RecoveryAction::Reauthorize)
        );
    }
}
