//! 0.7 云端预设目录（成熟范式落地，进度审视第九章）：
//! 连接目录由服务端发布（presets.json），客户端只留白名单校验——新增预设
//! 零客户端改动，但客户端没有执行路径的能力，云端发了也不画假入口（哲学⑪）。
//!
//! 口径（如实边界）：
//! - 双源端点与 updater/版本门控同源：服务器直连优先 + GitHub 兜底；
//!   no_proxy 直连 + 10 秒超时，凭证零暴露（目录里没有任何密钥）。
//! - 客户端白名单校验（fail-closed 按条目）：id 格式、status/category/configMode
//!   枚举、八语言文案结构逐项校验；不合格条目整条拒绝并记机器标签，不猜不修。
//! - 哲学⑪白名单上限：远端条目声明 available/authentication_ready，但 id 不在
//!   本机可执行预设清单（客户端有真实执行路径的预设）内时，一律降级 planned
//!   「正在接入」——前端 planned 卡不渲染配置按钮，天然不冒充可接。
//! - 本地基线为准：与本地预设同 id 的云端条目不覆盖本地（执行能力由客户端说了算）。
//! - fail-open 整体口径：目录不可达/整体格式异常时返回空目录 + 机器标签，
//!   本地静态目录照常渲染，不因网络抖动让用户看到空目录。
//! - 目录内容不落库、不持久化：每次拉取即校验即渲染，撤销=应用重启回本地目录。

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

/// 双源端点（与 tauri.conf.json updater endpoints 同源）：服务器直连优先 + GitHub 兜底。
pub const PRESET_ENDPOINTS: &[(&str, &str)] = &[
    (
        "https://copernicus.traceclaw.cn/presets/presets.json",
        "server",
    ),
    (
        "https://github.com/robbiejiang2029/copernicus-desktop/releases/latest/download/presets.json",
        "github",
    ),
];

/// 客户端八语言（与前端 connector-presets.js localeCodes 一致）。
pub const LOCALES: &[&str] = &["zh-CN", "zh-TW", "en", "ja", "ko", "de", "fr", "es"];

/// 客户端认识的枚举值（白名单：枚举外的值一律拒绝，不猜不扩）。
pub const KNOWN_STATUSES: &[&str] = &["available", "authentication_ready", "planned", "limited"];
pub const KNOWN_CATEGORIES: &[&str] = &[
    "personal_data",
    "china_collaboration",
    "global_collaboration",
    "global_productivity",
    "global_documents",
];
pub const KNOWN_CONFIG_MODES: &[&str] = &[
    "local_folder",
    "app_credentials",
    "oauth",
    "user_controlled",
];

/// 哲学⑪白名单上限：客户端有真实执行路径的预设（连接器配置/通道配置实际存在）。
/// 只有这些 id 允许云端声明 available/authentication_ready；其余一律降级 planned。
pub const LOCAL_EXECUTABLE_PRESETS: &[&str] = &[
    "local_ics",
    "local_eml",
    "feishu",
    "wecom",
    "slack",
    "notion",
    "todoist",
    "linear",
];

/// 单目录条目上限：防垃圾清单撑爆内存（超出部分整条拒绝）。
pub const MAX_PRESETS: usize = 200;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct CloudPreset {
    pub id: String,
    pub status: String,
    pub category: String,
    pub config_mode: String,
    pub name: Map<String, Value>,
    pub description: Map<String, Value>,
}

#[derive(Serialize)]
pub struct CloudCatalogResult {
    /// server / github / unreachable（全部端点不可达）
    pub source: String,
    pub presets: Vec<CloudPreset>,
    /// 与本地目录合并后实际新增的条目数（本地同 id 不计入）
    pub added_count: usize,
    /// 被白名单拒绝的条目数
    pub rejected_count: usize,
    /// 拒绝机器标签（截取前 10 条；格式 {id}:{reason} 或 {reason}）
    pub rejected_reasons: Vec<String>,
    /// 整体失败机器标签：network / http_<n> / not_json / bad_format。None = 拉取成功
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn is_valid_preset_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// 提取八语言文案：对象，至少含一个已知 locale 键，值为非空字符串。
/// 未知键忽略；超出长度上限整条拒绝（name 200 / description 500 字符）。
fn extract_i18n(obj: &Value, max_len: usize) -> Result<Map<String, Value>, &'static str> {
    let map = obj.as_object().ok_or("i18n_not_object")?;
    let mut out = Map::new();
    for locale in LOCALES {
        if let Some(v) = map.get(*locale) {
            let s = v.as_str().ok_or("i18n_not_string")?;
            let s = s.trim();
            if s.is_empty() || s.len() > max_len {
                return Err("i18n_bad_value");
            }
            out.insert(locale.to_string(), Value::String(s.to_string()));
        }
    }
    if out.is_empty() {
        return Err("i18n_no_known_locale");
    }
    Ok(out)
}

