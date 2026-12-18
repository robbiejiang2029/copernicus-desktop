//! 更新放量策略（Paseo ④ app-update-pacing/rollout 范式，第九章范式库）。
//!
//! 服务器在 latest.json 顶层可选声明 `rollout_percent`（0–100 整数）：
//! 新版本不一次性推给全部用户，而是按机器稳定桶位分批放量。
//!
//! 口径（如实边界）：
//! - 桶位 = 稳定安装 ID 的 FNV-1a 64 位哈希 mod 100，同一台机器跨重启、
//!   跨版本桶位不变；放量比例上调时先期用户始终包含在内（0–9 ⊂ 0–49）。
//! - 放量只影响「是否主动提供更新」，不阻断安装修复路径：cmd_install_update
//!   不做放量拦截（与最小版本门控的修复路径不被拦截同口径；门控触发时
//!   用户必须能装上修复版，不受放量影响）。
//! - 字段未声明/类型异常/超出 0–100 → 视为未声明，fail-open 放行（与
//!   version_gate 口径一致：不因服务器配置异常吞掉用户的更新）。
//! - 清单不可达时 fail-open 放行并落机器标签（network/http_<n>/not_json），
//!   不因网络抖动让用户错过更新。
//! - 放量拦截不冒充"已是最新"：返回独立的放量态，前端如实展示
//!   「已发布、分批放量中、尚未轮到本机」，可稍后再查。
//! - 未在放量批次内写审计 update_rollout_deferred（L0，只记桶位与比例）。

use std::path::Path;

/// FNV-1a 64 位哈希（无依赖、跨平台稳定，Rust 默认哈希不保证跨版本稳定故不用）。
pub fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// 稳定桶位 0–99：同一安装 ID 恒得同一桶位。
pub fn rollout_bucket(install_id: &str) -> u32 {
    (fnv1a64(install_id.as_bytes()) % 100) as u32
}

/// 桶位是否已轮到：bucket < percent。percent=100 全量放行，0 全不放。
pub fn rollout_allows(bucket: u32, percent: u32) -> bool {
    bucket < percent
}

/// 从 latest.json 顶层提取可选 `rollout_percent`。
/// 只接受 0–100 整数；负数/浮点/字符串/布尔/越界一律视为未声明（不猜，fail-open）。
pub fn extract_rollout_percent(body: &str) -> Result<Option<u32>, &'static str> {
    let v: serde_json::Value = serde_json::from_str(body).map_err(|_| "not_json")?;
    match v.get("rollout_percent") {
        Some(serde_json::Value::Number(n)) => {
            let p = n.as_i64().filter(|p| (0..=100).contains(p));
            Ok(p.map(|p| p as u32))
        }
        _ => Ok(None),
    }
}

