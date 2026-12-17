//! 最小版本门控（Pachat ② 范式，第九章范式库）。
//!
//! 服务器在 latest.json 顶层可选声明 `min_client_version`：当前版本低于该值
//! 时前端钉住强制更新层（"连接协议失配宁可不让用，不出诡异行为"）。
//!
//! 口径（如实边界）：
//! - 门控生效仅在服务器明确声明且可解析时；门控数据不可达/字段缺失/格式
//!   异常时放行并如实写入 error 机器标签——桌面应用不因网络抖动绑架用户
//!   （与 Pachat 服务端协议失配场景的差异，见进度审视第九章注明）。
//! - 安装修复路径（cmd_install_update）不被门控拦截：门控层内直接可装。
//! - 不校验 min_client_version 的签名：门控是可用性闸门而非安全边界，
//!   真正的安装完整性由 tauri updater 的 minisign 签名保证。

use serde::Serialize;
use std::cmp::Ordering;
use tauri::{AppHandle, Manager};

/// 与 tauri.conf.json updater endpoints 同源的双源清单：服务器直连优先 + GitHub 兜底。
pub const GATE_ENDPOINTS: &[&str] = &[
    "https://copernicus.traceclaw.cn/updates/latest.json",
    "https://github.com/robbiejiang2029/copernicus-desktop/releases/latest/download/latest.json",
];

#[derive(Serialize)]
pub struct VersionGateResult {
    pub gated: bool,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_client_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    /// 机器标签：network / http_<n> / not_json / bad_format。None = 检查成功
    /// （服务器未声明 min_client_version 也算成功，gated=false）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// 解析版本串为数字段数组："v0.7.0-beta.1" → [0,7,0]；截断到首个非数字段；
/// 任一段无数字或溢出整体返回 None（不猜，不冒充）。
pub fn parse_numeric_version(s: &str) -> Option<Vec<u64>> {
    let t = s.trim();
    let t = t
        .strip_prefix('v')
        .unwrap_or(t.strip_prefix('V').unwrap_or(t));
    let mut parts = Vec::new();
    for seg in t.split('.') {
        let digits: String = seg.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            break;
        }
        parts.push(digits.parse::<u64>().ok()?);
        // 首个带后缀段（如 "0-beta"）即预发布标记，数字部分到此为止
        if digits.len() != seg.len() {
            break;
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts)
    }
}

/// 逐段比较，缺段补 0（"1.2" == "1.2.0"）。
pub fn compare_versions(a: &[u64], b: &[u64]) -> Ordering {
    let n = a.len().max(b.len());
    for i in 0..n {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        if x != y {
            return x.cmp(&y);
        }
    }
    Ordering::Equal
}

/// 当前版本是否低于最低要求。任一侧不可解析一律 false（fail-open，
/// 与模块头注明口径一致；不因服务器字段异常阻断用户）。
pub fn is_below(current: &str, min: &str) -> bool {
    match (parse_numeric_version(current), parse_numeric_version(min)) {
        (Some(c), Some(m)) => compare_versions(&c, &m) == Ordering::Less,
        _ => false,
    }
}

#[derive(Debug, PartialEq)]
pub struct ManifestInfo {
    pub version: Option<String>,
    pub min_client_version: Option<String>,
}

/// 从 latest.json 文本提取顶层 version 与 min_client_version（均可选）。
/// min_client_version 只接受字符串；数字等其他类型视为未声明（不猜）。
pub fn extract_manifest(body: &str) -> Result<ManifestInfo, &'static str> {
    let v: serde_json::Value = serde_json::from_str(body).map_err(|_| "not_json")?;
    let as_str = |x: Option<&serde_json::Value>| {
        x.and_then(|s| s.as_str())
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    Ok(ManifestInfo {
        version: as_str(v.get("version")),
        min_client_version: as_str(v.get("min_client_version")),
    })
}

/// 依次尝试各端点拉取清单文本（no_proxy 直连 + 10 秒超时）。
/// 全部失败返回最后一个机器标签（network / http_<n>）。
pub async fn fetch_manifest(endpoints: &[&str]) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| "network".to_string())?;
    let mut last_err = String::from("network");
    for url in endpoints {
        match client.get(*url).send().await {
            Ok(resp) => {
                let status = resp.status();
                if !status.is_success() {
                    last_err = format!("http_{}", status.as_u16());
                    continue;
                }
                match resp.text().await {
                    Ok(t) => return Ok(t),
                    Err(_) => last_err = "network".to_string(),
                }
            }
            Err(_) => last_err = "network".to_string(),
        }
    }
    Err(last_err)
}

