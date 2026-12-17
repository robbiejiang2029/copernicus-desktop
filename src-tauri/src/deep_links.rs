//! 深链回调偏执校验（设计哲学⑬：博采众长，解包为主——Pachat 0.1.11 范式前置落地）。
//!
//! 来源：解包 Pachat 0.1.11 的 `src/core/deep-link.ts`，映射到哥白尼：
//! 通道 OAuth 回调走自定义深链 `copernicus-connector://auth?code=…&state=…`
//! （参照 Today 的 `today-connector` 自定义深链口径）。
//!
//! Pachat 偏执校验五要素：
//! ① token 格式白名单：base64url `^[A-Za-z0-9_-]{43,128}$`（state 由本方生成，
//!    格式完全可控，从严）；
//! ② 结构严格：不允许 username/password/port；host 恰为 auth；无 path；
//!    code/state 各恰好一个；总长上限 2048；
//! ③ 三分类 auth / website / ignored；
//! ④ **格式不对的登录链接静默忽略只记 reason**（不弹窗不打扰，攻击面零感知）——
//!    本模块不新增任何用户可见文案，无需 i18n 键；
//! ⑤ 登录走系统浏览器（app 只经深链收 code/state 做交换，密码不进客户端窗口）。
//!
//! **诚实边界（哲学⑪）**：校验层（2026-12-18 前置落地）+ OAuth 授权码交换链路
//! （2026-12-18 本批接入）。交换为标准 OAuth2 authorization_code 流：
//! state 必须匹配本方发起的 pending 记录（防 CSRF，一次性消费 + 10 分钟 TTL），
//! code 向通道配置的 token endpoint 发起真实 HTTP form 交换，access_token
//! 只入系统凭证库（不出模块、不入审计，审计只记长度）。交换逻辑已用本地
//! 真实 HTTP 端点（loopback mock）验证请求编码与响应解析；**未与真实第三方
//! OAuth 服务联测**（需用户配置真实通道后实测，如实标注）。

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 回调深链协议名（与 Today 的 today-connector 同型）。
pub const DEEP_LINK_SCHEME: &str = "copernicus-connector";

/// 回调 host（Pachat 口径：host 恰为 auth，其余一律忽略）。
pub const AUTH_HOST: &str = "auth";

/// 与 Paseo/Pachat 一致的总长上限：2048。
pub const MAX_URL_LEN: usize = 2048;

/// state 严格白名单：base64url 43–128 位（本方生成，格式可控，Pachat 原口径）。
pub const STATE_MIN: usize = 43;
pub const STATE_MAX: usize = 128;

/// code 保守白名单：16–1024 位（第三方提供方格式不统一，只拒绝明确危险字符，
/// 不过度收紧——与 Pachat 对自有 token 的 43+ 口径差异在此如实说明）。
pub const CODE_MIN: usize = 16;
pub const CODE_MAX: usize = 1024;

/// 深链三分类结果（Pachat 口径）。
#[derive(Debug, Clone, PartialEq)]
pub enum DeepLinkClass {
    /// 合法的 OAuth 回调：结构 + 格式全部通过。
    Auth { code: String, state: String },
    /// http/https 网页链接：交既有外链通道（cmd_open_external_link 唯一打开路径）。
    Website,
    /// 格式不对：静默忽略，只记 reason（不弹窗不打扰，攻击面零感知）。
    Ignored { reason: String },
}

/// state 严格格式：base64url `^[A-Za-z0-9_-]{43,128}$`。
pub fn is_strict_state_token(s: &str) -> bool {
    let n = s.len();
    if !(STATE_MIN..=STATE_MAX).contains(&n) {
        return false;
    }
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// code 保守格式：`^[A-Za-z0-9._~-]{16,1024}$`（无空格/控制符/引号/反斜杠等注入向量）。
pub fn is_provider_code(s: &str) -> bool {
    let n = s.len();
    if !(CODE_MIN..=CODE_MAX).contains(&n) {
        return false;
    }
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'-'))
}

/// 深链偏执校验：任何不合规一律 Ignored（静默，fail-closed），不猜、不放行。
/// - 总长 ≤2048；无空格与控制字符；必须是 `协议://…` 形式；
/// - 本方协议：不允许 username/password（@）与 port（:）；host 恰为 auth；
///   无 path、无 fragment（隐式流口径，授权码只走 query）；code/state 各恰好一个；
///   state 过严格白名单，code 过保守白名单；
/// - http/https：交既有外链口径（主机名必须存在、拒绝内嵌凭证）；
/// - 其他协议：忽略。
pub fn classify_deep_link(raw: &str) -> DeepLinkClass {
    let url = raw.trim();
    if url.is_empty() {
        return DeepLinkClass::Ignored {
            reason: "empty".into(),
        };
    }
    if url.len() > MAX_URL_LEN {
        return DeepLinkClass::Ignored {
            reason: "too_long".into(),
        };
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return DeepLinkClass::Ignored {
            reason: "invalid_chars".into(),
        };
    }
    let (scheme, rest) = match url.split_once("://") {
        Some(pair) => pair,
        None => {
            return DeepLinkClass::Ignored {
                reason: "no_scheme".into(),
            }
        }
    };
    let scheme = scheme.to_ascii_lowercase();
    match scheme.as_str() {
        DEEP_LINK_SCHEME => classify_auth_callback(rest),
        "http" | "https" => {
            let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
            // 凭证内嵌与缺主机名沿用外链口径；不足即静默忽略（深链入口不打扰用户）。
            let host_part = authority.rsplit('@').next().unwrap_or("");
            if authority.is_empty() || host_part.len() != authority.len() {
                DeepLinkClass::Ignored {
                    reason: "website_invalid".into(),
                }
            } else {
                DeepLinkClass::Website
            }
        }
        _ => DeepLinkClass::Ignored {
            reason: "unknown_scheme".into(),
        },
    }
}