/// 校验既有安装 ID 文件内容：非空、长度 ≤128、字符限 [0-9a-f-]
/// （防被外部写入垃圾/超长内容）。不合格式视为无 ID，重新生成。
fn is_valid_install_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// 读取或创建稳定安装 ID（app_data_dir/install_id，32 位十六进制）。
/// 随机性来源：时间纳秒 + 进程号过 SHA-256（sha2 已有依赖，无新增）。
/// 单机一次性生成后持久化，桶位从此恒定。
pub fn get_or_create_install_id(dir: &Path) -> std::io::Result<String> {
    let path = dir.join("install_id");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        let id = raw.trim();
        if is_valid_install_id(id) {
            return Ok(id.to_string());
        }
    }
    let pid = std::process::id() as u64;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut hasher = sha2::Sha256::new();
    use sha2::Digest;
    hasher.update(nanos.to_le_bytes());
    hasher.update(pid.to_le_bytes());
    hasher.update(b"copernicus-install-id");
    let digest = hasher.finalize();
    let id: String = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
    std::fs::create_dir_all(dir)?;
    std::fs::write(&path, &id)?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── 纯函数：fnv1a64 ──
    #[test]
    fn fnv1a64_known_vectors() {
        // FNV-1a 64 位标准测试向量
        assert_eq!(fnv1a64(b""), 0xcbf29ce484222325);
        assert_eq!(fnv1a64(b"a"), 0xaf63dc4c8601ec8c);
        assert_eq!(fnv1a64(b"foobar"), 0x85944171f73967e8);
    }

    // ── 纯函数：rollout_bucket ──
    #[test]
    fn bucket_is_deterministic_and_in_range() {
        for id in [
            "a",
            "install-1234",
            "deadbeef-0011-2233",
            "长字符串安装标识🚀",
        ] {
            let b1 = rollout_bucket(id);
            let b2 = rollout_bucket(id);
            assert_eq!(b1, b2, "同一 ID 桶位必须恒定");
            assert!(b1 < 100, "桶位必须落在 0–99");
        }
    }

    #[test]
    fn buckets_are_reasonably_spread() {
        // 256 个合成 ID 至少覆盖 60 个不同桶位（数学期望 ~100 个，取宽松下限防退化）
        let mut seen = std::collections::HashSet::new();
        for i in 0..256u32 {
            seen.insert(rollout_bucket(&format!("install-{i:04}")));
        }
        assert!(seen.len() >= 60, "桶位分布严重退化: {}", seen.len());
    }

    // ── 纯函数：rollout_allows ──
    #[test]
    fn allows_boundaries() {
        assert!(!rollout_allows(0, 0), "0% 不放任何机器");
        assert!(rollout_allows(0, 1), "桶 0 在 1% 内");
        assert!(!rollout_allows(1, 1), "桶 1 不在 1% 内");
        assert!(rollout_allows(99, 100), "100% 全量放行");
        assert!(!rollout_allows(50, 50), "50% 恰好不含桶 50");
        assert!(rollout_allows(49, 50));
    }

    // ── 纯函数：extract_rollout_percent ──
    #[test]
    fn extract_reads_declared_percent() {
        let body = r#"{"version":"0.7.0","platforms":{},"rollout_percent":10}"#;
        assert_eq!(extract_rollout_percent(body).unwrap(), Some(10));
        let body = r#"{"version":"0.7.0","platforms":{},"rollout_percent":0}"#;
        assert_eq!(extract_rollout_percent(body).unwrap(), Some(0));
        let body = r#"{"version":"0.7.0","platforms":{},"rollout_percent":100}"#;
        assert_eq!(extract_rollout_percent(body).unwrap(), Some(100));
    }

    #[test]
    fn extract_missing_field_is_none_not_error() {
        let body = r#"{"version":"0.7.0","platforms":{}}"#;
        assert_eq!(extract_rollout_percent(body).unwrap(), None);
    }

    #[test]
    fn extract_invalid_types_are_ignored_fail_open() {
        for body in [
            r#"{"rollout_percent":-1}"#,
            r#"{"rollout_percent":10.5}"#,
            r#"{"rollout_percent":"10"}"#,
            r#"{"rollout_percent":true}"#,
            r#"{"rollout_percent":101}"#,
            r#"{"rollout_percent":null}"#,
            r#"{"rollout_percent":[]}"#,
        ] {
            assert_eq!(
                extract_rollout_percent(body).unwrap(),
                None,
                "非法值 {body} 必须视为未声明"
            );
        }
    }

    #[test]
    fn extract_rejects_non_json() {
        assert_eq!(extract_rollout_percent("not json"), Err("not_json"));
        // 数组也是合法 JSON 但顶层无字段 → 未声明（不报错，与门控口径一致）
        assert_eq!(extract_rollout_percent("[]").unwrap(), None);
    }

    // ── 安装 ID：真实文件系统 ──
    #[test]
    fn install_id_created_once_and_stable() {
        let dir =
            std::env::temp_dir().join(format!("copernicus-rollout-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let id1 = get_or_create_install_id(&dir).unwrap();
        assert_eq!(id1.len(), 32, "ID 应为 16 字节 SHA-256 的 32 位十六进制");
        assert!(id1.chars().all(|c| c.is_ascii_hexdigit()));
        let id2 = get_or_create_install_id(&dir).unwrap();
        assert_eq!(id1, id2, "第二次读取必须返回同一 ID（桶位稳定的前提）");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_id_regenerates_on_garbage_content() {
        let dir = std::env::temp_dir().join(format!(
            "copernicus-rollout-test-garbage-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("install_id"), "not a valid id!! 垃圾内容").unwrap();
        let id = get_or_create_install_id(&dir).unwrap();
        assert!(
            id.chars().all(|c| c.is_ascii_hexdigit()),
            "垃圾内容应触发重新生成"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_id_accepts_preexisting_valid_id() {
        let dir = std::env::temp_dir().join(format!(
            "copernicus-rollout-test-prevalid-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("install_id"), "0123abcd0123abcd0123abcd0123abcd").unwrap();
        let id = get_or_create_install_id(&dir).unwrap();
        assert_eq!(
            id, "0123abcd0123abcd0123abcd0123abcd",
            "既有合法 ID 不得覆盖"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── 端到端：放量判定 ──
    #[test]
    fn end_to_end_defer_and_include() {
        let body = r#"{"version":"0.7.0","rollout_percent":10}"#;
        let percent = extract_rollout_percent(body).unwrap().unwrap();
        let id = get_or_create_install_id(&std::env::temp_dir().join(format!(
            "copernicus-rollout-test-e2e-{}",
            std::process::id()
        )))
        .unwrap();
        let bucket = rollout_bucket(&id);
        let included = rollout_allows(bucket, percent);
        // 判定必须自洽：included ⇔ bucket < percent
        assert_eq!(included, bucket < percent);
    }
}