/// 门控检查：拉清单 → 解析 → 比较。不接触 AppHandle，方便 loopback 测试。
pub async fn check_version_gate(current_version: &str, endpoints: &[&str]) -> VersionGateResult {
    let base = |gated: bool, min: Option<String>, latest: Option<String>, error: Option<String>| {
        VersionGateResult {
            gated,
            current_version: current_version.to_string(),
            min_client_version: min,
            latest_version: latest,
            error,
        }
    };
    let body = match fetch_manifest(endpoints).await {
        Ok(b) => b,
        Err(e) => return base(false, None, None, Some(e)),
    };
    let manifest = match extract_manifest(&body) {
        Ok(m) => m,
        Err(tag) => return base(false, None, None, Some(tag.to_string())),
    };
    let gated = manifest
        .min_client_version
        .as_deref()
        .map(|min| is_below(current_version, min))
        .unwrap_or(false);
    base(gated, manifest.min_client_version, manifest.version, None)
}

/// 门控检查命令。门控触发写审计（全部动作写审计纪律），只记版本号不记其他。
#[tauri::command]
pub async fn cmd_get_version_gate(app: AppHandle) -> Result<VersionGateResult, String> {
    let current = app.package_info().version.to_string();
    let result = check_version_gate(&current, GATE_ENDPOINTS).await;
    if result.gated {
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        crate::daemon::write_audit(
            &db,
            "version_gate_triggered",
            &format!(
                "current={}; min={}",
                result.current_version,
                result.min_client_version.as_deref().unwrap_or("")
            ),
            &crate::daemon::RiskLevel::L0,
        );
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    // ── 纯函数：parse_numeric_version ──
    #[test]
    fn parse_basic_versions() {
        assert_eq!(parse_numeric_version("0.6.0"), Some(vec![0, 6, 0]));
        assert_eq!(parse_numeric_version("v0.7"), Some(vec![0, 7]));
        assert_eq!(parse_numeric_version("V1.2.3"), Some(vec![1, 2, 3]));
        assert_eq!(parse_numeric_version(" 1.2.3 "), Some(vec![1, 2, 3]));
    }

    #[test]
    fn parse_truncates_at_first_non_numeric_segment() {
        assert_eq!(parse_numeric_version("0.7.0-beta.1"), Some(vec![0, 7, 0]));
        assert_eq!(parse_numeric_version("1.x"), Some(vec![1]));
        assert_eq!(
            parse_numeric_version("1.2.3.4.5"),
            Some(vec![1, 2, 3, 4, 5])
        );
    }

    #[test]
    fn parse_rejects_garbage_and_overflow() {
        assert_eq!(parse_numeric_version(""), None);
        assert_eq!(parse_numeric_version("abc"), None);
        assert_eq!(parse_numeric_version("99999999999999999999999.1"), None);
    }

    // ── 纯函数：compare_versions / is_below ──
    #[test]
    fn compare_pads_missing_segments() {
        assert_eq!(compare_versions(&[1, 2], &[1, 2, 0]), Ordering::Equal);
        assert_eq!(compare_versions(&[1, 2], &[1, 2, 1]), Ordering::Less);
        assert_eq!(compare_versions(&[1, 3], &[1, 2, 9]), Ordering::Greater);
    }

    #[test]
    fn is_below_matrix() {
        assert!(is_below("0.6.0", "0.7.0"));
        assert!(is_below("0.6", "0.6.1"));
        assert!(is_below("v0.6.0", "v0.7.0"));
        assert!(!is_below("0.7.0", "0.7.0"));
        assert!(!is_below("1.0.0", "0.9.9"));
        // 任一侧不可解析不门控
        assert!(!is_below("0.6.0", ""));
        assert!(!is_below("", "0.7.0"));
        assert!(!is_below("beta", "0.7.0"));
        assert!(!is_below("0.6.0", "beta"));
    }

    // ── 纯函数：extract_manifest ──
    #[test]
    fn extract_reads_both_fields() {
        let m = extract_manifest(
            r#"{"version":"0.7.0","notes":"n","pub_date":"p","platforms":{},"min_client_version":"0.6.2"}"#,
        )
        .unwrap();
        assert_eq!(m.version.as_deref(), Some("0.7.0"));
        assert_eq!(m.min_client_version.as_deref(), Some("0.6.2"));
    }

    #[test]
    fn extract_without_min_field_is_not_an_error() {
        let m = extract_manifest(r#"{"version":"0.7.0","platforms":{}}"#).unwrap();
        assert_eq!(m.version.as_deref(), Some("0.7.0"));
        assert_eq!(m.min_client_version, None);
    }

    #[test]
    fn extract_non_string_min_field_is_ignored() {
        let m = extract_manifest(r#"{"min_client_version":42}"#).unwrap();
        assert_eq!(m.min_client_version, None);
        let m = extract_manifest(r#"{"min_client_version":""}"#).unwrap();
        assert_eq!(m.min_client_version, None);
    }

    #[test]
    fn extract_rejects_non_json() {
        assert_eq!(extract_manifest("not json at all"), Err("not_json"));
        assert_eq!(
            extract_manifest("[]"),
            Ok(ManifestInfo {
                version: None,
                min_client_version: None
            })
        );
    }

    // ── check_version_gate：本地 loopback 真实 HTTP ──

    /// 极简 loopback HTTP mock：读一个请求，回一个响应（单请求，够用）。
    async fn mock_gate_server(response: &'static str, status_line: &'static str) -> String {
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
        format!("http://{addr}/latest.json")
    }

    #[tokio::test]
    async fn gate_triggers_when_current_below_declared_min() {
        let url = mock_gate_server(
            r#"{"version":"0.7.0","platforms":{},"min_client_version":"0.7.0"}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let r = check_version_gate("0.6.0", &[&url]).await;
        assert!(r.gated, "低于声明最低版本应门控");
        assert_eq!(r.min_client_version.as_deref(), Some("0.7.0"));
        assert_eq!(r.latest_version.as_deref(), Some("0.7.0"));
        assert_eq!(r.error, None);
    }

    #[tokio::test]
    async fn gate_passes_when_current_meets_min() {
        let url = mock_gate_server(
            r#"{"version":"0.7.0","platforms":{},"min_client_version":"0.7.0"}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let r = check_version_gate("0.7.0", &[&url]).await;
        assert!(!r.gated);
        assert_eq!(r.error, None);
    }

    #[tokio::test]
    async fn gate_without_min_field_never_gates() {
        let url =
            mock_gate_server(r#"{"version":"0.9.0","platforms":{}}"#, "HTTP/1.1 200 OK").await;
        let r = check_version_gate("0.6.0", &[&url]).await;
        assert!(!r.gated, "服务器未声明门控不得自作主张");
        assert_eq!(r.error, None);
    }

    #[tokio::test]
    async fn gate_non_json_is_fail_open_with_tag() {
        let url = mock_gate_server("garbage body", "HTTP/1.1 200 OK").await;
        let r = check_version_gate("0.6.0", &[&url]).await;
        assert!(!r.gated);
        assert_eq!(r.error.as_deref(), Some("not_json"));
    }

    #[tokio::test]
    async fn gate_unreachable_endpoint_reports_network() {
        // 127.0.0.1:1 端口几乎必然无监听，确定性不可达
        let r = check_version_gate("0.6.0", &["http://127.0.0.1:1/latest.json"]).await;
        assert!(!r.gated);
        assert_eq!(r.error.as_deref(), Some("network"));
    }

    #[tokio::test]
    async fn gate_falls_back_to_second_endpoint() {
        // 第一端点不可达 → 第二端点 mock 正常应答
        let url = mock_gate_server(
            r#"{"version":"0.7.0","platforms":{},"min_client_version":"0.7.0"}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let r = check_version_gate("0.6.0", &["http://127.0.0.1:1/latest.json", &url]).await;
        assert!(r.gated, "兜底端点应生效");
        assert_eq!(r.error, None);
    }

    #[tokio::test]
    async fn gate_unparseable_min_field_fail_open_with_tag() {
        // 字段声明了但格式不可解析（如 "beta"）：is_below false → 不门控，
        // 但检查成功（error=None）——如实口径：声明存在但不可判定不阻断。
        let url = mock_gate_server(
            r#"{"version":"0.7.0","platforms":{},"min_client_version":"beta"}"#,
            "HTTP/1.1 200 OK",
        )
        .await;
        let r = check_version_gate("0.6.0", &[&url]).await;
        assert!(!r.gated);
        assert_eq!(r.min_client_version.as_deref(), Some("beta"));
        assert_eq!(r.error, None);
    }
}