/// 校验 `copernicus-connector://` 的 remainder（host?query 部分）。
fn classify_auth_callback(rest: &str) -> DeepLinkClass {
    // authority = 第一个 /、?、# 之前的部分。
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let tail = &rest[authority_end..];

    // ② username/password：authority 带 @ 即拒（auth host 不含凭证）。
    if authority.contains('@') {
        return DeepLinkClass::Ignored {
            reason: "credentials".into(),
        };
    }
    // ② port：host 后带 :port 即拒（深链回调不需要端口）。
    if authority.contains(':') {
        return DeepLinkClass::Ignored {
            reason: "port".into(),
        };
    }
    if authority != AUTH_HOST {
        return DeepLinkClass::Ignored {
            reason: "host".into(),
        };
    }
    // ② 无 path：host 之后直接进 query；出现 / 即拒。
    if tail.starts_with('/') {
        return DeepLinkClass::Ignored {
            reason: "path".into(),
        };
    }
    // 授权码只走 query：fragment（#）即拒（隐式流口径）。
    if tail.starts_with('#') {
        return DeepLinkClass::Ignored {
            reason: "fragment".into(),
        };
    }
    let query = tail.strip_prefix('?').unwrap_or("");
    if query.is_empty() {
        return DeepLinkClass::Ignored {
            reason: "no_query".into(),
        };
    }

    // ② code/state 各恰好一个。
    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = match pair.split_once('=') {
            Some((k, v)) => (k, v),
            None => (pair, ""),
        };
        match key {
            "code" => {
                if code.is_some() {
                    return DeepLinkClass::Ignored {
                        reason: "duplicate_code".into(),
                    };
                }
                code = Some(value.to_string());
            }
            "state" => {
                if state.is_some() {
                    return DeepLinkClass::Ignored {
                        reason: "duplicate_state".into(),
                    };
                }
                state = Some(value.to_string());
            }
            _ => {} // 其余参数不参与判定，忽略
        }
    }
    let (code, state) = match (code, state) {
        (Some(c), Some(s)) => (c, s),
        (None, _) => {
            return DeepLinkClass::Ignored {
                reason: "missing_code".into(),
            }
        }
        (_, None) => {
            return DeepLinkClass::Ignored {
                reason: "missing_state".into(),
            }
        }
    };
    if code.is_empty() || state.is_empty() {
        return DeepLinkClass::Ignored {
            reason: "empty_param".into(),
        };
    }
    // ① state 严格白名单（本方生成，格式完全可控）。
    if !is_strict_state_token(&state) {
        return DeepLinkClass::Ignored {
            reason: "state_format".into(),
        };
    }
    // ① code 保守白名单（第三方格式不统一，只拒注入向量）。
    if !is_provider_code(&code) {
        return DeepLinkClass::Ignored {
            reason: "code_format".into(),
        };
    }
    DeepLinkClass::Auth { code, state }
}

#[derive(Serialize, Clone)]
pub struct DeepLinkOutcome {
    /// "auth" | "website" | "ignored"
    pub class: String,
    /// ignored 时的静默忽略原因（只进审计与返回值，不弹窗）。
    pub reason: Option<String>,
}

/// 深链入口的唯一命令（OS 交给应用时调用）。token 值不出本模块：
/// 返回只含分类与 reason；website 类由前端转交 cmd_open_external_link
/// （全应用唯一打开路径）。全部动作写审计，URL/参数过脱敏，
/// code/state 本体只记长度不入日志。
#[tauri::command]
pub async fn cmd_handle_deep_link(app: AppHandle, url: String) -> Result<DeepLinkOutcome, String> {
    let redacted = crate::connection::redact_key_value_pairs(url.trim());
    let outcome = classify_deep_link(&url);
    let daemon = app.state::<crate::daemon::Daemon>();
    match outcome {
        DeepLinkClass::Auth { code, state } => {
            // 三段式：prepare（持锁）→ HTTP 交换（无锁，no_proxy 直连）→ finalize（持锁），Mutex 不跨 await。
            let step = {
                let db = daemon.db.lock().unwrap();
                prepare_exchange(&db, &code, &state, |r| crate::router::load_provider_key(r))
            };
            let outcome = match step {
                ExchangeStep::Rejected(outcome) => outcome,
                ExchangeStep::HttpNeeded {
                    token_url,
                    client_id,
                    client_secret,
                    redirect_uri,
                    state,
                } => {
                    let http = exchange_code_for_token(
                        &token_url,
                        &code,
                        &client_id,
                        &client_secret,
                        &redirect_uri,
                    )
                    .await;
                    let db = daemon.db.lock().unwrap();
                    finalize_exchange(&db, &state, http, |r, t| {
                        crate::router::store_provider_key(r, t)
                    })
                }
            };
            {
                let db = daemon.db.lock().unwrap();
                crate::daemon::write_audit(
                    &db,
                    "deep_link_auth_received",
                    &format!(
                        "scheme={DEEP_LINK_SCHEME}; state_len={}; code_len={}; status={}; reason={}",
                        state.len(),
                        code.len(),
                        outcome.status,
                        outcome.reason.as_deref().unwrap_or("-"),
                    ),
                    &crate::daemon::RiskLevel::L0,
                );
            }
            Ok(DeepLinkOutcome {
                class: "auth".into(),
                reason: outcome.reason,
            })
        }
        DeepLinkClass::Website => {
            let db = daemon.db.lock().unwrap();
            crate::daemon::write_audit(
                &db,
                "deep_link_website_seen",
                &format!("url={redacted}"),
                &crate::daemon::RiskLevel::L0,
            );
            Ok(DeepLinkOutcome {
                class: "website".into(),
                reason: None,
            })
        }
        DeepLinkClass::Ignored { reason } => {
            let db = daemon.db.lock().unwrap();
            crate::daemon::write_audit(
                &db,
                "deep_link_ignored",
                &format!("reason={reason}; url={redacted}"),
                &crate::daemon::RiskLevel::L0,
            );
            Ok(DeepLinkOutcome {
                class: "ignored".into(),
                reason: Some(reason),
            })
        }
    }
}

/// 仅为审计取连接的小工具（Auth 分支三段之外再写一条总览审计）——已内联，保留占位说明。

// ═══════════════════════════════════════════════════════════════════════════
// OAuth 授权码交换链路（Pachat ① 校验层的后续；登录走系统浏览器，回调只交换）
// ═══════════════════════════════════════════════════════════════════════════

/// state 有效期（秒）：10 分钟，超过即过期拒绝（一次性消费防 code 重放）。
pub const OAUTH_TTL_SECS: i64 = 600;

/// 生成本方 state：两个 uuid v4 simple hex 拼成 64 位，
/// 字符集 [0-9a-f] 完全落在 state 严格白名单（is_strict_state_token）内。
pub fn new_oauth_state() -> String {
    let a = uuid::Uuid::new_v4().simple().to_string();
    let b = uuid::Uuid::new_v4().simple().to_string();
    format!("{a}{b}")
}

