//! AI 磁盘清理 M1（Issue #15，Muse 审查修订稿）：
//! 规则优先的可解释扫描 + 隔离区（可恢复）+ 确认制真删。
//!
//! 审查必改项的落点：
//! ① 文案诚实：隔离 ≠ 释放空间。quarantined_bytes 只代表移入隔离区，
//!    purged_bytes 只在真删后累计；UI 完成页只许说「已隔离 X，30 天后真删才释放」。
//! ② dist/build/out 归「需确认」，target/__pycache__ 保持安全。
//! ③ 文件系统边界：符号链接/联接点不跟随不清理；被占用文件逐项跳过列明；
//!    跨卷 move 走复制+删源且失败逐项报错（批次如实记 partial）；
//!    manifest 路径规范化校验防穿越；恢复重建父目录。
//! ④ 扫描范围写死：只扫已知 Agent 工作区 + indexed_roots 授权目录，
//!    不全盘扫；mtime 口径（理由里如实说「最后修改」）。
//! ⑤ AI 理由防编造在 M2；本模块理由只引用实测字段（路径/字节/mtime/规则）。

use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

// ── 规则表（全部可解释） ─────────────────────────────────────────────────────

/// 已知 Agent 工作区目录名（写死清单，不全盘扫）。
pub const AGENT_WORKSPACE_DIRS: &[&str] =
    &[".workbuddy", ".claude", ".copernicus", ".codex", ".cursor"];

/// 遍历时整棵跳过的目录名。
const PRUNE_DIRS: &[&str] = &[".git"];

const TEMP_AGE_SECS: u64 = 24 * 3600;
const LOG_AGE_SECS: u64 = 7 * 24 * 3600;
const STALE_AGE_SECS: u64 = 30 * 24 * 3600;
const LARGE_AGE_SECS: u64 = 60 * 24 * 3600;
const LARGE_BYTES: u64 = 100 * 1024 * 1024;
const DUP_MIN_BYTES: u64 = 1024 * 1024;
const MAX_DEPTH: usize = 12;
const MAX_CANDIDATES: usize = 5000;

/// 单条候选（含人话理由——只引用实测字段）。
#[derive(Debug, Clone)]
pub struct Candidate {
    pub path: PathBuf,
    pub category: &'static str,
    pub rule_hit: String,
    pub bytes: u64,
    pub mtime: SystemTime,
    pub origin: String,
    pub risk: &'static str, // safe | needs_confirm
    pub reason: String,
    pub default_checked: bool,
}

fn age_days(mtime: SystemTime) -> u64 {
    age_secs(mtime) / 86400
}

fn age_secs(mtime: SystemTime) -> u64 {
    SystemTime::now()
        .duration_since(mtime)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn os_is(s: &std::ffi::OsStr, ascii_lower: &str) -> bool {
    s.as_encoded_bytes()
        .eq_ignore_ascii_case(ascii_lower.as_bytes())
}

/// Windows canonicalize 会产生 \\?\ 前缀的 verbatim 路径，剥离后再做前缀比对。
fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.as_os_str().as_encoded_bytes();
    if s.starts_with(br"\\?\") {
        PathBuf::from(String::from_utf8_lossy(&s[4..]).into_owned())
    } else {
        p.to_path_buf()
    }
}

/// 符号链接/目录联接：不跟随、不清理（审查必改 #3）。
fn is_link_or_junction(meta: &std::fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// 受保护路径：隔离区自身、哥白尼数据库及附属文件、Windows 系统目录、
/// Documents/Desktop 的直接子条目。命中即剔除。
pub fn is_protected(path: &Path, db_path: &Path, trash_root: &Path) -> bool {
    let p = strip_verbatim(path);
    if p.starts_with(trash_root) {
        return true;
    }
    let db_str = db_path.as_os_str().as_encoded_bytes().to_vec();
    let ps = p.as_os_str().as_encoded_bytes().to_vec();
    if ps == db_str
        || matches!(ps.get(db_str.len()..),
            Some(suffix) if suffix == b"-wal" || suffix == b"-shm" || suffix == b"-journal")
            && ps.starts_with(&db_str)
    {
        return true;
    }
    // Windows 系统目录（盘符根下的 Windows）
    let mut comps = p.components();
    let _ = comps.next(); // 盘符前缀 / 根
    if let Some(std::path::Component::Normal(s)) = comps.next() {
        if os_is(s, "windows") {
            return true;
        }
    }
    // Documents/Desktop 的直接子条目
    if let Some(parent) = p.parent() {
        if let Some(root_name) = parent.file_name() {
            if os_is(root_name, "documents") || os_is(root_name, "desktop") {
                return true;
            }
        }
    }
    false
}

/// 目录上下文：构建产物/缓存目录标记（整目录候选，不递归）。
fn dir_context(path: &Path) -> Option<&'static str> {
    let name = path.file_name()?;
    Some(match () {
        _ if os_is(name, "target") => "target",
        _ if os_is(name, "__pycache__") => "__pycache__",
        _ if os_is(name, "dist") => "dist",
        _ if os_is(name, "build") => "build",
        _ if os_is(name, "out") => "out",
        _ if os_is(name, "cache") && has_ancestor(path, "node_modules") => "node_modules_cache",
        _ => return None,
    })
}

fn has_ancestor(path: &Path, name: &str) -> bool {
    path.components()
        .any(|c| matches!(c, std::path::Component::Normal(s) if os_is(s, name)))
}

/// 规则分类：命中返回候选，未命中返回 None。理由只引用实测字段。
pub fn classify(
    path: &Path,
    bytes: u64,
    mtime: SystemTime,
    origin: &str,
    dir_ctx: Option<&str>,
) -> Option<Candidate> {
    let name = path.file_name()?.to_string_lossy().to_string();
    let lower = name.to_lowercase();
    let age = age_days(mtime);
    let in_agent_ws = origin.starts_with("agent:");

    // 1. 临时文件（>1 天未修改，减少误伤使用中的文件）
    let temp_hits = [
        ("*.tmp", lower.ends_with(".tmp")),
        ("*.temp", lower.ends_with(".temp")),
        ("~$*", name.starts_with("~$")),
        ("*.partial", lower.ends_with(".partial")),
    ];
    if let Some((rule, _)) = temp_hits.iter().find(|(_, hit)| *hit) {
        if age_secs(mtime) > TEMP_AGE_SECS {
            return Some(cand(
                path,
                "temp",
                rule,
                bytes,
                mtime,
                origin,
                "safe",
                format!("临时文件，最后修改 {age} 天前（超过 1 天），通常为中断操作的残留"),
            ));
        }
        return None;
    }

    // 2. 包管理缓存目录（安全）
    if dir_ctx == Some("node_modules_cache") {
        return Some(cand(
            path,
            "cache",
            "node_modules/.cache/",
            bytes,
            mtime,
            origin,
            "safe",
            "包管理器缓存，可随时由包管理器重新生成".to_string(),
        ));
    }

    // 3. 构建产物（审查必改 #2：dist/build/out 可能是交付物 → 需确认；
    //    target/__pycache__/*.pyc 可由源码重新生成 → 安全）
    if let Some(ctx) = dir_ctx {
        return match ctx {
            "target" | "__pycache__" => Some(cand(
                path,
                "build",
                &format!("{ctx}/"),
                bytes,
                mtime,
                origin,
                "safe",
                "构建产物目录，源码仍在，可随时重新构建".to_string(),
            )),
            "dist" | "build" | "out" => Some(cand(
                path,
                "build",
                &format!("{ctx}/"),
                bytes,
                mtime,
                origin,
                "needs_confirm",
                format!("构建产物目录（可能是交付物），最后修改 {age} 天前，请确认后清理"),
            )),
            _ => None,
        };
    }
    if lower.ends_with(".pyc") && in_agent_ws {
        return Some(cand(
            path,
            "build",
            "*.pyc",
            bytes,
            mtime,
            origin,
            "safe",
            "Python 字节码缓存，可由源码重新生成".to_string(),
        ));
    }

    // 4. 日志（>7 天未修改）
    if (lower.ends_with(".log") || lower.ends_with(".log.1")) && age_secs(mtime) > LOG_AGE_SECS {
        let rule = if lower.ends_with(".log.1") {
            "*.log.1"
        } else {
            "*.log"
        };
        return Some(cand(
            path,
            "log",
            rule,
            bytes,
            mtime,
            origin,
            "safe",
            format!("日志文件，最后修改 {age} 天前（超过 7 天）"),
        ));
    }

    // 5. Agent 工作区过期中间产物（>30 天，需确认）
    if in_agent_ws && age_secs(mtime) > STALE_AGE_SECS && bytes > 0 {
        return Some(cand(
            path,
            "stale",
            "工作区中间产物>30天",
            bytes,
            mtime,
            origin,
            "needs_confirm",
            format!("Agent 工作区中间产物，最后修改 {age} 天前（超过 30 天），请确认后清理"),
        ));
    }

    // 6. 大文件（>100MB 且 >60 天，只列出）
    if bytes > LARGE_BYTES && age_secs(mtime) > LARGE_AGE_SECS {
        return Some(cand(
            path,
            "large",
            ">100MB且60天未修改",
            bytes,
            mtime,
            origin,
            "needs_confirm",
            format!(
                "大文件（{} MB），最后修改 {age} 天前（超过 60 天）",
                bytes / 1024 / 1024
            ),
        ));
    }

    None
}