/// 校验单个预设条目：返回通过校验的 CloudPreset，失败返回机器标签。
pub fn validate_preset_entry(
    entry: &Value,
    local_executable: &[&str],
) -> Result<CloudPreset, String> {
    let obj = match entry.as_object() {
        Some(o) => o,
        None => return Err("entry_not_object".to_string()),
    };
    let id = match obj.get("id").and_then(|v| v.as_str()) {
        Some(id) if is_valid_preset_id(id) => id.to_string(),
        _ => return Err("bad_id".to_string()),
    };
    let fail = |reason: &str| format!("{}:{}", id, reason);
    let status = match obj.get("status").and_then(|v| v.as_str()) {
        Some(s) if KNOWN_STATUSES.contains(&s) => s.to_string(),
        _ => return Err(fail("bad_status")),
    };
    let category = match obj.get("category").and_then(|v| v.as_str()) {
        Some(c) if KNOWN_CATEGORIES.contains(&c) => c.to_string(),
        _ => return Err(fail("bad_category")),
    };
    let config_mode = match obj.get("configMode").and_then(|v| v.as_str()) {
        Some(m) if KNOWN_CONFIG_MODES.contains(&m) => m.to_string(),
        _ => return Err(fail("bad_config_mode")),
    };
    let name = extract_i18n(obj.get("name").unwrap_or(&Value::Null), 200).map_err(|e| fail(e))?;
    let description =
        extract_i18n(obj.get("description").unwrap_or(&Value::Null), 500).map_err(|e| fail(e))?;
    // 哲学⑪白名单上限：客户端没有执行路径的预设，云端声称可接也不算数
    let status = if (status == "available" || status == "authentication_ready")
        && !local_executable.contains(&id.as_str())
    {
        "planned".to_string()
    } else {
        status
    };
    Ok(CloudPreset {
        id,
        status,
        category,
        config_mode,
        name,
        description,
    })
}

/// 解析并校验整份云端目录（纯函数，便于单测）。
/// 返回（通过校验的预设、拒绝数、拒绝机器标签）。整体格式异常返回 Err。
pub fn validate_catalog(
    body: &str,
    local_executable: &[&str],
) -> Result<(Vec<CloudPreset>, usize, Vec<String>), &'static str> {
    let v: Value = serde_json::from_str(body).map_err(|_| "not_json")?;
    let arr = v
        .get("presets")
        .and_then(|p| p.as_array())
        .ok_or("bad_format")?;
    let mut accepted = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut rejected_count = 0usize;
    let mut reasons = Vec::new();
    for entry in arr.iter().take(MAX_PRESETS) {
        match validate_preset_entry(entry, local_executable) {
            Ok(p) => {
                if !seen_ids.insert(p.id.clone()) {
                    rejected_count += 1;
                    if reasons.len() < 10 {
                        reasons.push(format!("{}:duplicate", p.id));
                    }
                    continue;
                }
                accepted.push(p);
            }
            Err(reason) => {
                rejected_count += 1;
                if reasons.len() < 10 {
                    reasons.push(reason);
                }
            }
        }
    }
    Ok((accepted, rejected_count, reasons))
}

/// 依次尝试各端点拉取目录文本（no_proxy 直连 + 10 秒超时），
/// 返回（文本、来源标签）。全部失败返回最后一个机器标签。
pub async fn fetch_catalog(endpoints: &[(&str, &str)]) -> Result<(String, String), String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| "network".to_string())?;
    let mut last_err = String::from("network");
    for (url, source) in endpoints {
        match client.get(*url).send().await {
            Ok(resp) => {
                let status = resp.status();
                if !status.is_success() {
                    last_err = format!("http_{}", status.as_u16());
                    continue;
                }
                match resp.text().await {
                    Ok(t) => return Ok((t, source.to_string())),
                    Err(_) => last_err = "network".to_string(),
                }
            }
            Err(_) => last_err = "network".to_string(),
        }
    }
    Err(last_err)
}

