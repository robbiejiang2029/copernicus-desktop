//! 外链授权四段式（设计哲学⑬：博采众长，解包为主——Paseo 实证范式落地）。
//!
//! 来源：解包 Paseo 0.21.3 的 `protocol/external-protocol-policy.js`，四段映射：
//! ① 先分类：web 链接（http/https）直接放行系统浏览器；其他 OS 外部协议需授权。
//! ② 协议级持久化允许清单 + "始终允许该协议"复选框（默认取消，不做默认放行）。
//! ③ 提示排队 + 同 URL 去重防风暴（前端实现，见 index.html）。
//! ④ generation guard：重置清单时递增世代号，过期的授权写入被丢弃；
//!    设置页可查看/逐项撤回/重置已允许协议。
//!
//! fail-closed（Paseo session-permissions 口径）：URL 校验不过一律拒绝；
//! 全应用只有本模块这一条命令能打开外链，前端不直接调用 shell。
//! 所有动作写审计（哲学⑥：副作用类操作留痕），URL 先过
//! `connection::redact_key_value_pairs` 脱敏，密钥本体不入日志。

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 与 Paseo/Pachat 一致的总长上限：2048。
pub const MAX_URL_LEN: usize = 2048;

/// 链接分类结果。
#[derive(Debug, Clone, PartialEq)]
pub enum LinkCategory {
    /// http/https：web 类，直接放行系统浏览器（Paseo 对 web 链接的口径）。
    Web,
    /// 其他 OS 外部协议：需用户授权（逐协议记忆，默认拒绝）。
    Protocol(String),
}

/// 可执行/本地资源类协议：即使走授权也不放行（没有合法的"聊天点链接"场景）。
/// javascript/data/vbscript 会在浏览器上下文执行；file/blob/about 指向本地资源。
pub const DENIED_PROTOCOLS: &[&str] = &["javascript", "data", "vbscript", "file", "blob", "about"];

pub fn is_denied_protocol(scheme: &str) -> bool {
    DENIED_PROTOCOLS.contains(&scheme)
}

/// 打开决策。
#[derive(Debug, Clone, PartialEq)]
pub enum OpenDecision {
    OpenNow,
    NeedsAuth,
}

fn is_valid_protocol_name(scheme: &str) -> bool {
    let bytes = scheme.as_bytes();
    if bytes.is_empty() || bytes.len() > 16 {
        return false;
    }
    if !bytes[0].is_ascii_alphabetic() {
        return false;
    }
    bytes[1..].iter().all(|b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'+' || *b == b'-' || *b == b'.'
    })
}

/// 分类 + 结构校验，fail-closed：任何不合规一律 Err，不猜、不放行。
/// - 总长 ≤2048；无空格与控制字符；
/// - 必须是 `协议://…` 形式，协议名限 [a-z][a-z0-9+.-]{0,15}（大小写归一）；
/// - http/https 必须有主机名，且拒绝内嵌账号凭证（`user:pass@host`，钓鱼向量）；
/// - 其他协议不做主机名与凭证检查（mailto: 等本身带 @，口径不同）。
pub fn classify_url(raw: &str) -> Result<LinkCategory, String> {
    let url = raw.trim();
    if url.is_empty() {
        return Err("链接为空，已拒绝打开".into());
    }
    if url.len() > MAX_URL_LEN {
        return Err(format!("链接过长（上限 {MAX_URL_LEN} 字符），已拒绝打开"));
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("链接包含空格或不可见字符，已拒绝打开".into());
    }
    // 两种形式：`协议://…`（常规）与 `协议:…`（mailto: 等无 // 的注册协议）。
    let (scheme_lower, rest) = if let Some((scheme, rest)) = url.split_once("://") {
        (scheme.to_ascii_lowercase(), Some(rest))
    } else {
        match url.split_once(':') {
            Some((scheme, rest)) => (scheme.to_ascii_lowercase(), Some(rest)),
            None => {
                return Err("不是受支持的链接格式（需要 协议://… 形式），已拒绝打开".to_string())
            }
        }
    };
    if !is_valid_protocol_name(&scheme_lower) {
        return Err(format!("链接协议名不合规（{scheme_lower}），已拒绝打开"));
    }
    if is_denied_protocol(&scheme_lower) {
        return Err(format!(
            "{scheme_lower} 链接可在浏览器或本机执行任意内容，一律拒绝打开"
        ));
    }
    match scheme_lower.as_str() {
        "http" | "https" => {
            let rest = rest.unwrap_or("");
            let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
            if authority.is_empty() {
                return Err("网页链接缺少主机名，已拒绝打开".into());
            }
            // 凭证内嵌：authority 的 host 部分带 user[:pass]@（Pachat 式结构严格）。
            let host_part = authority.rsplit('@').next().unwrap_or("");
            if host_part.len() != authority.len() {
                return Err("网页链接内嵌账号凭证，已拒绝打开".into());
            }
            Ok(LinkCategory::Web)
        }
        other => Ok(LinkCategory::Protocol(other.to_string())),
    }
}