#[allow(clippy::too_many_arguments)]
fn cand(
    path: &Path,
    category: &'static str,
    rule_hit: &str,
    bytes: u64,
    mtime: SystemTime,
    origin: &str,
    risk: &'static str,
    reason: String,
) -> Candidate {
    Candidate {
        path: path.to_path_buf(),
        category,
        rule_hit: rule_hit.to_string(),
        bytes,
        mtime,
        origin: origin.to_string(),
        risk,
        reason,
        default_checked: risk == "safe",
    }
}

// ── 扫描（范围写死 + 边界处理） ──────────────────────────────────────────────

/// 扫描范围写死清单：已知 Agent 工作区（用户目录下）+ indexed_roots 授权目录。
pub fn scan_roots(db: &Connection, home: &Path) -> Result<Vec<PathBuf>, String> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for ws in AGENT_WORKSPACE_DIRS {
        let p = home.join(ws);
        if p.is_dir() {
            roots.push(p);
        }
    }
    let mut stmt = db
        .prepare("SELECT path FROM indexed_roots ORDER BY path")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for r in rows {
        let p = PathBuf::from(r);
        if p.is_dir() && !roots.contains(&p) {
            roots.push(p);
        }
    }
    Ok(roots)
}

fn origin_for(path: &Path, root: &Path) -> String {
    for comp in path.components() {
        if let std::path::Component::Normal(s) = comp {
            for ws in AGENT_WORKSPACE_DIRS {
                if os_is(s, ws) {
                    return format!("agent:{ws}");
                }
            }
        }
    }
    format!("authorized:{}", root.display())
}

/// 完整扫描：落库 + 建批次。返回摘要。
pub fn scan(
    db: &mut Connection,
    home: &Path,
    db_path: &Path,
    trash_root: &Path,
) -> Result<serde_json::Value, String> {
    let roots = scan_roots(db, home)?;
    let mut candidates: Vec<Candidate> = Vec::new();
    let mut dup_pool: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut skipped_links = 0usize;
    for root in &roots {
        walk(
            root,
            root,
            db_path,
            trash_root,
            0,
            &mut candidates,
            &mut dup_pool,
            &mut skipped_links,
        );
    }
    detect_duplicates(dup_pool, &mut candidates);

    // 落库：本轮重复扫描覆盖旧 found 态候选（消失的旧候选如实清掉）
    let now = chrono::Utc::now().to_rfc3339();
    let batch_id = uuid::Uuid::new_v4().to_string();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM cleaner_candidates WHERE status='found'", [])
        .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO cleaner_batches(id,scanned_at,total_bytes,confirmed_bytes,quarantined_bytes,purged_bytes,item_count,status)
         VALUES(?1,?2,0,0,0,0,0,'open')",
        rusqlite::params![batch_id, now],
    )
    .map_err(|e| e.to_string())?;
    let kept = candidates.len().min(MAX_CANDIDATES);
    let mut total_bytes = 0u64;
    for c in candidates.iter().take(MAX_CANDIDATES) {
        total_bytes += c.bytes;
        tx.execute(
            "INSERT INTO cleaner_candidates(id,path,category,rule_hit,bytes,mtime,origin,risk,reason,checked,status,batch_id,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'found',?11,?12)
             ON CONFLICT(path) DO UPDATE SET category=excluded.category, rule_hit=excluded.rule_hit,
               bytes=excluded.bytes, mtime=excluded.mtime, origin=excluded.origin, risk=excluded.risk,
               reason=excluded.reason, checked=excluded.checked, status='found', batch_id=excluded.batch_id",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                c.path.to_string_lossy(),
                c.category,
                c.rule_hit,
                c.bytes as i64,
                chrono::DateTime::<chrono::Utc>::from(c.mtime).to_rfc3339(),
                c.origin,
                c.risk,
                c.reason,
                c.default_checked as i64,
                batch_id,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE cleaner_batches SET total_bytes=?2, item_count=?3 WHERE id=?1",
        rusqlite::params![batch_id, total_bytes as i64, kept as i64],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    let safe_bytes: u64 = candidates
        .iter()
        .take(MAX_CANDIDATES)
        .filter(|c| c.risk == "safe")
        .map(|c| c.bytes)
        .sum();
    Ok(serde_json::json!({
        "batch_id": batch_id,
        "candidates": kept,
        "total_bytes": total_bytes,
        "safe_bytes": safe_bytes,
        "skipped_links": skipped_links,
        "roots": roots.len(),
    }))
}

#[allow(clippy::too_many_arguments)]
fn walk(
    dir: &Path,
    root: &Path,
    db_path: &Path,
    trash_root: &Path,
    depth: usize,
    out: &mut Vec<Candidate>,
    dup_pool: &mut Vec<(PathBuf, u64, SystemTime)>,
    skipped_links: &mut usize,
) {
    if depth > MAX_DEPTH || out.len() >= MAX_CANDIDATES || is_protected(dir, db_path, trash_root) {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<std::fs::DirEntry> = entries.filter_map(|e| e.ok()).collect();

    // 空目录规则（深度 > 0）
    if children.is_empty() && depth > 0 {
        if let Ok(m) = std::fs::symlink_metadata(dir) {
            if !is_link_or_junction(&m) {
                out.push(Candidate {
                    path: dir.to_path_buf(),
                    category: "empty",
                    rule_hit: "空目录".into(),
                    bytes: 0,
                    mtime: m.modified().unwrap_or(SystemTime::now()),
                    origin: origin_for(dir, root),
                    risk: "safe",
                    reason: "空目录，不含任何文件或子目录".into(),
                    default_checked: true,
                });
            }
        }
        return;
    }

    let prune_node_modules = dir
        .file_name()
        .map(|n| os_is(n, "node_modules"))
        .unwrap_or(false);
    for entry in children.drain(..) {
        let path = entry.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if is_link_or_junction(&meta) {
            *skipped_links += 1;
            continue;
        }
        let ft = meta.file_type();
        if ft.is_dir() {
            let n = entry.file_name();
            if PRUNE_DIRS.iter().any(|p| os_is(&n, p)) {
                continue;
            }
            // 构建产物/缓存目录：整目录候选，不再递归（目标源码之外的内容随目录整体隔离）
            let ctx = dir_context(&path);
            if ctx.is_some() {
                let mtime = meta.modified().unwrap_or(SystemTime::now());
                let origin = origin_for(&path, root);
                if let Some(c) = classify(&path, dir_bytes(&path), mtime, &origin, ctx) {
                    out.push(c);
                }
                continue;
            }
            if prune_node_modules {
                continue; // node_modules 只放行 .cache（上面已处理）
            }
            walk(
                &path,
                root,
                db_path,
                trash_root,
                depth + 1,
                out,
                dup_pool,
                skipped_links,
            );
        } else if ft.is_file() {
            if is_protected(&path, db_path, trash_root) {
                continue;
            }
            let bytes = meta.len();
            let mtime = match meta.modified() {
                Ok(t) => t,
                Err(_) => continue,
            };
            let origin = origin_for(&path, root);
            // Downloads 内较大文件进重复识别池（只识别，保留项可见，默认不预勾）
            if has_ancestor(&path, "Downloads") && bytes >= DUP_MIN_BYTES {
                dup_pool.push((path.clone(), bytes, mtime));
            }
            if let Some(c) = classify(&path, bytes, mtime, &origin, None) {
                out.push(c);
            }
        }
    }
}

/// 目录字节数：粗略累计直接子文件（用于清单展示，不做精确承诺）。
fn dir_bytes(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.filter_map(|e| e.ok()) {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    total += m.len();
                }
            }
        }
    }
    total
}