/// 云端目录刷新：拉取 → 白名单校验 → 合并口径统计。整体 fail-open：
/// 不可达/格式异常返回空目录 + 机器标签，前端保留本地静态目录。
pub async fn refresh_cloud_presets(
    endpoints: &[(&str, &str)],
    local_ids: &[&str],
) -> CloudCatalogResult {
    let (body, source) = match fetch_catalog(endpoints).await {
        Ok(r) => r,
        Err(e) => {
            return CloudCatalogResult {
                source: "unreachable".to_string(),
                presets: Vec::new(),
                added_count: 0,
                rejected_count: 0,
                rejected_reasons: Vec::new(),
                error: Some(e),
            }
        }
    };
    match validate_catalog(&body, local_ids) {
        Ok((presets, rejected_count, reasons)) => {
            let added = presets
                .iter()
                .filter(|p| !local_ids.contains(&p.id.as_str()))
                .count();
            CloudCatalogResult {
                source,
                presets,
                added_count: added,
                rejected_count,
                rejected_reasons: reasons,
                error: None,
            }
        }
        Err(tag) => CloudCatalogResult {
            source,
            presets: Vec::new(),
            added_count: 0,
            rejected_count: 0,
            rejected_reasons: Vec::new(),
            error: Some(tag.to_string()),
        },
    }
}