/// 按分类与允许清单决策。
pub fn decide_open(category: &LinkCategory, allowed_protocols: &[String]) -> OpenDecision {
    match category {
        LinkCategory::Web => OpenDecision::OpenNow,
        LinkCategory::Protocol(p) => {
            if allowed_protocols.iter().any(|a| a == p) {
                OpenDecision::OpenNow
            } else {
                OpenDecision::NeedsAuth
            }
        }
    }
}

/// 解析持久化的允许清单 JSON：容错（坏 JSON 视为空）、小写归一、去重、剔除不合规项。
pub fn parse_allowed_protocols(json: Option<&str>) -> Vec<String> {
    let list: Vec<String> = json
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let mut seen = std::collections::BTreeSet::new();
    for p in list {
        let p = p.trim().to_ascii_lowercase();
        if is_valid_protocol_name(&p) {
            seen.insert(p);
        }
    }
    seen.into_iter().collect()
}

/// generation guard（Paseo 口径）：客户端持有的世代号与当前不一致 → 过期写入丢弃。
/// 触发场景：确认框停留期间用户在设置页重置/撤回了清单。
pub fn check_allow_generation(
    client_generation: u64,
    current_generation: u64,
) -> Result<(), String> {
    if client_generation == current_generation {
        Ok(())
    } else {
        Err(
            "外链授权记录刚被更新（撤回或重置），这次授权已过期、已按原样丢弃，请重新点击链接再试"
                .into(),
        )
    }
}

fn read_setting(db: &rusqlite::Connection, key: &str) -> Option<String> {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
        r.get(0)
    })
    .ok()
}

fn write_setting(db: &rusqlite::Connection, key: &str, value: &str) {
    let _ = db.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, value],
    );
}

fn read_allowed(db: &rusqlite::Connection) -> Vec<String> {
    parse_allowed_protocols(read_setting(db, "external_link_allowed_protocols").as_deref())
}

fn read_generation(db: &rusqlite::Connection) -> u64 {
    read_setting(db, "external_link_allow_generation")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0)
}

fn with_db<T>(
    app: &AppHandle,
    f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    f(&db)
}

fn open_in_os(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|error| format!("无法调用系统打开命令：{error}"))?;
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), target_os = "windows"))]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map_err(|error| format!("无法调用系统打开命令：{error}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|error| format!("无法调用系统打开命令：{error}"))?;
        Ok(())
    }
}