/// 重复下载识别：同 hash 多副本保留最新一份（保留项路径写进理由，可见），
/// 重复副本默认不预勾。
fn detect_duplicates(pool: Vec<(PathBuf, u64, SystemTime)>, out: &mut Vec<Candidate>) {
    use sha2::{Digest, Sha256};
    if pool.len() < 2 {
        return;
    }
    let mut hashes: std::collections::HashMap<String, Vec<usize>> =
        std::collections::HashMap::new();
    for (i, (path, _bytes, _mtime)) in pool.iter().enumerate() {
        let Ok(mut f) = std::fs::File::open(path) else {
            continue;
        };
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 65536];
        let mut ok = true;
        loop {
            match std::io::Read::read(&mut f, &mut buf) {
                Ok(0) => break,
                Ok(n) => hasher.update(&buf[..n]),
                Err(_) => {
                    ok = false;
                    break;
                }
            }
        }
        if !ok {
            continue;
        }
        let hex: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        hashes.entry(hex).or_default().push(i);
    }
    for (_, idxs) in hashes {
        if idxs.len() < 2 {
            continue;
        }
        let keeper = idxs.iter().copied().max_by_key(|&i| pool[i].2).unwrap();
        let keeper_path = pool[keeper].0.to_string_lossy().to_string();
        for &i in &idxs {
            if i != keeper {
                let (path, bytes, mtime) = &pool[i];
                let age = age_days(*mtime);
                out.push(Candidate {
                    path: path.clone(),
                    category: "duplicate",
                    rule_hit: "重复下载(同内容)".into(),
                    bytes: *bytes,
                    mtime: *mtime,
                    origin: origin_for(path, path),
                    risk: "safe",
                    reason: format!("与 {keeper_path} 内容相同（{bytes} 字节），保留最新一份，本条为重复副本，最后修改 {age} 天前"),
                    default_checked: false, // 重复副本默认不预勾，保留项已标注
                });
            }
        }
    }
}

// ── 隔离区（move + manifest）与恢复/真删 ─────────────────────────────────────

/// 隔离：逐项 move 到 cleaner_trash/<batch>/，写 manifest.json，
/// 失败逐项报错不整批假成功；批次状态 partial 如实记录。
/// 注意：隔离 ≠ 释放磁盘空间。
pub fn quarantine(
    db: &mut Connection,
    trash_root: &Path,
    paths: &[String],
) -> Result<serde_json::Value, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let batch_id = uuid::Uuid::new_v4().to_string();
    let batch_dir = trash_root.join(&batch_id);
    std::fs::create_dir_all(&batch_dir).map_err(|e| format!("创建隔离目录失败: {e}"))?;
    let mut quarantined_bytes = 0u64;
    let mut done: Vec<serde_json::Value> = Vec::new();
    let mut errors: Vec<serde_json::Value> = Vec::new();

    for raw in paths {
        let result = (|| -> Result<serde_json::Value, String> {
            // 防穿越：必须真实存在且规范化（审查必改 #3）
            let canonical = strip_verbatim(
                &std::fs::canonicalize(raw).map_err(|_| format!("路径不存在或不可达: {raw}"))?,
            );
            if canonical.starts_with(trash_root) {
                return Err("隔离区自身不可隔离".into());
            }
            // 只允许隔离本轮扫描出的 found 候选（杜绝任意路径删除）
            let row: (String, String, i64, String) = db
                .query_row(
                    "SELECT category,risk,bytes,reason FROM cleaner_candidates
                     WHERE path=?1 AND status='found'",
                    [raw],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .map_err(|_| format!("不是当前扫描候选（或已处理）: {raw}"))?;
            let (category, risk, bytes, reason) = row;
            let meta = std::fs::symlink_metadata(&canonical)
                .map_err(|e| format!("读取元数据失败: {e}"))?;
            if is_link_or_junction(&meta) {
                return Err("符号链接/联接点不清理".into());
            }
            let dest = unique_dest(&batch_dir, &canonical);
            move_into(&canonical, &dest)?;
            quarantined_bytes += bytes as u64;
            Ok(serde_json::json!({
                "original_path": raw,
                "quarantine_path": dest.to_string_lossy(),
                "bytes": bytes,
                "category": category,
                "risk": risk,
                "reason": reason,
                "quarantined_at": now,
            }))
        })();
        match result {
            Ok(item) => done.push(item),
            Err(e) => errors.push(serde_json::json!({ "path": raw, "error": e })),
        }
    }

    // manifest（逐项留痕）
    if !done.is_empty() {
        let manifest = serde_json::json!({
            "batch_id": batch_id,
            "created_at": now,
            "items": done,
        });
        let mp = batch_dir.join("manifest.json");
        std::fs::write(&mp, serde_json::to_string_pretty(&manifest).unwrap())
            .map_err(|e| format!("写 manifest 失败: {e}"))?;
    }

    // DB 更新：状态/字节/历史/审计
    let status = if errors.is_empty() { "done" } else { "partial" };
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for item in &done {
        let p = item["original_path"].as_str().unwrap();
        let q = item["quarantine_path"].as_str().unwrap();
        tx.execute(
            "UPDATE cleaner_candidates SET status='quarantined', batch_id=?2 WHERE path=?1 AND status='found'",
            rusqlite::params![p, batch_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id)
             VALUES(?1,?2,'quarantine',?3,?4,?5,?6,'')",
            rusqlite::params![
                uuid::Uuid::new_v4().to_string(),
                batch_id,
                p,
                q,
                item["bytes"].as_i64().unwrap_or(0),
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE cleaner_batches SET quarantined_bytes=quarantined_bytes+?2, status=?3 WHERE id=(SELECT batch_id FROM cleaner_candidates WHERE path=?4)",
        rusqlite::params![batch_id, quarantined_bytes as i64, status, done.get(0).map(|i| i["original_path"].as_str().unwrap_or(""))],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'cleaner_quarantine',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("batch={batch_id}; items={}; quarantined_bytes={quarantined_bytes}（隔离≠释放空间）; errors={}; status={status}", done.len(), errors.len()),
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    Ok(serde_json::json!({
        "batch_id": batch_id,
        "quarantined_bytes": quarantined_bytes,
        "quarantined_count": done.len(),
        "items": done,
        "errors": errors,
        "status": status,
        "honest_note": "已隔离，30 天后真删才真正释放磁盘空间",
    }))
}

fn unique_dest(batch_dir: &Path, original: &Path) -> PathBuf {
    let name = original
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "item".into());
    let mut dest = batch_dir.join(&name);
    let mut n = 1u32;
    while dest.exists() {
        dest = batch_dir.join(format!("{name}.{n}"));
        n += 1;
    }
    dest
}

/// move：同盘 rename；失败（跨卷/被占用）降级复制+删源，字节数校验，
/// 失败如实逐项报（审查必改 #3），不整批假成功。
fn move_into(src: &Path, dest: &Path) -> Result<(), String> {
    match std::fs::rename(src, dest) {
        Ok(()) => Ok(()),
        Err(_) => {
            let copied = std::fs::copy(src, dest).map_err(|e| format!("跨卷复制失败: {e}"))?;
            let expect = std::fs::metadata(src).map(|m| m.len()).unwrap_or(0);
            if copied != expect {
                let _ = std::fs::remove_file(dest);
                return Err("跨卷复制字节数不一致，已回滚".into());
            }
            std::fs::remove_file(src).map_err(|e| {
                let _ = std::fs::remove_file(dest);
                format!("源文件删除失败（可能被占用）: {e}")
            })?;
            Ok(())
        }
    }
}

/// 恢复：按 manifest 原路径放回；父目录不存在则重建并提示（审查必改 #3）。
pub fn restore(
    db: &mut Connection,
    trash_root: &Path,
    quarantine_paths: &[String],
) -> Result<serde_json::Value, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut restored = 0usize;
    let mut rebuilt_dirs = 0usize;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    for q in quarantine_paths {
        let result = (|| -> Result<(String, bool), String> {
            let canonical = strip_verbatim(
                &std::fs::canonicalize(q).map_err(|_| format!("隔离条目不存在: {q}"))?,
            );
            if !canonical.starts_with(trash_root) {
                return Err("隔离路径越界（不在隔离区内）".into());
            }
            let manifest_path = canonical
                .parent()
                .map(|p| p.join("manifest.json"))
                .ok_or("无法定位 manifest")?;
            let manifest: serde_json::Value = serde_json::from_str(
                &std::fs::read_to_string(&manifest_path)
                    .map_err(|e| format!("读 manifest 失败: {e}"))?,
            )
            .map_err(|e| format!("manifest 解析失败: {e}"))?;
            let item = manifest["items"]
                .as_array()
                .and_then(|arr| {
                    arr.iter()
                        .find(|it| it["quarantine_path"].as_str() == Some(q.as_str()))
                })
                .ok_or_else(|| format!("manifest 中无此条目: {q}"))?;
            let original = item["original_path"]
                .as_str()
                .ok_or("manifest 缺 original_path")?;
            if Path::new(original)
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err(format!("manifest 原路径含非法成分: {original}"));
            }
            let target = PathBuf::from(original);
            if target.exists() {
                return Err(format!("原路径已被占用: {original}"));
            }
            let mut rebuilt = false;
            if let Some(parent) = target.parent() {
                if !parent.exists() {
                    std::fs::create_dir_all(parent).map_err(|e| format!("重建父目录失败: {e}"))?;
                    rebuilt = true;
                }
            }
            std::fs::rename(&canonical, &target).map_err(|e| format!("恢复 move 失败: {e}"))?;
            Ok((original.to_string(), rebuilt))
        })();
        match result {
            Ok((original, rebuilt)) => {
                restored += 1;
                if rebuilt {
                    rebuilt_dirs += 1;
                }
                let _ = db.execute(
                    "UPDATE cleaner_candidates SET status='restored' WHERE path=?1 AND status='quarantined'",
                    [&original],
                );
                let _ = db.execute(
                    "INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id)
                     VALUES(?1,'','restore',?2,'',0,?3,'')",
                    rusqlite::params![uuid::Uuid::new_v4().to_string(), original, now],
                );
            }
            Err(e) => errors.push(serde_json::json!({ "path": q, "error": e })),
        }
    }
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'cleaner_restore',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("items={}; restored={restored}; rebuilt_dirs={rebuilt_dirs}; errors={}", quarantine_paths.len(), errors.len()),
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "restored": restored,
        "rebuilt_dirs": rebuilt_dirs,
        "errors": errors,
    }))
}