/// 云端预设目录刷新命令。写审计（L0，只记来源与计数，不记目录内容）。
#[tauri::command]
pub async fn cmd_fetch_cloud_presets(app: AppHandle) -> Result<CloudCatalogResult, String> {
    let result = refresh_cloud_presets(PRESET_ENDPOINTS, LOCAL_EXECUTABLE_PRESETS).await;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    crate::daemon::write_audit(
        &db,
        "cloud_presets_refreshed",
        &format!(
            "source={}; accepted={}; added={}; rejected={}; error={}",
            result.source,
            result.presets.len(),
            result.added_count,
            result.rejected_count,
            result.error.as_deref().unwrap_or("")
        ),
        &crate::daemon::RiskLevel::L0,
    );
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const EXEC: &[&str] = &[
        "local_ics",
        "local_eml",
        "feishu",
        "wecom",
        "slack",
        "notion",
        "todoist",
        "linear",
    ];

    fn preset_json(id: &str, status: &str, extra: &str) -> String {
        format!(
            r#"{{"id":"{id}","status":"{status}","category":"china_collaboration","configMode":"oauth",
              "name":{{"zh-CN":"测试预设","en":"Test preset"}},
              "description":{{"zh-CN":"测试描述","en":"Test description"}}{extra}}}"#
        )
    }

    // ── 纯函数：is_valid_preset_id ──
    #[test]
    fn preset_id_whitelist_format() {
        assert!(is_valid_preset_id("feishu"));
        assert!(is_valid_preset_id("ding_talk_2"));
        assert!(!is_valid_preset_id(""));
        assert!(!is_valid_preset_id("Feishu"));
        assert!(!is_valid_preset_id("has space"));
        assert!(!is_valid_preset_id("injection;x"));
        assert!(!is_valid_preset_id(&"a".repeat(65)));
        assert!(is_valid_preset_id(&"a".repeat(64)));
    }

    // ── 纯函数：validate_preset_entry ──
    #[test]
    fn entry_accepts_valid_preset() {
        let v: Value = serde_json::from_str(&preset_json("ding_talk", "planned", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.id, "ding_talk");
        assert_eq!(p.status, "planned");
        assert_eq!(
            p.name.get("zh-CN").and_then(|s| s.as_str()),
            Some("测试预设")
        );
    }

    #[test]
    fn entry_rejects_bad_enums() {
        let v: Value = serde_json::from_str(&preset_json("x1", "super_ready", "")).unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x1:bad_status"
        );
        let v: Value = serde_json::from_str(&preset_json("x2", "planned", "")).unwrap();
        let v = serde_json::Value::Object({
            let mut o = v.as_object().unwrap().clone();
            o.insert("category".into(), Value::String("no_such_category".into()));
            o
        });
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x2:bad_category"
        );
    }

    #[test]
    fn entry_rejects_bad_id_and_non_object() {
        let v: Value = serde_json::from_str(r#"{"id":"BAD ID","status":"planned","category":"china_collaboration","configMode":"oauth"}"#).unwrap();
        assert_eq!(validate_preset_entry(&v, EXEC).unwrap_err(), "bad_id");
        let v: Value = serde_json::from_str(r#"[1,2,3]"#).unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "entry_not_object"
        );
    }

    #[test]
    fn entry_rejects_bad_i18n() {
        // name 缺失（非对象）
        let v: Value = serde_json::from_str(
            r#"{"id":"x3","status":"planned","category":"china_collaboration","configMode":"oauth","description":{"zh-CN":"d"}}"#,
        )
        .unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x3:i18n_not_object"
        );
        // name 是字符串不是对象
        let v: Value = serde_json::from_str(
            r#"{"id":"x4","status":"planned","category":"china_collaboration","configMode":"oauth","name":"名字","description":{"zh-CN":"d"}}"#,
        )
        .unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x4:i18n_not_object"
        );
        // 空文案
        let v: Value = serde_json::from_str(
            r#"{"id":"x5","status":"planned","category":"china_collaboration","configMode":"oauth","name":{"zh-CN":"  "},"description":{"zh-CN":"d"}}"#,
        )
        .unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x5:i18n_bad_value"
        );
        // 超长 description
        let long = "a".repeat(501);
        let body = r#"{"id":"x6","status":"planned","category":"china_collaboration","configMode":"oauth","name":{"zh-CN":"n"},"description":{"zh-CN":""#.to_string()
            + &long + r#""}}"#;
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            validate_preset_entry(&v, EXEC).unwrap_err(),
            "x6:i18n_bad_value"
        );
    }

    // ── 哲学⑪白名单上限：无执行路径的预设一律降级 planned ──
    #[test]
    fn entry_downgrades_unknown_id_claiming_available() {
        // notion 已接线真实同步（Notion 通道 Search API），不再是"无执行路径"样本；
        // 降级样本改用仍为 planned 的 gmail。
        let v: Value = serde_json::from_str(&preset_json("gmail", "available", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(
            p.status, "planned",
            "客户端无执行路径，云端声称 available 也降级 planned"
        );
        let v: Value =
            serde_json::from_str(&preset_json("microsoft_365", "authentication_ready", ""))
                .unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "planned");
    }

    #[test]
    fn entry_keeps_status_for_locally_executable_id() {
        let v: Value =
            serde_json::from_str(&preset_json("slack", "authentication_ready", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "authentication_ready");
        let v: Value = serde_json::from_str(&preset_json("local_ics", "available", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "available");
        // notion 已接线真实同步（官方 Search API 只读），云端声称 available 如实保留。
        let v: Value = serde_json::from_str(&preset_json("notion", "available", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "available");
        // todoist/linear 已接线真实同步（官方 REST/GraphQL 只读），云端声称可接如实保留。
        let v: Value = serde_json::from_str(&preset_json("todoist", "available", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "available");
        let v: Value =
            serde_json::from_str(&preset_json("linear", "authentication_ready", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "authentication_ready");
        // planned 保持 planned
        let v: Value = serde_json::from_str(&preset_json("wecom", "planned", "")).unwrap();
        let p = validate_preset_entry(&v, EXEC).unwrap();
        assert_eq!(p.status, "planned");
    }

    // ── 纯函数：validate_catalog ──
    #[test]
    fn catalog_accepts_valid_and_counts_rejected() {
        let body = format!(
            r#"{{"presets":[{},{}]}}"#,
            preset_json("ding_talk", "planned", ""),
            preset_json("Feishu Bad", "planned", "")
        );
        let (accepted, rejected, reasons) = validate_catalog(&body, EXEC).unwrap();
        assert_eq!(accepted.len(), 1);
        assert_eq!(rejected, 1);
        // id 本身不合法时，机器标签不带 id 前缀（垃圾 id 不进标签，防注入）
        assert_eq!(reasons, vec!["bad_id".to_string()]);
    }

    #[test]
    fn catalog_rejects_duplicate_ids() {
        let body = format!(
            r#"{{"presets":[{},{}]}}"#,
            preset_json("ding_talk", "planned", ""),
            preset_json("ding_talk", "planned", "")
        );
        let (accepted, rejected, reasons) = validate_catalog(&body, EXEC).unwrap();
        assert_eq!(accepted.len(), 1);
        assert_eq!(rejected, 1);
        assert_eq!(reasons, vec!["ding_talk:duplicate".to_string()]);
    }

    #[test]
    fn catalog_rejects_non_json_and_bad_structure() {
        assert_eq!(validate_catalog("garbage", EXEC), Err("not_json"));
        assert_eq!(validate_catalog(r#"[]"#, EXEC), Err("bad_format"));
        assert_eq!(
            validate_catalog(r#"{"presets":"no"}"#, EXEC),
            Err("bad_format")
        );
        assert_eq!(validate_catalog(r#"{"other":1}"#, EXEC), Err("bad_format"));
    }

    #[test]
    fn catalog_empty_presets_array_is_valid() {
        let (accepted, rejected, reasons) = validate_catalog(r#"{"presets":[]}"#, EXEC).unwrap();
        assert!(accepted.is_empty());
        assert_eq!(rejected, 0);
        assert!(reasons.is_empty());
    }

    // ── refresh_cloud_presets：loopback 真实 HTTP ──

    /// 极简 loopback HTTP mock（与 version_gate 测试同款）。
    async fn mock_server(response: &'static str, status_line: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf).await;
            let reply = format!(
                "{status_line}\r\nContent-Length: {}\r\nContent-Type: application/json\r\n\r\n{response}",
                response.len()
            );
            stream.write_all(reply.as_bytes()).await.unwrap();
        });
        format!("http://{addr}/presets.json")
    }

    #[tokio::test]
    async fn refresh_accepts_valid_catalog_from_first_endpoint() {
        let body = format!(
            r#"{{"presets":[{}]}}"#,
            preset_json("ding_talk", "planned", "")
        );
        let boxed: &'static str = Box::leak(body.into_boxed_str());
        let url = mock_server(boxed, "HTTP/1.1 200 OK").await;
        let r = refresh_cloud_presets(&[(&url, "server")], EXEC).await;
        assert_eq!(r.source, "server");
        assert_eq!(r.error, None);
        assert_eq!(r.presets.len(), 1);
        assert_eq!(r.added_count, 1, "ding_talk 不在本地基线，计新增");
        assert_eq!(r.rejected_count, 0);
    }

    #[tokio::test]
    async fn refresh_falls_back_to_second_endpoint_with_source_label() {
        let body = format!(
            r#"{{"presets":[{}]}}"#,
            preset_json("feishu", "planned", "")
        );
        let boxed: &'static str = Box::leak(body.into_boxed_str());
        let url = mock_server(boxed, "HTTP/1.1 200 OK").await;
        let r = refresh_cloud_presets(
            &[
                ("http://127.0.0.1:1/presets.json", "server"),
                (&url, "github"),
            ],
            EXEC,
        )
        .await;
        assert_eq!(r.source, "github", "第一端点不可达应落兜底端点并如实标来源");
        assert_eq!(r.error, None);
        assert_eq!(r.added_count, 0, "feishu 在本地基线内，不计新增");
    }

    #[tokio::test]
    async fn refresh_not_json_is_fail_open_with_tag() {
        let url = mock_server("garbage body", "HTTP/1.1 200 OK").await;
        let r = refresh_cloud_presets(&[(&url, "server")], EXEC).await;
        assert_eq!(r.source, "server");
        assert_eq!(r.error.as_deref(), Some("not_json"));
        assert!(r.presets.is_empty());
    }

    #[tokio::test]
    async fn refresh_bad_structure_is_fail_open_with_tag() {
        let url = mock_server(r#"{"presets":"no"}"#, "HTTP/1.1 200 OK").await;
        let r = refresh_cloud_presets(&[(&url, "server")], EXEC).await;
        assert_eq!(r.error.as_deref(), Some("bad_format"));
        assert!(r.presets.is_empty());
    }

    #[tokio::test]
    async fn refresh_unreachable_reports_network_and_empty_catalog() {
        let r = refresh_cloud_presets(&[("http://127.0.0.1:1/presets.json", "server")], EXEC).await;
        assert_eq!(r.source, "unreachable");
        assert_eq!(r.error.as_deref(), Some("network"));
        assert!(r.presets.is_empty());
        assert_eq!(r.added_count, 0);
    }

    #[tokio::test]
    async fn refresh_rejects_entries_but_keeps_valid_ones() {
        let body = format!(
            r#"{{"presets":[{},{}]}}"#,
            preset_json("ding_talk", "planned", ""),
            preset_json("ding_talk", "planned", "")
        );
        let boxed: &'static str = Box::leak(body.into_boxed_str());
        let url = mock_server(boxed, "HTTP/1.1 200 OK").await;
        let r = refresh_cloud_presets(&[(&url, "server")], EXEC).await;
        assert_eq!(r.presets.len(), 1);
        assert_eq!(r.rejected_count, 1);
        assert_eq!(r.rejected_reasons, vec!["ding_talk:duplicate".to_string()]);
        assert_eq!(r.error, None);
    }
}