#[derive(Serialize, Clone)]
pub struct OpenExternalLinkOutcome {
    /// "opened" | "needs_auth"
    pub status: String,
    /// needs_auth 时的协议名（小写）。
    pub protocol: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct ExternalLinkProtocols {
    pub protocols: Vec<String>,
    pub generation: u64,
}

/// 打开外链的唯一入口（全应用不直接 shell open）。
/// mode：`check` 默认检查并打开（放行类）；`once` 用户在确认框点了"打开一次"；
/// `always` 用户勾选"始终允许"——需携带确认框弹出时的世代号，过期写入丢弃。
#[tauri::command]
pub async fn cmd_open_external_link(
    app: AppHandle,
    url: String,
    mode: String,
    allowGeneration: Option<u64>,
) -> Result<OpenExternalLinkOutcome, String> {
    let category = classify_url(&url)?;
    let redacted = crate::connection::redact_key_value_pairs(url.trim());
    with_db(&app, |db| {
        let allowed = read_allowed(db);
        match decide_open(&category, &allowed) {
            OpenDecision::OpenNow => {
                open_in_os(url.trim())?;
                crate::daemon::write_audit(
                    db,
                    "external_link_opened",
                    &format!("mode={mode}; url={redacted}"),
                    &crate::daemon::RiskLevel::L1,
                );
                Ok(OpenExternalLinkOutcome {
                    status: "opened".into(),
                    protocol: None,
                })
            }
            OpenDecision::NeedsAuth => {
                let protocol = match &category {
                    LinkCategory::Protocol(p) => p.clone(),
                    LinkCategory::Web => unreachable!("web 分类不会进入 NeedsAuth"),
                };
                match mode.as_str() {
                    "once" => {
                        open_in_os(url.trim())?;
                        crate::daemon::write_audit(
                            db,
                            "external_link_opened_once_authorized",
                            &format!("protocol={protocol}; url={redacted}"),
                            &crate::daemon::RiskLevel::L1,
                        );
                        Ok(OpenExternalLinkOutcome {
                            status: "opened".into(),
                            protocol: None,
                        })
                    }
                    "always" => {
                        let generation = allowGeneration
                            .ok_or("缺少授权世代号，无法记录\"始终允许\"，请重新点击链接再试")?;
                        let current = read_generation(db);
                        check_allow_generation(generation, current)?;
                        let mut next = read_allowed(db);
                        if !next.iter().any(|a| a == &protocol) {
                            next.push(protocol.clone());
                            next.sort();
                        }
                        write_setting(
                            db,
                            "external_link_allowed_protocols",
                            &serde_json::to_string(&next).map_err(|e| e.to_string())?,
                        );
                        crate::daemon::write_audit(
                            db,
                            "external_link_protocol_allowed",
                            &format!("protocol={protocol}; url={redacted}"),
                            &crate::daemon::RiskLevel::L1,
                        );
                        open_in_os(url.trim())?;
                        crate::daemon::write_audit(
                            db,
                            "external_link_opened",
                            &format!("mode=always; url={redacted}"),
                            &crate::daemon::RiskLevel::L1,
                        );
                        Ok(OpenExternalLinkOutcome {
                            status: "opened".into(),
                            protocol: None,
                        })
                    }
                    _ => {
                        crate::daemon::write_audit(
                            db,
                            "external_link_auth_prompted",
                            &format!("protocol={protocol}; url={redacted}"),
                            &crate::daemon::RiskLevel::L0,
                        );
                        Ok(OpenExternalLinkOutcome {
                            status: "needs_auth".into(),
                            protocol: Some(protocol),
                        })
                    }
                }
            }
        }
    })
}

/// 查看当前允许清单与世代号（设置页展示 + 确认框捕获世代号）。
#[tauri::command]
pub async fn cmd_list_external_link_protocols(
    app: AppHandle,
) -> Result<ExternalLinkProtocols, String> {
    with_db(&app, |db| {
        Ok(ExternalLinkProtocols {
            protocols: read_allowed(db),
            generation: read_generation(db),
        })
    })
}

/// 逐项撤回一个协议（设置页）。撤回只删清单记录，不产生其他副作用。
#[tauri::command]
pub async fn cmd_revoke_external_link_protocol(
    app: AppHandle,
    protocol: String,
) -> Result<(), String> {
    let protocol = protocol.trim().to_ascii_lowercase();
    if !is_valid_protocol_name(&protocol) {
        return Err(format!("协议名不合规（{protocol}），已拒绝"));
    }
    with_db(&app, |db| {
        let mut next: Vec<String> = read_allowed(db)
            .into_iter()
            .filter(|p| p != &protocol)
            .collect();
        next.sort();
        write_setting(
            db,
            "external_link_allowed_protocols",
            &serde_json::to_string(&next).map_err(|e| e.to_string())?,
        );
        crate::daemon::write_audit(
            db,
            "external_link_protocol_revoked",
            &format!("protocol={protocol}"),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })
}

/// 重置全部允许清单（Paseo generation guard 的触发点）：清空 + 世代号 +1，
/// 此前弹出的确认框所携带的世代号即刻过期，其"始终允许"写入会被丢弃。
#[tauri::command]
pub async fn cmd_reset_external_link_protocols(app: AppHandle) -> Result<(), String> {
    with_db(&app, |db| {
        write_setting(db, "external_link_allowed_protocols", "[]");
        let next = read_generation(db) + 1;
        write_setting(db, "external_link_allow_generation", &next.to_string());
        crate::daemon::write_audit(
            db,
            "external_link_protocols_reset",
            &format!("generation={next}"),
            &crate::daemon::RiskLevel::L1,
        );
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── 分类与 fail-closed 校验 ──────────────────────────────────

    #[test]
    fn web_urls_classify_as_web() {
        assert_eq!(
            classify_url("https://example.com/a?b=1").unwrap(),
            LinkCategory::Web
        );
        assert_eq!(
            classify_url("http://localhost:8080/x").unwrap(),
            LinkCategory::Web
        );
        assert_eq!(
            classify_url("HTTPS://EXAMPLE.COM").unwrap(),
            LinkCategory::Web
        );
    }

    #[test]
    fn other_schemes_classify_with_lowercased_protocol() {
        assert_eq!(
            classify_url("MAILTO:user@example.com").unwrap(),
            LinkCategory::Protocol("mailto".into())
        );
        assert_eq!(
            classify_url("mailto:user@example.com").unwrap(),
            LinkCategory::Protocol("mailto".into())
        );
        assert_eq!(
            classify_url("vscode://file/x").unwrap(),
            LinkCategory::Protocol("vscode".into())
        );
    }

    #[test]
    fn invalid_urls_are_rejected_fail_closed() {
        // 没有任何协议分隔
        assert!(classify_url("example.com").is_err());
        // 可执行/本地资源类协议一律拒绝（即使格式合法）
        assert!(classify_url("javascript:alert(1)").is_err());
        assert!(classify_url("JAVASCRIPT:alert(1)").is_err());
        assert!(classify_url("data:text/html,x").is_err());
        assert!(classify_url("vbscript:x").is_err());
        assert!(classify_url("file:///c:/x.exe").is_err());
        assert!(classify_url("blob:https://x/y").is_err());
        assert!(classify_url("about:blank").is_err());
        // 空与超长
        assert!(classify_url("   ").is_err());
        let long = format!("https://example.com/{}", "a".repeat(2049));
        assert!(classify_url(&long).is_err());
        // 空格与控制字符（内部空格；trim 不会吃掉的结尾控制符）
        assert!(classify_url("https://exa mple.com").is_err());
        assert!(classify_url("https://exa\nmple.com").is_err());
        assert!(classify_url("https://example.com/\u{0}").is_err());
        // 协议名不合规
        assert!(classify_url("1abc://x").is_err());
        assert!(classify_url("-abc://x").is_err());
        assert!(classify_url(&format!("{}://x", "a".repeat(17))).is_err());
        // http(s) 缺主机名
        assert!(classify_url("https://").is_err());
        assert!(classify_url("https:///path").is_err());
        // http(s) 内嵌凭证
        assert!(classify_url("https://user:pass@example.com").is_err());
        assert!(classify_url("https://user@example.com").is_err());
    }

    #[test]
    fn boundary_lengths_pass() {
        // 恰好 2048 合法（"https://e.com/" 共 14 字符）
        let ok = format!("https://e.com/{}", "a".repeat(2034));
        assert_eq!(ok.len(), 2048);
        assert!(classify_url(&ok).is_ok());
        // 协议名恰 16 字符合法
        assert!(classify_url(&format!("{}://x", "a".repeat(16))).is_ok());
    }

    // ── 决策 ─────────────────────────────────────────────────────

    #[test]
    fn web_always_opens_without_authorization() {
        assert_eq!(decide_open(&LinkCategory::Web, &[]), OpenDecision::OpenNow);
    }

    #[test]
    fn protocol_needs_auth_unless_allowlisted() {
        let allowed = vec!["mailto".to_string()];
        assert_eq!(
            decide_open(&LinkCategory::Protocol("ftp".into()), &allowed),
            OpenDecision::NeedsAuth
        );
        assert_eq!(
            decide_open(&LinkCategory::Protocol("mailto".into()), &allowed),
            OpenDecision::OpenNow
        );
    }

    // ── 允许清单解析 ─────────────────────────────────────────────

    #[test]
    fn parse_allowed_protocols_normalizes_and_dedupes() {
        let json = r#"["MailTo","mailto","FTP","1bad","", "a.b-c+1"]"#;
        assert_eq!(
            parse_allowed_protocols(Some(json)),
            vec![
                "a.b-c+1".to_string(),
                "ftp".to_string(),
                "mailto".to_string()
            ]
        );
    }

    #[test]
    fn parse_allowed_protocols_tolerates_bad_json() {
        assert!(parse_allowed_protocols(Some("not json")).is_empty());
        assert!(parse_allowed_protocols(None).is_empty());
    }

    // ── generation guard ─────────────────────────────────────────

    #[test]
    fn generation_mismatch_drops_stale_write() {
        assert!(check_allow_generation(3, 3).is_ok());
        let err = check_allow_generation(2, 3).unwrap_err();
        assert!(err.contains("过期"), "过期写入应如实说明：{err}");
    }
}