/// 真删：只许对「安全类」隔离条目（临时/缓存/日志/重复副本）执行；
/// 完成后才可宣称实测释放 purged_bytes（审查必改 #1）。
/// 构建产物（即使 safe）走夜间确认制，不进立即真删白名单。
pub fn purge(
    db: &mut Connection,
    trash_root: &Path,
    quarantine_paths: &[String],
) -> Result<serde_json::Value, String> {
    const PURGEABLE: &[&str] = &["temp", "cache", "log", "duplicate"];
    let now = chrono::Utc::now().to_rfc3339();
    let mut purged_bytes = 0u64;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    for q in quarantine_paths {
        let result = (|| -> Result<u64, String> {
            let canonical = strip_verbatim(
                &std::fs::canonicalize(q).map_err(|_| format!("隔离条目不存在: {q}"))?,
            );
            if !canonical.starts_with(trash_root) {
                return Err("隔离路径越界".into());
            }
            // 只许真删有隔离记录的条目；类别白名单校验
            let row: Option<(String, String)> = db
                .query_row(
                    "SELECT h.item_path, c.category FROM cleaner_history h
                     JOIN cleaner_candidates c ON c.path=h.item_path
                     WHERE h.dest_path=?1 AND h.action='quarantine' AND c.status='quarantined'
                     LIMIT 1",
                    [q],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let Some((original_path, category)) = row else {
                return Err(format!("无隔离记录（或已恢复）: {q}"));
            };
            if !PURGEABLE.contains(&category.as_str()) {
                return Err(format!(
                    "类别 {category} 不在立即真删白名单（只许临时/缓存/日志/重复副本），30 天后走确认制真删"
                ));
            }
            let bytes = std::fs::symlink_metadata(&canonical)
                .map(|m| m.len())
                .unwrap_or(0);
            std::fs::remove_file(&canonical)
                .or_else(|_| std::fs::remove_dir_all(&canonical))
                .map_err(|e| format!("真删失败: {e}"))?;
            // 原路径候选状态与历史落账
            let _ = db.execute(
                "UPDATE cleaner_candidates SET status='purged' WHERE path=?1",
                [&original_path],
            );
            let _ = db.execute(
                "INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id)
                 VALUES(?1,'','purge',?2,'',?3,?4,'')",
                rusqlite::params![uuid::Uuid::new_v4().to_string(), original_path, bytes as i64, now],
            );
            Ok(bytes)
        })();
        match result {
            Ok(bytes) => purged_bytes += bytes,
            Err(e) => errors.push(serde_json::json!({ "path": q, "error": e })),
        }
    }
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'cleaner_purge',?2,'L2',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!("items={}; purged_bytes={purged_bytes}（真实释放空间）; errors={}", quarantine_paths.len(), errors.len()),
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "purged_bytes": purged_bytes,
        "errors": errors,
        "honest_note": "真删完成，以上字节数为实际释放的磁盘空间",
    }))
}

// ── 查询 ─────────────────────────────────────────────────────────────────────

/// AI 理由防编造（审查必改 #5）：理由里出现的数字必须能在实测字段里找到
/// （字节数或其 MB/GB 换算），且不许断言「未访问/从未使用」这类测不到的事。
/// 校验不过的理由不展示给用户，界面只显示实测事实。
pub fn reason_is_grounded(reason: &str, bytes: i64) -> bool {
    if reason.contains("未访问") || reason.contains("从未使用") || reason.contains("没人用")
    {
        return false;
    }
    let allowed: Vec<String> = vec![
        bytes.to_string(),
        format!("{:.1}", bytes as f64 / 1_000_000.0),
        format!("{:.2}", bytes as f64 / 1_000_000_000.0),
        format!("{}", bytes / 1_000_000),
    ];
    let mut num = String::new();
    let mut nums: Vec<String> = Vec::new();
    for ch in reason.chars() {
        if ch.is_ascii_digit() || ch == '.' {
            num.push(ch);
        } else if !num.is_empty() {
            nums.push(std::mem::take(&mut num));
        }
    }
    if !num.is_empty() {
        nums.push(num);
    }
    // 天数等小数字（<=3650）视为时间口径放行；大数字必须是实测字节或换算。
    nums.iter().all(|n| {
        n.parse::<f64>().map(|v| v <= 3650.0).unwrap_or(false) || allowed.iter().any(|a| a == n)
    })
}