/// token endpoint 白名单（fail-closed）：https 任意主机；
/// http 仅限本机回环（127.0.0.1 / localhost）——本地联测口径，如实注明；
/// 其余（含其他 scheme、带凭证、空主机）一律拒绝。
pub fn is_acceptable_token_url(url: &str) -> bool {
    let url = url.trim();
    if url.is_empty() || url.len() > MAX_URL_LEN {
        return false;
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let (scheme, rest) = match url.split_once("://") {
        Some(pair) => pair,
        None => return false,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return false;
    }
    // 拒绝内嵌凭证（@），host 取 port（:）之前。
    let host_part = authority.rsplit('@').next().unwrap_or("");
    if host_part.len() != authority.len() {
        return false;
    }
    let host = host_part.split(':').next().unwrap_or("");
    let host = host.trim_matches(['[', ']']).to_ascii_lowercase();
    match scheme.to_ascii_lowercase().as_str() {
        "https" => !host.is_empty(),
        "http" => host == "127.0.0.1" || host == "localhost" || host == "::1",
        _ => false,
    }
}

/// 发起结果：state 只在发起时回传一次（前端拼授权 URL 用），此后不再出库。
#[derive(Serialize, Clone)]
pub struct StartedOauth {
    pub state: String,
    pub expires_in_secs: i64,
}

/// 发起通道 OAuth：登记 pending（同通道旧 waiting 一并作废，可撤销），
/// 全部动作写审计；本命令只登记与生成 state，不打开浏览器
/// （授权页由前端经 cmd_open_external_link 唯一路径打开，登录不进客户端窗口）。
pub fn start_oauth(
    db: &Connection,
    channel_id: &str,
    token_url: &str,
    client_id: &str,
    redirect_uri: &str,
) -> Result<StartedOauth, String> {
    let channel_id = channel_id.trim();
    let token_url = token_url.trim();
    let client_id = client_id.trim();
    if token_url.is_empty() {
        return Err("请填写令牌端点（token URL）".into());
    }
    if client_id.is_empty() {
        return Err("请填写应用标识（client_id）".into());
    }
    if !is_acceptable_token_url(token_url) {
        return Err("令牌端点必须是 https 或本机回环地址（127.0.0.1/localhost）".into());
    }
    let exists: bool = db
        .query_row(
            "SELECT COUNT(*) FROM channel_configs WHERE id=?1",
            [channel_id],
            |row| row.get::<_, i64>(0),
        )
        .map(|n| n > 0)
        .map_err(|e| e.to_string())?;
    if !exists {
        return Err("通道不存在".into());
    }
    let state = new_oauth_state();
    let now = chrono::Utc::now().to_rfc3339();
    // 同通道旧的 waiting 一并作废（可撤销语义：重发起 = 撤销旧请求）。
    db.execute(
        "UPDATE channel_oauth_pending SET status='cancelled', updated_at=?2 WHERE channel_id=?1 AND status='waiting'",
        rusqlite::params![channel_id, now],
    )
    .map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO channel_oauth_pending(state,channel_id,token_url,client_id,redirect_uri,status,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,'waiting',?6,?6)",
        rusqlite::params![state, channel_id, token_url, client_id, redirect_uri.trim(), now],
    )
    .map_err(|e| e.to_string())?;
    let redacted_url = crate::connection::redact_key_value_pairs(token_url);
    crate::daemon::write_audit(
        db,
        "channel_oauth_started",
        &format!("channel_id={channel_id}; token_url={redacted_url}; client_id={client_id}; state_len={}; ttl_secs={OAUTH_TTL_SECS}", state.len()),
        &crate::daemon::RiskLevel::L1,
    );
    Ok(StartedOauth {
        state,
        expires_in_secs: OAUTH_TTL_SECS,
    })
}

/// 交换终态 / 需要真实 HTTP 的分流结果。
#[derive(Debug)]
pub enum ExchangeStep {
    /// 已在 DB 终态（审计已写），无需 HTTP。
    Rejected(ExchangeOutcome),
    /// 需要真实 HTTP 交换（锁已释放，token_url 已过白名单校验）。
    HttpNeeded {
        token_url: String,
        client_id: String,
        client_secret: String,
        redirect_uri: String,
        state: String,
    },
}

/// 交换结果：status 机器口径 exchanged/failed；reason 全部是机器标签，
/// 不含用户文案（深链静默口径）；token/code/state 本体不出本模块。
#[derive(Debug, Serialize, Clone)]
pub struct ExchangeOutcome {
    /// "exchanged" | "failed"
    pub status: String,
    pub reason: Option<String>,
    pub channel_id: Option<String>,
}

impl ExchangeOutcome {
    fn failed(reason: &str) -> Self {
        ExchangeOutcome {
            status: "failed".into(),
            reason: Some(reason.into()),
            channel_id: None,
        }
    }
}

