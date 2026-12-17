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
//! **诚实边界（哲学⑪）**：本模块是校验层前置落地——通道 OAuth 交换链路尚未接入，
//! 校验通过也不做登录，只分类 + 审计留痕；token 值不出本模块（不回传前端），
//! 交换接入时以本模块判定为唯一入口直接复用。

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
    s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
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
        return DeepLinkClass::Ignored { reason: "empty".into() };
    }
    if url.len() > MAX_URL_LEN {
        return DeepLinkClass::Ignored { reason: "too_long".into() };
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return DeepLinkClass::Ignored { reason: "invalid_chars".into() };
    }
    let (scheme, rest) = match url.split_once("://") {
        Some(pair) => pair,
        None => return DeepLinkClass::Ignored { reason: "no_scheme".into() },
    };
    let scheme = scheme.to_ascii_lowercase();
    match scheme.as_str() {
        DEEP_LINK_SCHEME => classify_auth_callback(rest),
        "http" | "https" => {
            let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
            // 凭证内嵌与缺主机名沿用外链口径；不足即静默忽略（深链入口不打扰用户）。
            let host_part = authority.rsplit('@').next().unwrap_or("");
            if authority.is_empty() || host_part.len() != authority.len() {
                DeepLinkClass::Ignored { reason: "website_invalid".into() }
            } else {
                DeepLinkClass::Website
            }
        }
        _ => DeepLinkClass::Ignored { reason: "unknown_scheme".into() },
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
        return DeepLinkClass::Ignored { reason: "credentials".into() };
    }
    // ② port：host 后带 :port 即拒（深链回调不需要端口）。
    if authority.contains(':') {
        return DeepLinkClass::Ignored { reason: "port".into() };
    }
    if authority != AUTH_HOST {
        return DeepLinkClass::Ignored { reason: "host".into() };
    }
    // ② 无 path：host 之后直接进 query；出现 / 即拒。
    if tail.starts_with('/') {
        return DeepLinkClass::Ignored { reason: "path".into() };
    }
    // 授权码只走 query：fragment（#）即拒（隐式流口径）。
    if tail.starts_with('#') {
        return DeepLinkClass::Ignored { reason: "fragment".into() };
    }
    let query = tail.strip_prefix('?').unwrap_or("");
    if query.is_empty() {
        return DeepLinkClass::Ignored { reason: "no_query".into() };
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
                    return DeepLinkClass::Ignored { reason: "duplicate_code".into() };
                }
                code = Some(value.to_string());
            }
            "state" => {
                if state.is_some() {
                    return DeepLinkClass::Ignored { reason: "duplicate_state".into() };
                }
                state = Some(value.to_string());
            }
            _ => {} // 其余参数不参与判定，忽略
        }
    }
    let (code, state) = match (code, state) {
        (Some(c), Some(s)) => (c, s),
        (None, _) => return DeepLinkClass::Ignored { reason: "missing_code".into() },
        (_, None) => return DeepLinkClass::Ignored { reason: "missing_state".into() },
    };
    if code.is_empty() || state.is_empty() {
        return DeepLinkClass::Ignored { reason: "empty_param".into() };
    }
    // ① state 严格白名单（本方生成，格式完全可控）。
    if !is_strict_state_token(&state) {
        return DeepLinkClass::Ignored { reason: "state_format".into() };
    }
    // ① code 保守白名单（第三方格式不统一，只拒注入向量）。
    if !is_provider_code(&code) {
        return DeepLinkClass::Ignored { reason: "code_format".into() };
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
    let db = daemon.db.lock().unwrap();
    match outcome {
        DeepLinkClass::Auth { code, state } => {
            let detail = format!(
                "scheme={DEEP_LINK_SCHEME}; state_len={}; code_len={}; note=exchange_pending",
                state.len(),
                code.len()
            );
            crate::daemon::write_audit(&db, "deep_link_auth_received", &detail, &crate::daemon::RiskLevel::L0);
            Ok(DeepLinkOutcome { class: "auth".into(), reason: None })
        }
        DeepLinkClass::Website => {
            crate::daemon::write_audit(&db, "deep_link_website_seen", &format!("url={redacted}"), &crate::daemon::RiskLevel::L0);
            Ok(DeepLinkOutcome { class: "website".into(), reason: None })
        }
        DeepLinkClass::Ignored { reason } => {
            crate::daemon::write_audit(&db, "deep_link_ignored", &format!("reason={reason}; url={redacted}"), &crate::daemon::RiskLevel::L0);
            Ok(DeepLinkOutcome { class: "ignored".into(), reason: Some(reason) })
        }
    }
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
        let url = format!("{DEEP_LINK_SCHEME}://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}&issued_at=123");
        assert!(matches!(classify_deep_link(&url), DeepLinkClass::Auth { .. }));
    }

    #[test]
    fn auth_callback_scheme_is_case_insensitive() {
        let url = format!("COPERNICUS-Connector://{AUTH_HOST}?code={VALID_CODE}&state={VALID_STATE}");
        assert!(matches!(classify_deep_link(&url), DeepLinkClass::Auth { .. }));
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
                matches!(classify_deep_link(&auth_url(VALID_CODE, &padded)), DeepLinkClass::Ignored { .. }),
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
        assert!(!is_strict_state_token("a+43aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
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
        for bad in ["abc def12345678", "abc\"def12345678", "abc;def12345678", "abc\\def12345678", "abc%def12345678"] {
            assert!(
                matches!(classify_deep_link(&auth_url(bad, VALID_STATE)), DeepLinkClass::Ignored { .. }),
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
        assert!(matches!(classify_deep_link("https://example.com/x?y=1"), DeepLinkClass::Website));
        assert!(matches!(classify_deep_link("http://localhost:8080"), DeepLinkClass::Website));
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
                assert!(reason.chars().all(|c| c.is_ascii_lowercase() || c == '_'),
                    "reason 应为机器标签：{reason}");
            }
        }
    }
}