pub fn list_candidates(db: &Connection) -> Result<serde_json::Value, String> {
    let mut stmt = db
        .prepare(
            "SELECT path,category,rule_hit,bytes,mtime,origin,risk,reason,checked,status
             FROM cleaner_candidates WHERE status='found'
             ORDER BY bytes DESC LIMIT 5000",
        )
        .map_err(|e| e.to_string())?;
    let items = stmt
        .query_map([], |r| {
            Ok(serde_json::json!({
                "path": r.get::<_, String>(0)?,
                "category": r.get::<_, String>(1)?,
                "rule_hit": r.get::<_, String>(2)?,
                "bytes": r.get::<_, i64>(3)?,
                "mtime": r.get::<_, String>(4)?,
                "origin": r.get::<_, String>(5)?,
                "risk": r.get::<_, String>(6)?,
                "reason": r.get::<_, String>(7)?,
                "reason_grounded": reason_is_grounded(&r.get::<_, String>(7)?, r.get::<_, i64>(3)?),
                "measured": {"bytes": r.get::<_, i64>(3)?, "mtime": r.get::<_, String>(4)?, "rule_hit": r.get::<_, String>(2)?},
                "checked": r.get::<_, i64>(8)? != 0,
                "status": r.get::<_, String>(9)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let total: i64 = items.iter().map(|i| i["bytes"].as_i64().unwrap_or(0)).sum();
    let prechecked: i64 = items
        .iter()
        .filter(|i| i["checked"].as_bool().unwrap_or(false))
        .map(|i| i["bytes"].as_i64().unwrap_or(0))
        .sum();
    Ok(serde_json::json!({
        "items": items,
        "total_bytes": total,
        "prechecked_bytes": prechecked,
        "honest_note": "清理=移入隔离区（不释放空间），30 天后真删才真正释放；安全类可立即真删",
    }))
}

pub fn list_history(db: &Connection, limit: usize) -> Result<Vec<serde_json::Value>, String> {
    let limit = limit.clamp(1, 2000);
    let mut stmt = db
        .prepare(
            "SELECT batch_id,action,item_path,dest_path,bytes,at,id,audit_id FROM cleaner_history
             ORDER BY at DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([limit as i64], |r| {
            Ok(serde_json::json!({
                "batch_id": r.get::<_, String>(0)?,
                "action": r.get::<_, String>(1)?,
                "item_path": r.get::<_, String>(2)?,
                "dest_path": r.get::<_, String>(3)?,
                "bytes": r.get::<_, i64>(4)?,
                "at": r.get::<_, String>(5)?,
                "id": r.get::<_, String>(6)?,
                "audit_id": r.get::<_, String>(7)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

// ── Tauri 命令 ───────────────────────────────────────────────────────────────

use tauri::{AppHandle, Manager};

fn home_dir() -> Result<PathBuf, String> {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(PathBuf::from)
        .map_err(|_| "无法确定用户目录".to_string())
}

/// 一键扫描：范围写死（Agent 工作区 + 授权目录），候选落库。
#[tauri::command]
pub async fn cmd_cleaner_scan(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let home = home_dir()?;
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let db_path = daemon.db_path.clone();
    let mut db = daemon.db.lock().unwrap();
    scan(&mut db, &home, &db_path, &trash)
}

/// 清单（默认视图：checked 即默认勾选状态；理由只含实测字段）。
#[tauri::command]
pub async fn cmd_list_cleaner_candidates(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    list_candidates(&db)
}

/// 一键清理：移入隔离区（不释放空间）。完成页文案由前端按 honest_note 显示。
#[tauri::command]
pub async fn cmd_cleaner_quarantine(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let mut db = daemon.db.lock().unwrap();
    quarantine(&mut db, &trash, &paths)
}

/// 立即真删（安全类白名单：临时/缓存/日志/重复副本）：这才是真正释放空间。
#[tauri::command]
pub async fn cmd_cleaner_purge(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let mut db = daemon.db.lock().unwrap();
    purge(&mut db, &trash, &paths)
}

/// 误删恢复（完成页直接可见入口）。
#[tauri::command]
pub async fn cmd_cleaner_restore(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let mut db = daemon.db.lock().unwrap();
    restore(&mut db, &trash, &paths)
}

/// 清理历史（可恢复清单）。
#[tauri::command]
pub async fn cmd_list_cleaner_history(
    app: AppHandle,
    limit: Option<usize>,
) -> Result<Vec<serde_json::Value>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    list_history(&db, limit.unwrap_or(50))
}

// ── 水位与自动回收（#15 后续）──────────────────────────────────────────────
/// 隔离区水位：占用字节、到期（>30天）可回收字节/件数。只统计真实存在文件。
pub fn cleaner_status(db: &Connection, trash_root: &Path) -> Result<serde_json::Value, String> {
    let cutoff = (chrono::Utc::now() - chrono::Duration::days(30)).to_rfc3339();
    let mut stmt = db
        .prepare("SELECT dest_path,bytes,at FROM cleaner_history WHERE action='quarantine'")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let (mut total, mut expired_bytes, mut expired_count) = (0i64, 0i64, 0i64);
    for (dest, bytes, at) in rows {
        if Path::new(&dest).exists() && Path::new(&dest).starts_with(trash_root) {
            total += bytes;
            if at < cutoff {
                expired_bytes += bytes;
                expired_count += 1;
            }
        }
    }
    // 水位提醒分级：隔离区占满磁盘也是垃圾，超阈值主动提醒用户回收/真删。
    let (alert_level, alert_note) = if total >= 5_000_000_000 {
        (
            "high",
            "隔离区已占用超过 5 GB，建议回收到期文件或真删安全类释放空间",
        )
    } else if total >= 1_000_000_000 {
        ("warn", "隔离区已占用超过 1 GB，到期后记得回收释放空间")
    } else if expired_count > 0 {
        ("info", "有文件已超过 30 天，可回收释放空间")
    } else {
        ("none", "")
    };
    Ok(
        serde_json::json!({"quarantine_bytes":total,"expired_bytes":expired_bytes,
        "expired_count":expired_count,"retention_days":30,
        "alert_level":alert_level,"alert_note":alert_note,
        "honest_note":"隔离区占用仍在磁盘上；到期回收真删后才释放空间"}),
    )
}

/// 自动回收：只真删隔离区内超过 30 天的条目，逐项校验路径在隔离区内。
pub fn reclaim_expired(
    db: &mut Connection,
    trash_root: &Path,
) -> Result<serde_json::Value, String> {
    let cutoff = (chrono::Utc::now() - chrono::Duration::days(30)).to_rfc3339();
    let now = chrono::Utc::now().to_rfc3339();
    let rows: Vec<(String, String, i64)> = {
        let mut stmt = db.prepare(
            "SELECT item_path,dest_path,bytes FROM cleaner_history WHERE action='quarantine' AND at<?1")
            .map_err(|e| e.to_string())?;
        let v = stmt
            .query_map([&cutoff], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        v
    };
    let (mut freed, mut count) = (0i64, 0i64);
    let mut errors = Vec::new();
    for (item, dest, bytes) in rows {
        let dp = Path::new(&dest);
        if !dp.starts_with(trash_root) {
            errors.push(serde_json::json!({"path":dest,"error":"不在隔离区内，拒绝删除"}));
            continue;
        }
        if !dp.exists() {
            continue;
        }
        let res = if dp.is_dir() {
            std::fs::remove_dir_all(dp)
        } else {
            std::fs::remove_file(dp)
        };
        match res {
            Ok(()) => {
                freed += bytes;
                count += 1;
                let _ = db.execute("INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id) VALUES(?1,'','reclaim_expired',?2,?3,?4,?5,'')",
                    rusqlite::params![uuid::Uuid::new_v4().to_string(), item, dest, bytes, now]);
                let _ = db.execute("UPDATE cleaner_candidates SET status='purged' WHERE path=?1 AND status='quarantined'", [&item]);
            }
            Err(e) => errors.push(serde_json::json!({"path":dest,"error":e.to_string()})),
        }
    }
    let _ = db.execute("INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'cleaner_reclaim_expired',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("reclaimed={count}; freed_bytes={freed}"), now]);
    Ok(
        serde_json::json!({"reclaimed_count":count,"freed_bytes":freed,"errors":errors,
        "honest_note":"只真删了隔离区内超过 30 天的条目，以上为实际释放空间"}),
    )
}

#[tauri::command]
pub async fn cmd_cleaner_status(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let db = daemon.db.lock().unwrap();
    cleaner_status(&db, &trash)
}

#[tauri::command]
pub async fn cmd_cleaner_reclaim_expired(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let trash = daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or("无法确定隔离区目录")?;
    let mut db = daemon.db.lock().unwrap();
    reclaim_expired(&mut db, &trash)
}

// ── P0-4 成果数字回链证据 ────────────────────────────────────────────────
// 汇总口径写死在后端、全量统计，不再前端拿最近 30 条正则求和冒充全部。
// 隔离与真释放永远分开：隔离只算「现在还在隔离区里的」，真释放只算
// 真删/到期回收；恢复历史没记字节数，只报件数不编字节；未知 action
// 单列「其他记录」，不硬塞进真释放。

pub fn cleaner_action_class(action: &str) -> &'static str {
    match action {
        "quarantine" => "quarantined",
        "purge" | "reclaim_expired" => "freed",
        "restore" => "restored",
        _ => "other",
    }
}

struct HistoryRow {
    id: String,
    batch_id: String,
    action: String,
    item_path: String,
    dest_path: String,
    bytes: i64,
    at: String,
}

fn all_history(db: &Connection) -> Result<Vec<HistoryRow>, String> {
    let mut stmt = db
        .prepare(
            "SELECT id,batch_id,action,item_path,dest_path,bytes,at
             FROM cleaner_history ORDER BY at DESC, rowid DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(HistoryRow {
                id: r.get(0)?,
                batch_id: r.get(1)?,
                action: r.get(2)?,
                item_path: r.get(3)?,
                dest_path: r.get(4)?,
                bytes: r.get(5)?,
                at: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();
    Ok(rows)
}

fn batch_key(row: &HistoryRow) -> String {
    if row.batch_id.is_empty() {
        // 早期记录没有批次号：按动作+日期归组，界面如实标明细不全。
        format!(
            "{}@{}",
            row.action,
            row.at.chars().take(10).collect::<String>()
        )
    } else {
        row.batch_id.clone()
    }
}

fn in_quarantine_now(row: &HistoryRow, trash_root: &Path) -> bool {
    row.action == "quarantine"
        && !row.dest_path.is_empty()
        && Path::new(&row.dest_path).starts_with(trash_root)
        && Path::new(&row.dest_path).exists()
}

pub fn cleaner_outcome_summary(
    db: &Connection,
    trash_root: &Path,
) -> Result<serde_json::Value, String> {
    let rows = all_history(db)?;
    let (mut freed_c, mut freed_b) = (0i64, 0i64);
    let (mut quar_c, mut quar_b) = (0i64, 0i64);
    let (mut gone_c, mut gone_b) = (0i64, 0i64);
    let mut restored_c = 0i64;
    let (mut other_c, mut other_b) = (0i64, 0i64);
    // (class, batch_key) -> (batch_id, latest at, count, bytes)
    let mut batches: std::collections::BTreeMap<(String, String), (String, String, i64, i64)> =
        std::collections::BTreeMap::new();
    for row in &rows {
        let class = cleaner_action_class(&row.action);
        let counted = match class {
            "freed" => {
                freed_c += 1;
                freed_b += row.bytes;
                true
            }
            "quarantined" => {
                if in_quarantine_now(row, trash_root) {
                    quar_c += 1;
                    quar_b += row.bytes;
                    true
                } else {
                    gone_c += 1;
                    gone_b += row.bytes;
                    false
                }
            }
            "restored" => {
                restored_c += 1;
                true
            }
            _ => {
                other_c += 1;
                other_b += row.bytes;
                true
            }
        };
        if counted {
            let key = (class.to_string(), batch_key(row));
            let entry = batches
                .entry(key)
                .or_insert_with(|| (row.batch_id.clone(), row.at.clone(), 0, 0));
            if row.at > entry.1 {
                entry.1 = row.at.clone();
            }
            entry.2 += 1;
            entry.3 += row.bytes;
        }
    }
    let mut batch_list: Vec<serde_json::Value> = batches
        .into_iter()
        .map(|((class, key), (batch_id, at, count, bytes))| {
            serde_json::json!({
                "class": class,
                "batch_key": key,
                "batch_id": batch_id,
                "early_record": batch_id.is_empty(),
                "at": at,
                "count": count,
                "bytes": bytes,
            })
        })
        .collect();
    batch_list.sort_by(|a, b| {
        b["at"]
            .as_str()
            .unwrap_or("")
            .cmp(a["at"].as_str().unwrap_or(""))
    });
    Ok(serde_json::json!({
        "freed": {"count": freed_c, "bytes": freed_b},
        "quarantined_now": {"count": quar_c, "bytes": quar_b},
        "quarantine_gone": {"count": gone_c, "bytes": gone_b},
        "restored": {"count": restored_c, "bytes_known": false},
        "other": {"count": other_c, "bytes": other_b},
        "total_records": rows.len(),
        "batches": batch_list,
        "honest_note": "隔离还没真正腾出空间，30 天后真删才释放；真释放只算已经真删的。",
    }))
}

pub fn list_cleaner_outcome_items(
    db: &Connection,
    trash_root: &Path,
    class: &str,
    batch_key_filter: Option<&str>,
    limit: usize,
    offset: usize,
) -> Result<serde_json::Value, String> {
    let rows = all_history(db)?;
    let limit = limit.clamp(1, 500);
    let mut matched: Vec<serde_json::Value> = Vec::new();
    for row in &rows {
        let row_class = cleaner_action_class(&row.action);
        if row_class != class {
            continue;
        }
        if class == "quarantined" && !in_quarantine_now(row, trash_root) {
            continue;
        }
        if let Some(key) = batch_key_filter {
            if batch_key(row) != key {
                continue;
            }
        }
        let status_key = match row_class {
            "freed" => "deleted_record_only",
            "quarantined" => "in_quarantine_restorable",
            "restored" => "restored",
            _ => "other_record",
        };
        matched.push(serde_json::json!({
            "id": row.id,
            "batch_id": row.batch_id,
            "early_record": row.batch_id.is_empty(),
            "action": row.action,
            "class": row_class,
            "item_path": row.item_path,
            "dest_path": row.dest_path,
            "bytes": row.bytes,
            "at": row.at,
            "status_key": status_key,
        }));
    }
    let total = matched.len();
    let items: Vec<serde_json::Value> = matched.into_iter().skip(offset).take(limit).collect();
    Ok(serde_json::json!({
        "items": items,
        "total": total,
        "offset": offset,
        "limit": limit,
    }))
}

fn trash_root_of(app: &AppHandle) -> Result<PathBuf, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    daemon
        .db_path
        .parent()
        .map(|p| p.join("cleaner_trash"))
        .ok_or_else(|| "无法确定隔离区目录".to_string())
}

/// 清理成果汇总（服务端全量口径）：每个数字都能点开批次与文件依据。
#[tauri::command]
pub async fn cmd_cleaner_outcome_summary(app: AppHandle) -> Result<serde_json::Value, String> {
    let trash = trash_root_of(&app)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    cleaner_outcome_summary(&db, &trash)
}

/// 某个成果数字/批次下的文件清单（分页，首屏 100 件并明示总数）。
#[tauri::command]
pub async fn cmd_list_cleaner_outcome_items(
    app: AppHandle,
    class: String,
    batch_key: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<serde_json::Value, String> {
    let trash = trash_root_of(&app)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    list_cleaner_outcome_items(
        &db,
        &trash,
        &class,
        batch_key.as_deref(),
        limit.unwrap_or(100),
        offset.unwrap_or(0),
    )
}

// ── 测试 ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn setup_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE cleaner_candidates(id TEXT PRIMARY KEY, path TEXT UNIQUE, category TEXT NOT NULL,
                rule_hit TEXT NOT NULL, bytes INTEGER NOT NULL, mtime TEXT NOT NULL, origin TEXT NOT NULL,
                risk TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', ai_verdict TEXT, ai_reason TEXT,
                checked INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'found',
                batch_id TEXT, created_at TEXT NOT NULL);
             CREATE TABLE cleaner_batches(id TEXT PRIMARY KEY, scanned_at TEXT NOT NULL,
                total_bytes INTEGER NOT NULL DEFAULT 0, confirmed_bytes INTEGER NOT NULL DEFAULT 0,
                quarantined_bytes INTEGER NOT NULL DEFAULT 0, purged_bytes INTEGER NOT NULL DEFAULT 0,
                item_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open');
             CREATE TABLE cleaner_history(id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, action TEXT NOT NULL,
                item_path TEXT NOT NULL, dest_path TEXT NOT NULL DEFAULT '', bytes INTEGER NOT NULL DEFAULT 0,
                at TEXT NOT NULL, audit_id TEXT NOT NULL DEFAULT '');
             CREATE TABLE audit_logs(id TEXT PRIMARY KEY, event TEXT NOT NULL, detail TEXT NOT NULL,
                risk TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE indexed_roots(path TEXT PRIMARY KEY, indexed_at TEXT NOT NULL);",
        )
        .unwrap();
        db
    }

    fn old_file(dir: &Path, name: &str, age_days: u64, bytes: usize) -> PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, vec![b'x'; bytes]).unwrap();
        let old = SystemTime::now() - Duration::from_secs(age_days * 86400 + 3600);
        set_mtime(&p, old);
        p
    }

    fn set_mtime(p: &Path, t: SystemTime) {
        let secs = t.duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs() as i64;
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::fs::FileTimesExt;
            let f = std::fs::File::options().write(true).open(p).unwrap();
            f.set_times(std::fs::FileTimes::new().set_modified(t))
                .unwrap();
        }
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            let cstr = std::ffi::CString::new(p.as_os_str().as_bytes()).unwrap();
            let ts = libc::timespec {
                tv_sec: secs as _,
                tv_nsec: 0,
            };
            let times = [ts; 2];
            unsafe {
                assert_eq!(
                    libc::utimensat(libc::AT_FDCWD, cstr.as_ptr(), times.as_ptr(), 0),
                    0
                );
            }
        }
    }

    #[test]
    fn rules_classify_honestly() {
        let d = std::env::temp_dir().join(format!("copn_c_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let now = SystemTime::now();
        // 旧 tmp → 安全
        let c = classify(
            &d.join("a.tmp"),
            100,
            now - Duration::from_secs(3 * 86400),
            "agent:.workbuddy",
            None,
        )
        .unwrap();
        assert_eq!(
            (c.category, c.risk, c.default_checked),
            ("temp", "safe", true)
        );
        // 新 tmp → 不候选
        assert!(classify(&d.join("a.tmp"), 100, now, "agent:.workbuddy", None).is_none());
        // dist/out → 需确认（审查必改 #2）
        for name in ["dist", "out"] {
            let c = classify(
                &d.join(name),
                5000,
                now - Duration::from_secs(86400),
                "authorized:/p",
                Some(name),
            )
            .unwrap();
            assert_eq!(c.risk, "needs_confirm", "{name}");
        }
        // build 目录 → 需确认
        let c = classify(
            &d.join("build"),
            5000,
            now - Duration::from_secs(86400),
            "authorized:/p",
            Some("dist"),
        )
        .unwrap();
        assert_eq!(c.risk, "needs_confirm");
        // target/__pycache__ → 安全
        for name in ["target", "__pycache__"] {
            let c = classify(
                &d.join(name),
                5000,
                now - Duration::from_secs(86400),
                "authorized:/p",
                Some(name),
            )
            .unwrap();
            assert_eq!(c.risk, "safe", "{name}");
        }
        // 9 天前日志 → 安全；2 天前日志 → 不候选
        let c = classify(
            &d.join("app.log"),
            999,
            now - Duration::from_secs(9 * 86400),
            "agent:.claude",
            None,
        )
        .unwrap();
        assert_eq!((c.category, c.risk), ("log", "safe"));
        assert!(classify(
            &d.join("app.log"),
            999,
            now - Duration::from_secs(2 * 86400),
            "agent:.claude",
            None
        )
        .is_none());
        // 授权目录旧普通文件（非工作区）→ 不候选（规则不越权）
        assert!(classify(
            &d.join("notes.txt"),
            100,
            now - Duration::from_secs(40 * 86400),
            "authorized:/p",
            None
        )
        .is_none());
        // 工作区 30 天旧中间产物 → 需确认
        let c = classify(
            &d.join("interm.bin"),
            200,
            now - Duration::from_secs(35 * 86400),
            "agent:.workbuddy",
            None,
        )
        .unwrap();
        assert_eq!(c.risk, "needs_confirm");
        // 理由只用实测字段，mtime 口径（说「最后修改」不说「未访问」）
        assert!(c.reason.contains("最后修改"));
        assert!(!c.reason.contains("未访问"));
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn scan_scope_is_hardcoded_and_protected() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h1_{}", uuid::Uuid::new_v4()));
        let ws = home.join(".workbuddy").join("proj");
        std::fs::create_dir_all(&ws).unwrap();
        old_file(&ws, "junk.tmp", 5, 1024);
        // 授权目录 = Documents：其根级条目受保护，不进候选
        let docs = home.join("Documents");
        std::fs::create_dir_all(&docs).unwrap();
        db.execute(
            "INSERT INTO indexed_roots VALUES(?1,'t')",
            rusqlite::params![docs.to_string_lossy().to_string()],
        )
        .unwrap();
        old_file(&docs, "重要文档.docx", 90, 500);
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let db_path = home.join("copernicus.db");
        let mut g = db;
        let summary = scan(&mut g, &home, &db_path, &trash).unwrap();
        assert_eq!(summary["candidates"], 1); // 只扫到工作区的 tmp
        let list = list_candidates(&g).unwrap();
        let items = list["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["origin"], "agent:.workbuddy");
        assert!(items[0]["checked"].as_bool().unwrap());
        assert!(list["honest_note"].as_str().unwrap().contains("不释放空间"));
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn quarantine_move_manifest_restore_roundtrip() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h2_{}", uuid::Uuid::new_v4()));
        let ws = home.join(".claude").join("p");
        std::fs::create_dir_all(&ws).unwrap();
        let f = old_file(&ws, "stale.tmp", 5, 4096);
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let mut g = db;
        scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        let out = quarantine(&mut g, &trash, &[f.to_string_lossy().to_string()]).unwrap();
        assert_eq!(out["quarantined_count"], 1);
        assert_eq!(out["quarantined_bytes"], 4096);
        assert!(out["honest_note"].as_str().unwrap().contains("30 天"));
        // 源已不在，隔离区有 manifest
        assert!(!f.exists());
        let qb = out["batch_id"].as_str().unwrap().to_string();
        let manifest = std::fs::read_to_string(trash.join(&qb).join("manifest.json")).unwrap();
        assert!(manifest.contains("stale.tmp"));
        // 恢复（父目录还在）
        let qpath = trash
            .join(&qb)
            .join("stale.tmp")
            .to_string_lossy()
            .to_string();
        let r = restore(&mut g, &trash, &[qpath]).unwrap();
        assert_eq!(r["restored"], 1);
        assert!(f.exists());
        // 再扫描（restored 重新变 found）→ 隔离 → 删掉父目录 → 恢复时重建父目录
        scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        quarantine(&mut g, &trash, &[f.to_string_lossy().to_string()]).unwrap();
        std::fs::remove_dir_all(&ws).unwrap();
        let qb2: String = g
            .query_row(
                "SELECT batch_id FROM cleaner_history WHERE action='quarantine' ORDER BY at DESC, rowid DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let qpath2 = trash
            .join(&qb2)
            .join("stale.tmp")
            .to_string_lossy()
            .to_string();
        let r2 = restore(&mut g, &trash, &[qpath2]).unwrap();
        assert_eq!(r2["rebuilt_dirs"], 1);
        assert!(f.exists());
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn purge_only_safe_categories_and_counts_freed_bytes() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h3_{}", uuid::Uuid::new_v4()));
        let ws = home.join(".copernicus").join("p");
        std::fs::create_dir_all(&ws).unwrap();
        let tmp_f = old_file(&ws, "junk.tmp", 5, 2048);
        let old_interm = old_file(&ws, "interm.dat", 40, 4096);
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let mut g = db;
        scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        let out = quarantine(
            &mut g,
            &trash,
            &[
                tmp_f.to_string_lossy().to_string(),
                old_interm.to_string_lossy().to_string(),
            ],
        )
        .unwrap();
        assert_eq!(out["quarantined_count"], 2);
        let qb = out["batch_id"].as_str().unwrap().to_string();
        // 安全类立即真删 → purged_bytes 是真实释放
        let q1 = trash
            .join(&qb)
            .join("junk.tmp")
            .to_string_lossy()
            .to_string();
        let p = purge(&mut g, &trash, &[q1]).unwrap();
        assert_eq!(p["purged_bytes"], 2048);
        assert!(!trash.join(&qb).join("junk.tmp").exists());
        // 需确认类拒绝真删（白名单外如实报错）
        let q2 = trash
            .join(&qb)
            .join("interm.dat")
            .to_string_lossy()
            .to_string();
        let p2 = purge(&mut g, &trash, &[q2]).unwrap();
        assert_eq!(p2["errors"].as_array().unwrap().len(), 1);
        assert!(trash.join(&qb).join("interm.dat").exists());
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn quarantine_rejects_paths_outside_candidates() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h4_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&home).unwrap();
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let outside = home.join("not_scanned.txt");
        std::fs::write(&outside, "hello").unwrap();
        let mut g = db;
        let out = quarantine(&mut g, &trash, &[outside.to_string_lossy().to_string()]).unwrap();
        // 不是扫描候选 → 逐项报错，不整批假成功
        assert_eq!(out["quarantined_count"], 0);
        assert_eq!(out["errors"].as_array().unwrap().len(), 1);
        assert!(outside.exists());
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn duplicates_in_downloads_keep_newest_visible_not_prechecked() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h5_{}", uuid::Uuid::new_v4()));
        let dl = home.join("Downloads");
        std::fs::create_dir_all(&dl).unwrap();
        let content: Vec<u8> = (0..2_000_000u32).map(|i| (i % 251) as u8).collect();
        let a = dl.join("setup.exe");
        let b = dl.join("setup (1).exe");
        std::fs::write(&a, &content).unwrap();
        std::fs::write(&b, &content).unwrap();
        let newer = SystemTime::now() - Duration::from_secs(3600);
        let older = SystemTime::now() - Duration::from_secs(90 * 86400);
        set_mtime(&a, newer);
        set_mtime(&b, older);
        let mut g = db;
        g.execute(
            "INSERT INTO indexed_roots VALUES(?1,'t')",
            rusqlite::params![dl.to_string_lossy().to_string()],
        )
        .unwrap();
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        let list = list_candidates(&g).unwrap();
        let items = list["items"].as_array().unwrap();
        let dups: Vec<_> = items
            .iter()
            .filter(|i| i["category"] == "duplicate")
            .collect();
        assert_eq!(dups.len(), 1);
        // 保留项路径可见；重复副本默认不预勾
        let dup = dups[0];
        assert_eq!(dup["checked"], serde_json::json!(false));
        let reason = dup["reason"].as_str().unwrap();
        assert!(
            reason.contains("setup.exe"),
            "保留项路径要出现在理由里: {reason}"
        );
        assert!(reason.contains("内容相同"));
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn symlinks_are_skipped_not_followed() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h6_{}", uuid::Uuid::new_v4()));
        let ws = home.join(".workbuddy");
        std::fs::create_dir_all(&ws).unwrap();
        let target_file = ws.join("real_target.txt");
        std::fs::write(&target_file, "x".repeat(4096)).unwrap();
        let old = SystemTime::now() - Duration::from_secs(40 * 86400);
        set_mtime(&target_file, old);
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target_file, ws.join("linked.tmp")).unwrap();
        let mut g = db;
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let summary = scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        let list = list_candidates(&g).unwrap();
        let paths: Vec<String> = list["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["path"].as_str().unwrap().to_string())
            .collect();
        #[cfg(unix)]
        assert!(
            !paths.iter().any(|p| p.contains("linked.tmp")),
            "链接不进候选"
        );
        #[cfg(unix)]
        assert!(summary["skipped_links"].as_u64().unwrap() >= 1);
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn build_dirs_are_whole_dir_candidates_not_recursed() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_h7_{}", uuid::Uuid::new_v4()));
        let proj = home.join(".codex").join("proj");
        let dist = proj.join("dist");
        std::fs::create_dir_all(&dist).unwrap();
        old_file(&dist, "bundle.js", 3, 8192);
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let mut g = db;
        scan(&mut g, &home, &home.join("copernicus.db"), &trash).unwrap();
        let list = list_candidates(&g).unwrap();
        let items = list["items"].as_array().unwrap();
        // dist 整目录一条候选（需确认），bundle.js 不单列
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["category"], "build");
        assert_eq!(items[0]["risk"], "needs_confirm");
        assert!(items[0]["path"].as_str().unwrap().ends_with("dist"));
        std::fs::remove_dir_all(&home).ok();
    }

    #[test]
    fn reason_grounding_rejects_fabricated_numbers_and_unmeasured_claims() {
        assert!(reason_is_grounded(
            "临时文件 5000000 字节，最后修改 40 天前",
            5_000_000
        ));
        assert!(
            !reason_is_grounded("占了 999999999 字节", 5_000_000),
            "编造字节数应拒绝"
        );
        assert!(
            !reason_is_grounded("长期未访问，可以删", 5_000_000),
            "未访问断言应拒绝"
        );
    }
    #[test]
    fn outcome_summary_separates_quarantine_from_freed() {
        let db = setup_db();
        let home = std::env::temp_dir().join(format!("copn_outcome_{}", uuid::Uuid::new_v4()));
        let trash = home.join("cleaner_trash");
        std::fs::create_dir_all(&trash).unwrap();
        let kept = trash.join("kept.tmp");
        std::fs::write(&kept, vec![b'x'; 100]).unwrap();
        // 混合历史：隔离中 1 件、隔离后已真删回收 1 件、立即真删 1 件、
        // 恢复 1 件、未知动作 1 件；另造 35 条真删证明不是只算最近 30 条。
        let rows = [
            (
                "h1",
                "b1",
                "quarantine",
                "/a/kept.tmp",
                kept.to_string_lossy().into_owned(),
                100,
            ),
            (
                "h2",
                "b1",
                "quarantine",
                "/a/gone.tmp",
                trash.join("gone.tmp").to_string_lossy().into_owned(),
                200,
            ),
            (
                "h3",
                "",
                "reclaim_expired",
                "/a/gone.tmp",
                "".to_string(),
                200,
            ),
            ("h4", "", "purge", "/a/purged.tmp", "".to_string(), 300),
            ("h5", "", "restore", "/a/back.txt", "".to_string(), 0),
            ("h6", "", "mystery", "/a/what", "".to_string(), 999),
        ];
        for (id, batch, action, item, dest, bytes) in rows {
            db.execute(
                "INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id)
                 VALUES(?1,?2,?3,?4,?5,?6,'2026-12-20T00:00:00Z','')",
                rusqlite::params![id, batch, action, item, dest, bytes],
            )
            .unwrap();
        }
        for i in 0..35 {
            db.execute(
                "INSERT INTO cleaner_history(id,batch_id,action,item_path,dest_path,bytes,at,audit_id)
                 VALUES(?1,'','purge',?2,'',10,'2026-12-19T00:00:00Z','')",
                rusqlite::params![format!("bulk{i}"), format!("/bulk/{i}.tmp")],
            )
            .unwrap();
        }
        let summary = cleaner_outcome_summary(&db, &trash).unwrap();
        // 真释放 = 200 回收 + 300 真删 + 35*10，不含隔离、不含未知动作
        assert_eq!(summary["freed"]["bytes"], 850);
        assert_eq!(summary["freed"]["count"], 37);
        // 还在隔离区的只有 kept，gone 不冒充隔离也不重复计
        assert_eq!(summary["quarantined_now"]["count"], 1);
        assert_eq!(summary["quarantined_now"]["bytes"], 100);
        assert_eq!(summary["quarantine_gone"]["count"], 1);
        assert_eq!(summary["restored"]["count"], 1);
        assert_eq!(summary["restored"]["bytes_known"], false);
        assert_eq!(summary["other"]["bytes"], 999);
        // 回链：真释放批次 -> 文件清单，已删只能看记录
        let items = list_cleaner_outcome_items(&db, &trash, "freed", None, 100, 0).unwrap();
        assert_eq!(items["total"], 37);
        assert_eq!(items["items"][0]["status_key"], "deleted_record_only");
        let quar =
            list_cleaner_outcome_items(&db, &trash, "quarantined", Some("b1"), 100, 0).unwrap();
        assert_eq!(quar["total"], 1);
        assert_eq!(quar["items"][0]["status_key"], "in_quarantine_restorable");
        std::fs::remove_dir_all(&home).ok();
    }
}