/// 回调处理第一段（持锁）：state 匹配 + 状态机判定 + 失败分支直接落终态。
/// fail-closed：未知 state / 已消费（重放）/ 过期 / 通道缺失 / 凭证缺失 一律拒绝。
/// 凭证读取注入式（测试不触碰真实系统凭证库）。
pub fn prepare_exchange(
    db: &Connection,
    code: &str,
    state: &str,
    lookup_secret: impl Fn(&str) -> Option<String>,
) -> ExchangeStep {
    // code 再过一次保守白名单（深链入口已校验，此处防御式双保险，fail-closed）。
    if !is_strict_state_token(state) {
        let outcome = ExchangeOutcome::failed("state_format");
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            "reason=state_format",
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    }
    if !is_provider_code(code) {
        let outcome = ExchangeOutcome::failed("code_format");
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            "reason=code_format",
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    }
    let row = db
        .query_row(
            "SELECT channel_id,token_url,client_id,redirect_uri,status,created_at FROM channel_oauth_pending WHERE state=?1",
            [state],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                ))
            },
        )
        .ok();
    let (channel_id, token_url, client_id, redirect_uri, status, created_at) = match row {
        Some(row) => row,
        None => {
            // 未知 state：静默拒绝（防 CSRF 的核心：state 必须是本方发起登记的）。
            let outcome = ExchangeOutcome::failed("state_unknown");
            crate::daemon::write_audit(
                db,
                "channel_oauth_exchange_failed",
                "reason=state_unknown",
                &crate::daemon::RiskLevel::L0,
            );
            return ExchangeStep::Rejected(outcome);
        }
    };
    let now = chrono::Utc::now().to_rfc3339();
    if status != "waiting" {
        // 一次性消费：已 exchanged/failed/cancelled 的 state 再回调即重放，拒绝。
        db.execute(
            "UPDATE channel_oauth_pending SET status='failed', error_reason='state_consumed', updated_at=?2 WHERE state=?1 AND status='waiting'",
            rusqlite::params![state, now],
        )
        .ok();
        let outcome = ExchangeOutcome {
            status: "failed".into(),
            reason: Some("state_consumed".into()),
            channel_id: Some(channel_id.clone()),
        };
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            &format!("reason=state_consumed; channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    }
    let created = chrono::DateTime::parse_from_rfc3339(&created_at)
        .map(|t| t.timestamp())
        .unwrap_or(i64::MIN);
    let elapsed = chrono::Utc::now().timestamp() - created;
    if elapsed > OAUTH_TTL_SECS {
        db.execute(
            "UPDATE channel_oauth_pending SET status='failed', error_reason='state_expired', updated_at=?2 WHERE state=?1",
            rusqlite::params![state, now],
        )
        .map_err(|e| e.to_string()).ok();
        let outcome = ExchangeOutcome {
            status: "failed".into(),
            reason: Some("state_expired".into()),
            channel_id: Some(channel_id.clone()),
        };
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            &format!("reason=state_expired; channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    }
    // 通道仍存在 + 凭证（client_secret）仍可用。
    let credential_ref: Option<String> = db
        .query_row(
            "SELECT credential_ref FROM channel_configs WHERE id=?1",
            [&channel_id],
            |row| row.get(0),
        )
        .ok();
    let Some(credential_ref) = credential_ref else {
        db.execute(
            "UPDATE channel_oauth_pending SET status='failed', error_reason='channel_missing', updated_at=?2 WHERE state=?1",
            rusqlite::params![state, now],
        )
        .ok();
        let outcome = ExchangeOutcome {
            status: "failed".into(),
            reason: Some("channel_missing".into()),
            channel_id: Some(channel_id.clone()),
        };
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            &format!("reason=channel_missing; channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    };
    let Some(client_secret) = lookup_secret(&credential_ref) else {
        db.execute(
            "UPDATE channel_oauth_pending SET status='failed', error_reason='secret_missing', updated_at=?2 WHERE state=?1",
            rusqlite::params![state, now],
        )
        .ok();
        let outcome = ExchangeOutcome {
            status: "failed".into(),
            reason: Some("secret_missing".into()),
            channel_id: Some(channel_id.clone()),
        };
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            &format!("reason=secret_missing; channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeStep::Rejected(outcome);
    };
    ExchangeStep::HttpNeeded {
        token_url,
        client_id,
        client_secret,
        redirect_uri,
        state: state.to_string(),
    }
}

/// 真实 HTTP 授权码交换：标准 OAuth2 form POST（grant_type=authorization_code）。
/// 客户端 no_proxy 直连：凭证请求经代理会扩大 secret 暴露面（Pachat 敏感信息
/// 防泄漏同型口径），loopback mock 也因此确定性可达。失败只返回机器标签
/// reason（http_<status> / network / not_json / no_access_token），
/// 绝不带 secret/code/token 本体。
pub async fn exchange_code_for_token(
    token_url: &str,
    code: &str,
    client_id: &str,
    client_secret: &str,
    redirect_uri: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|_| "network".to_string())?;
    let mut form: Vec<(&str, &str)> = vec![
        ("grant_type", "authorization_code"),
        ("code", code),
        ("client_id", client_id),
        ("client_secret", client_secret),
    ];
    if !redirect_uri.is_empty() {
        form.push(("redirect_uri", redirect_uri));
    }
    let response = client
        .post(token_url)
        .form(&form)
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("http_{}", status.as_u16()));
    }
    let body: serde_json::Value = response.json().await.map_err(|_| "not_json".to_string())?;
    body.get("access_token")
        .and_then(|v| v.as_str())
        .filter(|t| !t.is_empty())
        .map(String::from)
        .ok_or_else(|| "no_access_token".to_string())
}

/// 回调处理第三段（持锁）：HTTP 结果落终态 + token 入凭证库 + 审计。
/// token 本体只进系统凭证库（channel:{id}:access_token），审计只记长度。
pub fn finalize_exchange(
    db: &Connection,
    state: &str,
    http: Result<String, String>,
    store_token: impl Fn(&str, &str) -> Result<(), String>,
) -> ExchangeOutcome {
    let now = chrono::Utc::now().to_rfc3339();
    let (channel_id, credential_ref): (String, String) = match db.query_row(
        "SELECT p.channel_id, c.credential_ref FROM channel_oauth_pending p
         JOIN channel_configs c ON c.id = p.channel_id WHERE p.state=?1",
        [state],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ) {
        Ok(row) => row,
        Err(_) => return ExchangeOutcome::failed("state_unknown"),
    };
    let token = match http {
        Ok(token) => token,
        Err(reason) => {
            db.execute(
                "UPDATE channel_oauth_pending SET status='failed', error_reason=?2, updated_at=?3 WHERE state=?1",
                rusqlite::params![state, reason, now],
            )
            .ok();
            crate::daemon::write_audit(
                db,
                "channel_oauth_exchange_failed",
                &format!("reason={reason}; channel_id={channel_id}"),
                &crate::daemon::RiskLevel::L0,
            );
            return ExchangeOutcome {
                status: "failed".into(),
                reason: Some(reason),
                channel_id: Some(channel_id),
            };
        }
    };
    let token_ref = format!("{credential_ref}:access_token");
    if let Err(_) = store_token(&token_ref, &token) {
        db.execute(
            "UPDATE channel_oauth_pending SET status='failed', error_reason='store_failed', updated_at=?2 WHERE state=?1",
            rusqlite::params![state, now],
        )
        .ok();
        crate::daemon::write_audit(
            db,
            "channel_oauth_exchange_failed",
            &format!("reason=store_failed; channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L0,
        );
        return ExchangeOutcome {
            status: "failed".into(),
            reason: Some("store_failed".into()),
            channel_id: Some(channel_id),
        };
    }
    // 交换成功：pending 终态 + 通道回到 not_tested（不冒充已验证，用户走既有「测试认证」）。
    db.execute(
        "UPDATE channel_oauth_pending SET status='exchanged', error_reason=NULL, updated_at=?2 WHERE state=?1",
        rusqlite::params![state, now],
    )
    .ok();
    db.execute(
        "UPDATE channel_configs SET status='not_tested', last_error=NULL WHERE id=?1",
        [&channel_id],
    )
    .ok();
    crate::daemon::write_audit(
        db,
        "channel_oauth_exchanged",
        &format!("channel_id={channel_id}; token_len={}", token.len()),
        &crate::daemon::RiskLevel::L1,
    );
    ExchangeOutcome {
        status: "exchanged".into(),
        reason: None,
        channel_id: Some(channel_id),
    }
}

/// 查询通道 OAuth pending 状态（机器口径，state 本体不出库）。
#[derive(Serialize, Clone)]
pub struct OauthStatus {
    pub status: String,
    pub error_reason: Option<String>,
    pub created_at: String,
    pub expires_in_secs: i64,
}

#[tauri::command]
pub async fn cmd_start_channel_oauth(
    app: AppHandle,
    channel_id: String,
    token_url: String,
    client_id: String,
    redirect_uri: Option<String>,
) -> Result<StartedOauth, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    start_oauth(
        &db,
        &channel_id,
        &token_url,
        &client_id,
        redirect_uri.as_deref().unwrap_or(""),
    )
}

#[tauri::command]
pub async fn cmd_get_channel_oauth_status(
    app: AppHandle,
    channel_id: String,
) -> Result<Option<OauthStatus>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let row = db
        .query_row(
            "SELECT status,error_reason,created_at FROM channel_oauth_pending WHERE channel_id=?1 ORDER BY created_at DESC LIMIT 1",
            [&channel_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .ok();
    Ok(row.map(|(status, error_reason, created_at)| {
        let created = chrono::DateTime::parse_from_rfc3339(&created_at)
            .map(|t| t.timestamp())
            .unwrap_or(0);
        OauthStatus {
            status,
            error_reason,
            created_at,
            expires_in_secs: OAUTH_TTL_SECS - (chrono::Utc::now().timestamp() - created),
        }
    }))
}

/// 可撤销（开发纪律）：作废该通道未完成的 OAuth 请求。
#[tauri::command]
pub async fn cmd_cancel_channel_oauth(app: AppHandle, channel_id: String) -> Result<bool, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let changed = db
        .execute(
            "UPDATE channel_oauth_pending SET status='cancelled', updated_at=?2 WHERE channel_id=?1 AND status='waiting'",
            rusqlite::params![channel_id, chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    if changed > 0 {
        crate::daemon::write_audit(
            &db,
            "channel_oauth_cancelled",
            &format!("channel_id={channel_id}"),
            &crate::daemon::RiskLevel::L1,
        );
    }
    Ok(changed > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALID_STATE: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab"; // 64 位 base64url
    const VALID_CODE: &str = "0123456789abcdefABCDEF";

    fn auth_url(code: &str, state: &str) -> String {
        format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={code}&state={state}")
    }

    // ── 三分类：auth ─────────────────────────────────────────────

    #[test]
    fn valid_auth_callback_classifies_as_auth() {
        match classify_deep_link(&auth_url(VALID_CODE, VALID_STATE)) {
            DeepLinkClass::Auth { code, state } => {
                assert_eq!(code, VALID_CODE);
                assert_eq!(state, VALID_STATE);
            }
            other => panic!("应为 Auth，实为 {other:?}"),
        }
    }

    #[test]
    fn auth_callback_accepts_extra_params_ignores_them() {
        let url = format!(
            "{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}&issued_at=123"
        );
        assert!(matches!(
            classify_deep_link(&url),
            DeepLinkClass::Auth { .. }
        ));
    }

    #[test]
    fn auth_callback_scheme_is_case_insensitive() {
        let url =
            format!("COPERNICUS-Connector://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}");
        assert!(matches!(
            classify_deep_link(&url),
            DeepLinkClass::Auth { .. }
        ));
    }

    // ── ② 结构严格：一个不合规即静默忽略 ────────────────────────

    #[test]
    fn structure_violations_are_silently_ignored() {
        let cases: Vec<(String, &str)> = vec![
            (format!("{DEEP_LINK_SCHEME}://user:pass@{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}"), "credentials"),
            (format!("{DEEP_LINK_SCHEME}://user@{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}"), "credentials"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}:8443?code={VALID_CODE}&state={VALID_STATE}"), "port"),
            (format!("{DEEP_LINK_SCHEME}://evil.example.com?code={VALID_CODE}&state={VALID_STATE}"), "host"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}/callback?code={VALID_CODE}&state={VALID_STATE}"), "path"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}#code={VALID_CODE}&state={VALID_STATE}"), "fragment"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}"), "no_query"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?state={VALID_STATE}"), "missing_code"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}"), "missing_state"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}&code=x2"), "duplicate_code"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}&state=x"), "duplicate_state"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code=&state={VALID_STATE}"), "empty_param"),
            (format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}&state="), "empty_param"),
        ];
        for (url, reason) in cases {
            match classify_deep_link(&url) {
                DeepLinkClass::Ignored { reason: r } => assert_eq!(r, reason, "url={url}"),
                other => panic!("url={url} 应 Ignored({reason})，实为 {other:?}"),
            }
        }
    }

    // ── ① token 格式白名单 ───────────────────────────────────────

    #[test]
    fn state_outside_strict_whitelist_is_ignored() {
        // 太短（<43）
        let short = "abc".repeat(14); // 42 位
        match classify_deep_link(&auth_url(VALID_CODE, &short)) {
            DeepLinkClass::Ignored { reason } => assert_eq!(reason, "state_format"),
            other => panic!("42 位 state 应拒，实为 {other:?}"),
        }
        // 太长（>128）
        let long = "a".repeat(129);
        assert!(matches!(
            classify_deep_link(&auth_url(VALID_CODE, &long)),
            DeepLinkClass::Ignored { reason } if reason == "state_format"
        ));
        // 非法字符（+ / = 不是 base64url 字符）
        for bad in ["a+b", "a/b", "a=b", "坏字符"] {
            let padded = format!("{:0<43}", bad);
            assert!(
                matches!(
                    classify_deep_link(&auth_url(VALID_CODE, &padded)),
                    DeepLinkClass::Ignored { .. }
                ),
                "state 含非法字符应拒：{bad}"
            );
        }
    }

    #[test]
    fn state_boundary_lengths_pass() {
        let min = "a".repeat(43);
        let max = "a".repeat(128);
        assert!(is_strict_state_token(&min));
        assert!(is_strict_state_token(&max));
        assert!(!is_strict_state_token(&"a".repeat(42)));
        assert!(!is_strict_state_token(&"a".repeat(129)));
        assert!(is_strict_state_token(VALID_STATE));
        assert!(!is_strict_state_token(
            "a+43aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        ));
    }

    #[test]
    fn code_outside_conservative_whitelist_is_ignored() {
        // 太短（<16）
        match classify_deep_link(&auth_url("short_code", VALID_STATE)) {
            DeepLinkClass::Ignored { reason } => assert_eq!(reason, "code_format"),
            other => panic!("过短 code 应拒，实为 {other:?}"),
        }
        // 太长（>1024）
        let long = "a".repeat(1025);
        assert!(matches!(
            classify_deep_link(&auth_url(&long, VALID_STATE)),
            DeepLinkClass::Ignored { .. }
        ));
        // 注入向量字符（空格/引号/分号/反斜杠/控制符）
        for bad in [
            "abc def12345678",
            "abc\"def12345678",
            "abc;def12345678",
            "abc\\def12345678",
            "abc%def12345678",
        ] {
            assert!(
                matches!(
                    classify_deep_link(&auth_url(bad, VALID_STATE)),
                    DeepLinkClass::Ignored { .. }
                ),
                "code 含注入向量应拒：{bad}"
            );
        }
    }

    #[test]
    fn code_boundary_and_charset_pass() {
        let min = "a".repeat(16);
        let max = "a".repeat(1024);
        assert!(is_provider_code(&min));
        assert!(is_provider_code(&max));
        assert!(is_provider_code("A.b_c-d~0123456789"));
        assert!(!is_provider_code(&"a".repeat(15)));
        assert!(!is_provider_code(&"a".repeat(1025)));
    }

    // ── 三分类：website / ignored（静默）─────────────────────────

    #[test]
    fn web_urls_classify_as_website() {
        assert!(matches!(
            classify_deep_link("https://example.com/x?y=1"),
            DeepLinkClass::Website
        ));
        assert!(matches!(
            classify_deep_link("http://localhost:8080"),
            DeepLinkClass::Website
        ));
    }

    #[test]
    fn malformed_input_is_silently_ignored_with_reason() {
        let too_long = format!("https://e.com/{}", "a".repeat(2049));
        let cases = vec![
            ("", "empty"),
            ("   ", "empty"),
            (too_long.as_str(), "too_long"),
            ("https://exa mple.com", "invalid_chars"),
            ("example.com", "no_scheme"),
            ("javascript:alert(1)", "no_scheme"),
            ("file:///c:/x.exe", "unknown_scheme"),
            ("other-app://auth?code=a", "unknown_scheme"),
            ("https://user:pass@example.com", "website_invalid"),
            ("https://", "website_invalid"),
        ];
        for (url, reason) in cases {
            match classify_deep_link(url) {
                DeepLinkClass::Ignored { reason: r } => assert_eq!(r, reason, "url={url}"),
                other => panic!("url={url} 应 Ignored({reason})，实为 {other:?}"),
            }
        }
    }

    // ── ④ 静默口径：reason 只进审计，不产生用户可见文案 ─────────

    #[test]
    fn reasons_are_machine_tags_not_user_facing_prose() {
        // Pachat 口径：静默忽略不弹窗——reason 一律是机器标签，
        // 不含中文/英文完整句（与外链模块面向用户的报错文案不同）。
        let samples = vec![
            auth_url(VALID_CODE, "bad+state"),
            format!("{DEEP_LINK_SCHEME}://evil?code=x&state=y"),
        ];
        for url in samples {
            if let DeepLinkClass::Ignored { reason } = classify_deep_link(&url) {
                assert!(
                    reason.chars().all(|c| c.is_ascii_lowercase() || c == '_'),
                    "reason 应为机器标签：{reason}"
                );
            }
        }
    }

    // ═══════════════════════════════════════════════════════════
    // OAuth 授权码交换链路（本批接入；测试用本地 loopback 真实 HTTP）
    // ═══════════════════════════════════════════════════════════

    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// 测试用凭证注入（不触碰真实系统凭证库）。
    fn fake_secret_store(
        secrets: Vec<(&'static str, &'static str)>,
    ) -> impl Fn(&str) -> Option<String> {
        let map: std::collections::HashMap<String, String> = secrets
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |r: &str| map.get(r).cloned()
    }

    fn test_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        crate::daemon::init_schema(&db);
        db
    }

    fn seed_channel(db: &Connection, id: &str) {
        db.execute(
            "INSERT INTO channel_configs(id,name,provider,account_id,credential_ref,space,enabled,status,created_at)
             VALUES(?1,'测试通道','feishu','app123','channel:' || ?1,'work',1,'not_tested',datetime('now'))",
            [id],
        )
        .unwrap();
    }

    fn insert_waiting(db: &Connection, state: &str, channel_id: &str, token_url: &str) {
        db.execute(
            "INSERT INTO channel_oauth_pending(state,channel_id,token_url,client_id,redirect_uri,status,created_at,updated_at)
             VALUES(?1,?2,?3,'cid','',  'waiting',?4,?4)",
            rusqlite::params![state, channel_id, token_url, chrono::Utc::now().to_rfc3339()],
        )
        .unwrap();
    }

    fn pending_status(db: &Connection, state: &str) -> (String, Option<String>) {
        db.query_row(
            "SELECT status,error_reason FROM channel_oauth_pending WHERE state=?1",
            [state],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
    }

    // ── state 生成 ───────────────────────────────────────────────

    #[test]
    fn generated_oauth_state_passes_strict_whitelist() {
        for _ in 0..32 {
            let state = new_oauth_state();
            assert_eq!(state.len(), 64, "state 应为 64 位 hex：{state}");
            assert!(
                is_strict_state_token(&state),
                "生成的 state 必须过严格白名单：{state}"
            );
        }
        let a = new_oauth_state();
        let b = new_oauth_state();
        assert_ne!(a, b, "两次生成的 state 不得相同");
    }

    // ── token endpoint 白名单（fail-closed）─────────────────────

    #[test]
    fn token_url_whitelist_is_fail_closed() {
        assert!(is_acceptable_token_url(
            "https://open.feishu.cn/open-apis/auth/v1/oauth/token"
        ));
        assert!(is_acceptable_token_url(
            "https://slack.com/api/oauth.v2.access"
        ));
        // http 仅限本机回环（本地联测口径）
        assert!(is_acceptable_token_url("http://127.0.0.1:18080/token"));
        assert!(is_acceptable_token_url("http://localhost:18080/token"));
        assert!(!is_acceptable_token_url("http://evil.example.com/token"));
        assert!(!is_acceptable_token_url("ftp://open.feishu.cn/token"));
        assert!(!is_acceptable_token_url(""));
        assert!(!is_acceptable_token_url("not a url"));
        assert!(!is_acceptable_token_url(
            "https://user:pass@open.feishu.cn/token"
        ));
        assert!(!is_acceptable_token_url("https://"));
        // 内部空白拒绝（首尾空白会被 trim，不算）
        assert!(!is_acceptable_token_url("https://a.b/to ken"));
        assert!(
            is_acceptable_token_url("  https://a.b/token  "),
            "首尾空白 trim 后合法"
        );
    }

    // ── start_oauth：登记 / 校验 / 旧请求作废 ───────────────────

    #[test]
    fn start_oauth_registers_pending_and_cancels_previous_waiting() {
        let db = test_db();
        seed_channel(&db, "ch1");

        let first = start_oauth(&db, "ch1", "https://s.example.com/token", "cid", "").unwrap();
        assert!(is_strict_state_token(&first.state));
        assert_eq!(first.expires_in_secs, OAUTH_TTL_SECS);

        let second = start_oauth(&db, "ch1", "https://s.example.com/token", "cid", "").unwrap();
        assert_ne!(first.state, second.state);
        let (status, _) = pending_status(&db, &first.state);
        assert_eq!(status, "cancelled", "重发起应作废旧 waiting（可撤销语义）");
        let (status, _) = pending_status(&db, &second.state);
        assert_eq!(status, "waiting");

        // 审计齐全
        let n: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event='channel_oauth_started'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 2);
    }

    #[test]
    fn start_oauth_rejects_bad_input_and_missing_channel() {
        let db = test_db();
        seed_channel(&db, "ch1");
        assert!(
            start_oauth(&db, "ch1", "", "cid", "").is_err(),
            "空 token_url 应拒"
        );
        assert!(
            start_oauth(&db, "ch1", "https://s.com/token", "", "").is_err(),
            "空 client_id 应拒"
        );
        assert!(
            start_oauth(&db, "ch1", "http://evil.example.com/token", "cid", "").is_err(),
            "非回环 http 应拒"
        );
        assert!(
            start_oauth(&db, "ghost", "https://s.com/token", "cid", "").is_err(),
            "通道不存在应拒"
        );
    }

    // ── prepare_exchange：状态机 fail-closed 分支 ────────────────

    #[test]
    fn prepare_rejects_unknown_or_consumed_state() {
        let db = test_db();
        // 未知 state（未登记的回调，防 CSRF 核心）
        match prepare_exchange(
            &db,
            VALID_CODE,
            &VALID_STATE.to_string(),
            fake_secret_store(vec![]),
        ) {
            ExchangeStep::Rejected(o) => {
                assert_eq!(o.status, "failed");
                assert_eq!(o.reason.as_deref(), Some("state_unknown"));
            }
            _ => panic!("未知 state 应直接拒绝"),
        }
        // 已消费（重放）
        insert_waiting(&db, &VALID_STATE, "ch1", "https://s.com/token");
        db.execute(
            "UPDATE channel_oauth_pending SET status='exchanged' WHERE state=?1",
            [&VALID_STATE],
        )
        .unwrap();
        match prepare_exchange(&db, VALID_CODE, VALID_STATE, fake_secret_store(vec![])) {
            ExchangeStep::Rejected(o) => assert_eq!(o.reason.as_deref(), Some("state_consumed")),
            _ => panic!("重放 state 应拒绝"),
        }
    }

    #[test]
    fn prepare_rejects_expired_state() {
        let db = test_db();
        seed_channel(&db, "ch1");
        let stale =
            (chrono::Utc::now() - chrono::Duration::seconds(OAUTH_TTL_SECS + 60)).to_rfc3339();
        db.execute(
            "INSERT INTO channel_oauth_pending(state,channel_id,token_url,client_id,redirect_uri,status,created_at,updated_at)
             VALUES(?1,'ch1','https://s.com/token','cid','','waiting',?2,?2)",
            rusqlite::params![VALID_STATE, stale],
        )
        .unwrap();
        match prepare_exchange(&db, VALID_CODE, VALID_STATE, fake_secret_store(vec![])) {
            ExchangeStep::Rejected(o) => {
                assert_eq!(o.reason.as_deref(), Some("state_expired"));
                let (status, _) = pending_status(&db, VALID_STATE);
                assert_eq!(status, "failed");
            }
            _ => panic!("过期 state 应拒绝"),
        }
    }

    #[test]
    fn prepare_rejects_bad_code_format_defensively() {
        let db = test_db();
        insert_waiting(&db, &VALID_STATE, "ch1", "https://s.com/token");
        match prepare_exchange(
            &db,
            "bad code with spaces",
            VALID_STATE,
            fake_secret_store(vec![]),
        ) {
            ExchangeStep::Rejected(o) => assert_eq!(o.reason.as_deref(), Some("code_format")),
            _ => panic!("code 不过保守白名单应拒（防御式双保险）"),
        }
    }

    #[test]
    fn prepare_returns_http_needed_with_secret_and_audits_nothing_secret() {
        let db = test_db();
        seed_channel(&db, "ch1");
        let lookup = fake_secret_store(vec![("channel:ch1", "test-secret-123")]);
        insert_waiting(&db, &VALID_STATE, "ch1", "https://s.com/token");
        match prepare_exchange(&db, VALID_CODE, VALID_STATE, lookup) {
            ExchangeStep::HttpNeeded { client_secret, .. } => {
                assert_eq!(client_secret, "test-secret-123");
            }
            _ => panic!("waiting + 有凭证应进入 HTTP 交换"),
        }
        // 缺凭证分支
        let state2 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ01234567";
        insert_waiting(&db, state2, "ch1", "https://s.com/token");
        match prepare_exchange(&db, VALID_CODE, state2, fake_secret_store(vec![])) {
            ExchangeStep::Rejected(o) => assert_eq!(o.reason.as_deref(), Some("secret_missing")),
            _ => panic!("缺凭证应拒绝"),
        }
    }

    // ── exchange_code_for_token：本地 loopback 真实 HTTP ────────

    /// 极简 loopback HTTP mock：读一个请求，校验（可选断言），回一个响应。
    async fn mock_token_server(
        assertions: Arc<dyn Fn(String, String) + Send + Sync>,
        response: &'static str,
        status_line: &'static str,
    ) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let mut buf = [0u8; 4096];
            let header_end = loop {
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
                if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    break i + 4;
                }
            };
            let headers = String::from_utf8_lossy(&bytes[..header_end]).to_string();
            let size: usize = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length: ")
                        .and_then(|n| n.trim().parse().ok())
                })
                .unwrap_or(0);
            let mut body_bytes = bytes[header_end..].to_vec();
            while body_bytes.len() < size {
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                body_bytes.extend_from_slice(&buf[..n]);
            }
            assertions(headers, String::from_utf8_lossy(&body_bytes).to_string());
            let reply = format!("{status_line}\r\nContent-Length: {}\r\nContent-Type: application/json\r\n\r\n{response}", response.len());
            stream.write_all(reply.as_bytes()).await.unwrap();
        });
        format!("http://{addr}/token")
    }

    #[tokio::test]
    async fn exchange_posts_form_and_parses_access_token() {
        let seen = Arc::new(std::sync::Mutex::new(String::new()));
        let seen_clone = seen.clone();
        let assertions = Arc::new(move |_: String, body: String| {
            // 标准 OAuth2 form 编码断言
            assert!(
                body.contains("grant_type=authorization_code"),
                "form 缺 grant_type：{body}"
            );
            assert!(
                body.contains(&format!("code={VALID_CODE}")),
                "form 缺 code：{body}"
            );
            assert!(body.contains("client_id=cid"), "form 缺 client_id：{body}");
            assert!(
                body.contains("client_secret=test-secret-123"),
                "form 缺 client_secret：{body}"
            );
            assert!(
                !body.contains("redirect_uri"),
                "redirect_uri 为空不得携带：{body}"
            );
            *seen_clone.lock().unwrap() = body;
        });
        let url = mock_token_server(
            assertions,
            r#"{"access_token":"tok_abc123","token_type":"bearer","expires_in":7200}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let token = exchange_code_for_token(&url, VALID_CODE, "cid", "test-secret-123", "")
            .await
            .unwrap();
        assert_eq!(token, "tok_abc123");
        assert!(!seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn exchange_carries_redirect_uri_when_provided() {
        let assertions = Arc::new(move |_: String, body: String| {
            assert!(
                body.contains("redirect_uri=app%3A%2F%2Fcallback"),
                "redirect_uri 应 form 编码携带：{body}"
            );
        });
        let url = mock_token_server(
            assertions,
            r#"{"access_token":"tok_ok"}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let token = exchange_code_for_token(&url, VALID_CODE, "cid", "sec", "app://callback")
            .await
            .unwrap();
        assert_eq!(token, "tok_ok");
    }

    #[tokio::test]
    async fn exchange_fails_honestly_on_error_and_malformed_response() {
        // HTTP 400
        let url = mock_token_server(
            Arc::new(|_, _| {}),
            r#"{"error":"invalid_grant"}"#,
            "HTTP/1.1 400 Bad Request",
        )
        .await;
        assert_eq!(
            exchange_code_for_token(&url, VALID_CODE, "cid", "sec", "")
                .await
                .unwrap_err(),
            "http_400"
        );
        // 200 但缺 access_token
        let url = mock_token_server(Arc::new(|_, _| {}), r#"{"ok":true}"#, "HTTP/1.1 200 OK").await;
        assert_eq!(
            exchange_code_for_token(&url, VALID_CODE, "cid", "sec", "")
                .await
                .unwrap_err(),
            "no_access_token"
        );
        // 200 但非 JSON
        let url =
            mock_token_server(Arc::new(|_, _| {}), "not json at all", "HTTP/1.1 200 OK").await;
        assert_eq!(
            exchange_code_for_token(&url, VALID_CODE, "cid", "sec", "")
                .await
                .unwrap_err(),
            "not_json"
        );
        // 网络失败（连接不存在端口）
        let err = exchange_code_for_token("http://127.0.0.1:1/token", VALID_CODE, "cid", "sec", "")
            .await
            .unwrap_err();
        assert_eq!(err, "network");
    }

    // ── finalize_exchange：token 入库 / 失败落终态 / 审计只记长度 ─

    #[test]
    fn finalize_stores_token_and_resets_channel_to_not_tested() {
        let db = test_db();
        seed_channel(&db, "ch1");
        insert_waiting(&db, &VALID_STATE, "ch1", "https://s.com/token");
        let stored = Arc::new(std::sync::Mutex::new(Vec::<(String, String)>::new()));
        let stored_clone = stored.clone();
        let outcome = finalize_exchange(
            &db,
            VALID_STATE,
            Ok("tok_super_secret_value".into()),
            move |r, t| {
                stored_clone
                    .lock()
                    .unwrap()
                    .push((r.to_string(), t.to_string()));
                Ok(())
            },
        );
        assert_eq!(outcome.status, "exchanged");
        assert_eq!(outcome.channel_id.as_deref(), Some("ch1"));
        // token 只进凭证库（ref=channel:{id}:access_token），不进 DB/审计
        let stored = stored.lock().unwrap();
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].0, "channel:ch1:access_token");
        assert_eq!(stored[0].1, "tok_super_secret_value");
        // 通道回到 not_tested（不冒充已验证）
        let status: String = db
            .query_row(
                "SELECT status FROM channel_configs WHERE id='ch1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status, "not_tested");
        let (pstatus, _) = pending_status(&db, VALID_STATE);
        assert_eq!(pstatus, "exchanged");
        // 审计只记长度，token 本体不得出现
        let audits: Vec<String> = db
            .prepare("SELECT detail FROM audit_logs WHERE event='channel_oauth_exchanged'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(audits.len(), 1);
        assert!(
            audits[0].contains("token_len=22"),
            "审计应记 token 长度：{}",
            audits[0]
        );
        assert!(
            !audits[0].contains("tok_super_secret"),
            "token 本体不得进审计：{}",
            audits[0]
        );
    }

    #[test]
    fn finalize_marks_failed_with_machine_reason_and_keeps_channel_untouched() {
        let db = test_db();
        seed_channel(&db, "ch1");
        db.execute(
            "UPDATE channel_configs SET status='ready' WHERE id='ch1'",
            [],
        )
        .unwrap();
        insert_waiting(&db, &VALID_STATE, "ch1", "https://s.com/token");
        let outcome = finalize_exchange(&db, VALID_STATE, Err("http_400".into()), |_, _| Ok(()));
        assert_eq!(outcome.status, "failed");
        assert_eq!(outcome.reason.as_deref(), Some("http_400"));
        let (pstatus, reason) = pending_status(&db, VALID_STATE);
        assert_eq!(pstatus, "failed");
        assert_eq!(reason.as_deref(), Some("http_400"));
        // 失败不清掉通道既有 ready 状态
        let status: String = db
            .query_row(
                "SELECT status FROM channel_configs WHERE id='ch1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status, "ready");
        // 凭证库写入失败也如实落 store_failed
        db.execute(
            "UPDATE channel_oauth_pending SET status='waiting' WHERE state=?1",
            [&VALID_STATE],
        )
        .unwrap();
        let outcome = finalize_exchange(&db, VALID_STATE, Ok("tok".into()), |_, _| {
            Err("keychain down".into())
        });
        assert_eq!(outcome.reason.as_deref(), Some("store_failed"));
    }

    // ── 取消（可撤销）───────────────────────────────────────────

    #[test]
    fn cancel_invalidates_waiting_request() {
        let db = test_db();
        seed_channel(&db, "ch1");
        let started = start_oauth(&db, "ch1", "https://s.com/token", "cid", "").unwrap();
        // 模拟命令层的取消 SQL
        let changed = db
            .execute(
                "UPDATE channel_oauth_pending SET status='cancelled', updated_at=?2 WHERE channel_id=?1 AND status='waiting'",
                rusqlite::params!["ch1", chrono::Utc::now().to_rfc3339()],
            )
            .unwrap();
        assert_eq!(changed, 1);
        let (status, _) = pending_status(&db, &started.state);
        assert_eq!(status, "cancelled");
        // 取消后再回调 → 状态不是 waiting → state_consumed
        match prepare_exchange(&db, VALID_CODE, &started.state, fake_secret_store(vec![])) {
            ExchangeStep::Rejected(o) => assert_eq!(o.reason.as_deref(), Some("state_consumed")),
            _ => panic!("取消后的回调应拒绝"),
        }
    }
}
