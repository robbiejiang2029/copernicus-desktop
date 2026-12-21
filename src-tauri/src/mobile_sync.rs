// 手机同步口协议 v1 + 导入/分享最小版（1.0 只留口，诚实标注）。
//
// 现实边界（不冒充）：还没有手机 App，也没有实时/后台同步通道（配对码口在
// block6_orca，只生成短时码、无传输层）。本模块落地的是可先行验证的协议与
// 文件通道：手机（或任何生产者）按 copernicus-mobile-bundle v1 导出一个
// JSON 文件，用户在桌面端点选导入，条目进既有 source_items 口径
// （provider=mobile_*，remote_id 稳定，(source_id,remote_id) 幂等）；
// 桌面端也能把已导入的手机条目导出成同格式分享文件，发回手机或另一台电脑。
// 协议规格见 docs/手机同步口协议与导入分享最小版-2026-12-22.md。
//
// 治理红线：包内不得携带密钥类字段（递归扫描 metadata 键名，命中整包拒绝）；
// source_uri 只收 http/https（不收手机本机 file:// 路径，既无意义也泄隐私）；
// 冲突（同 updated_at 内容不同）不自动合并、不覆盖，计数如实回报待确认；
// 过期条目（updated_at 更旧）跳过；截断与游标如实落 source_sync_state，
// 状态写 'imported' 而不是 'synced'——文件导入不是实时同步，不说假话。
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

pub const BUNDLE_FORMAT: &str = "copernicus-mobile-bundle";
pub const BUNDLE_VERSION: u64 = 1;
const MAX_BUNDLE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_ITEMS: usize = 5000;
const MAX_TITLE_CHARS: usize = 500;
const MAX_CONTENT_CHARS: usize = 200_000;
const MAX_REMOTE_ID_CHARS: usize = 200;

/// provider 与 item_type 一一对应（v1 收紧口径，新增类型走协议版本升级）。
const PROVIDER_ITEM_TYPES: [(&str, &str); 6] = [
    ("mobile_note", "note"),               // 随手记录
    ("mobile_share", "share"),             // 系统分享进来的一条
    ("mobile_photo", "photo"),             // 相册（只收元数据/说明，不收原图二进制）
    ("mobile_file", "file"),               // 文件（同上，不收二进制）
    ("mobile_contact", "contact"),         // 通讯录
    ("mobile_calendar", "calendar_event"), // 日历
];

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct MobileDevice {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_platform")]
    pub platform: String,
}
fn default_platform() -> String {
    "other".to_string()
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct MobileItem {
    pub provider: String,
    pub remote_id: String,
    pub item_type: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub source_uri: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted: bool,
    /// 缺省 life：手机多为个人数据，未标空间时不进工作空间搜索（隐私优先）。
    #[serde(default = "default_space")]
    pub space: String,
    #[serde(default)]
    pub metadata: serde_json::Value,
}
fn default_space() -> String {
    "life".to_string()
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct MobileBundle {
    pub format: String,
    pub version: u64,
    pub device: MobileDevice,
    #[serde(default)]
    pub exported_at: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub truncated: bool,
    #[serde(default)]
    pub note: Option<String>,
    pub items: Vec<MobileItem>,
}

fn parse_instant(raw: &str) -> Result<chrono::DateTime<chrono::Utc>, String> {
    chrono::DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .map_err(|_| format!("时间不是 RFC3339 格式：{raw}"))
}

fn metadata_has_secret_key(value: &serde_json::Value) -> bool {
    const SECRET_HINTS: [&str; 10] = [
        "token",
        "secret",
        "password",
        "passwd",
        "api_key",
        "apikey",
        "credential",
        "authorization",
        "private_key",
        "cookie",
    ];
    match value {
        serde_json::Value::Object(map) => map.iter().any(|(key, child)| {
            let lower = key.to_ascii_lowercase();
            SECRET_HINTS.iter().any(|hint| lower.contains(hint)) || metadata_has_secret_key(child)
        }),
        serde_json::Value::Array(list) => list.iter().any(metadata_has_secret_key),
        _ => false,
    }
}

/// 解析 + 全量校验。任一条不合规整包拒绝（原子性：不做一半导入）。
pub fn parse_bundle(raw: &str) -> Result<MobileBundle, String> {
    let bundle: MobileBundle =
        serde_json::from_str(raw).map_err(|e| format!("不是有效的手机分享包 JSON：{e}"))?;
    if bundle.format != BUNDLE_FORMAT || bundle.version != BUNDLE_VERSION {
        return Err(format!(
            "不是受支持的手机分享包（需要 format={BUNDLE_FORMAT}、version={BUNDLE_VERSION}）"
        ));
    }
    let device_id = bundle.device.id.trim();
    if device_id.is_empty()
        || device_id.chars().count() > 64
        || !device_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("device.id 只能是 1-64 位字母、数字、-、_".into());
    }
    if bundle.device.name.chars().count() > 100 {
        return Err("device.name 过长".into());
    }
    if !matches!(bundle.device.platform.as_str(), "ios" | "android" | "other") {
        return Err("device.platform 只能是 ios / android / other".into());
    }
    if !bundle.exported_at.is_empty() {
        parse_instant(&bundle.exported_at)?;
    }
    if let Some(cursor) = &bundle.cursor {
        if cursor.chars().count() > 500 {
            return Err("cursor 过长".into());
        }
    }
    if bundle.items.len() > MAX_ITEMS {
        return Err(format!(
            "单包最多 {MAX_ITEMS} 条，本包 {} 条，请分包并如实标注 truncated",
            bundle.items.len()
        ));
    }
    let mut seen_remote_ids = std::collections::HashSet::new();
    for item in &bundle.items {
        let expected_type = PROVIDER_ITEM_TYPES
            .iter()
            .find(|(provider, _)| *provider == item.provider)
            .map(|(_, item_type)| *item_type)
            .ok_or_else(|| format!("不支持的 provider：{}", item.provider))?;
        if item.item_type != expected_type {
            return Err(format!(
                "provider={} 的 item_type 应为 {expected_type}，收到 {}",
                item.provider, item.item_type
            ));
        }
        if item.remote_id.trim().is_empty()
            || item.remote_id.chars().count() > MAX_REMOTE_ID_CHARS
            || item
                .remote_id
                .chars()
                .any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(format!("remote_id 不合法：{}", item.remote_id));
        }
        if !seen_remote_ids.insert(item.remote_id.clone()) {
            return Err(format!(
                "包内 remote_id 重复：{}（建议带类型前缀，如 note:123）",
                item.remote_id
            ));
        }
        if item.title.chars().count() > MAX_TITLE_CHARS {
            return Err(format!("条目标题过长：{}", item.remote_id));
        }
        if item.content.chars().count() > MAX_CONTENT_CHARS {
            return Err(format!("条目正文过长：{}", item.remote_id));
        }
        parse_instant(&item.updated_at)
            .map_err(|_| format!("条目 {} 的 updated_at 不是 RFC3339 时间", item.remote_id))?;
        if !matches!(item.space.as_str(), "work" | "life") {
            return Err(format!(
                "条目 {} 的 space 只能是 work / life",
                item.remote_id
            ));
        }
        let uri = item.source_uri.trim();
        if !uri.is_empty() {
            let authority = uri
                .strip_prefix("https://")
                .or_else(|| uri.strip_prefix("http://"))
                .ok_or_else(|| {
                    format!("条目 {} 的 source_uri 只收 http/https 链接", item.remote_id)
                })?;
            if uri.chars().count() > 2048 || authority.split('/').next().unwrap_or("").contains('@')
            {
                return Err(format!(
                    "条目 {} 的 source_uri 过长或带账号信息",
                    item.remote_id
                ));
            }
        }
        if !item.metadata.is_object() && !item.metadata.is_null() {
            return Err(format!("条目 {} 的 metadata 必须是对象", item.remote_id));
        }
        if metadata_has_secret_key(&item.metadata) {
            return Err(format!(
                "条目 {} 的 metadata 疑似含密钥字段，整包拒绝（分享包不带密钥）",
                item.remote_id
            ));
        }
    }
    Ok(bundle)
}

fn source_id_for(bundle: &MobileBundle) -> String {
    format!("mobile:{}", bundle.device.id.trim())
}

fn ensure_tables(db: &rusqlite::Connection) -> Result<(), String> {
    // 与 daemon::init_schema 同口径的 IF NOT EXISTS 兜底（旧库/测试库也能导入）。
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS source_items (
            id TEXT PRIMARY KEY,
            source_id TEXT NOT NULL,
            provider TEXT NOT NULL,
            remote_id TEXT NOT NULL,
            item_type TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL DEFAULT '',
            source_uri TEXT NOT NULL DEFAULT '',
            version TEXT NOT NULL DEFAULT '',
            deleted INTEGER NOT NULL DEFAULT 0,
            space TEXT NOT NULL CHECK(space IN ('work','life')),
            metadata TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL DEFAULT '',
            synced_at TEXT NOT NULL,
            UNIQUE(source_id,remote_id)
        );
        CREATE TABLE IF NOT EXISTS source_sync_state (
            source_id TEXT PRIMARY KEY,
            cursor TEXT,
            status TEXT NOT NULL DEFAULT 'idle',
            last_success_at TEXT,
            last_error TEXT,
            updated_at TEXT NOT NULL,
            truncated INTEGER NOT NULL DEFAULT 0,
            sync_note TEXT
        );
        CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY,
            event TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            risk TEXT NOT NULL DEFAULT 'L1',
            created_at TEXT NOT NULL
        );",
    )
    .map_err(|e| e.to_string())
}

#[derive(Default, Serialize, Clone, Debug, PartialEq)]
pub struct ImportCounts {
    pub total: usize,
    pub created: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub skipped_stale: usize,
    pub conflicts: usize,
    pub deleted_applied: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct BundleSummary {
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub source_id: String,
    pub exported_at: String,
    pub cursor: Option<String>,
    pub truncated: bool,
    pub note: Option<String>,
    pub counts: ImportCounts,
    /// 各 provider 条数（预览时让用户看清包里有什么）。
    pub by_provider: Vec<(String, usize)>,
}

enum Classification {
    Create,
    Update,
    Unchanged,
    Stale,
    Conflict,
    Delete,
}

fn classify(
    db: &rusqlite::Connection,
    source_id: &str,
    item: &MobileItem,
) -> Result<Classification, String> {
    let existing = db
        .query_row(
            "SELECT provider,item_type,title,content,source_uri,deleted,space,metadata,updated_at
             FROM source_items WHERE source_id=?1 AND remote_id=?2",
            rusqlite::params![source_id, item.remote_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)? != 0,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, String>(8)?,
                ))
            },
        )
        .ok();
    let Some((
        provider,
        item_type,
        title,
        content,
        source_uri,
        deleted,
        space,
        metadata,
        updated_at,
    )) = existing
    else {
        return Ok(if item.deleted {
            Classification::Delete
        } else {
            Classification::Create
        });
    };
    let incoming_at = parse_instant(&item.updated_at)?;
    // 库里旧条目 updated_at 可能为空/非 RFC3339（其他通道口径）：解析不了时
    // 不敢判新旧，按冲突处理——不覆盖、计数待确认，绝不猜。
    let existing_at = match parse_instant(&updated_at) {
        Ok(at) => at,
        Err(_) => return Ok(Classification::Conflict),
    };
    if incoming_at < existing_at {
        return Ok(Classification::Stale);
    }
    if incoming_at == existing_at {
        let same = provider == item.provider
            && item_type == item.item_type
            && title == item.title
            && content == item.content
            && source_uri == item.source_uri
            && deleted == item.deleted
            && space == item.space
            && metadata == normalized_metadata(item);
        return Ok(if same {
            Classification::Unchanged
        } else {
            Classification::Conflict
        });
    }
    Ok(if item.deleted {
        Classification::Delete
    } else {
        Classification::Update
    })
}

fn normalized_metadata(item: &MobileItem) -> String {
    if item.metadata.is_null() {
        "{}".to_string()
    } else {
        item.metadata.to_string()
    }
}

fn tally(counts: &mut ImportCounts, class: &Classification) {
    counts.total += 1;
    match class {
        Classification::Create => counts.created += 1,
        Classification::Update => counts.updated += 1,
        Classification::Unchanged => counts.unchanged += 1,
        Classification::Stale => counts.skipped_stale += 1,
        Classification::Conflict => counts.conflicts += 1,
        Classification::Delete => counts.deleted_applied += 1,
    }
}

fn summarize(db: &rusqlite::Connection, bundle: &MobileBundle) -> Result<BundleSummary, String> {
    let source_id = source_id_for(bundle);
    let mut counts = ImportCounts::default();
    let mut by_provider: Vec<(String, usize)> = Vec::new();
    for item in &bundle.items {
        tally(&mut counts, &classify(db, &source_id, item)?);
        match by_provider.iter_mut().find(|(p, _)| *p == item.provider) {
            Some((_, n)) => *n += 1,
            None => by_provider.push((item.provider.clone(), 1)),
        }
    }
    Ok(BundleSummary {
        device_id: bundle.device.id.clone(),
        device_name: bundle.device.name.clone(),
        platform: bundle.device.platform.clone(),
        source_id,
        exported_at: bundle.exported_at.clone(),
        cursor: bundle.cursor.clone(),
        truncated: bundle.truncated,
        note: bundle.note.clone(),
        counts,
        by_provider,
    })
}

/// 导入（事务内）：只写 Create/Update/Delete，冲突与过期不覆盖。
/// 游标只在包里带了才推进；truncated/note 如实落库；状态 'imported'。
pub fn import_bundle(
    db: &mut rusqlite::Connection,
    bundle: &MobileBundle,
) -> Result<BundleSummary, String> {
    ensure_tables(db)?;
    let summary = summarize(db, bundle)?;
    let source_id = summary.source_id.clone();
    let now = chrono::Utc::now().to_rfc3339();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for item in &bundle.items {
        match classify(&tx, &source_id, item)? {
            Classification::Create | Classification::Update | Classification::Delete => {
                tx.execute(
                    "INSERT INTO source_items(id,source_id,provider,remote_id,item_type,title,content,source_uri,version,deleted,space,metadata,updated_at,synced_at)
                     VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'',?9,?10,?11,?12,?13)
                     ON CONFLICT(source_id,remote_id) DO UPDATE SET
                       provider=excluded.provider,item_type=excluded.item_type,
                       title=excluded.title,content=excluded.content,
                       source_uri=excluded.source_uri,deleted=excluded.deleted,
                       space=excluded.space,metadata=excluded.metadata,
                       updated_at=excluded.updated_at,synced_at=excluded.synced_at",
                    rusqlite::params![
                        uuid::Uuid::new_v4().to_string(),
                        source_id,
                        item.provider,
                        item.remote_id,
                        item.item_type,
                        item.title,
                        item.content,
                        item.source_uri,
                        item.deleted as i64,
                        item.space,
                        normalized_metadata(item),
                        item.updated_at,
                        now,
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
            Classification::Unchanged | Classification::Stale | Classification::Conflict => {}
        }
    }
    tx.execute(
        "INSERT INTO source_sync_state(source_id,cursor,status,last_success_at,last_error,updated_at,truncated,sync_note)
         VALUES(?1,?2,'imported',?3,NULL,?3,?4,?5)
         ON CONFLICT(source_id) DO UPDATE SET
           cursor=COALESCE(excluded.cursor,source_sync_state.cursor),
           status='imported',last_success_at=excluded.last_success_at,
           last_error=NULL,updated_at=excluded.updated_at,
           truncated=excluded.truncated,sync_note=excluded.sync_note",
        rusqlite::params![
            source_id,
            bundle.cursor,
            now,
            bundle.truncated as i64,
            bundle.note,
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'mobile_bundle_imported',?2,'L1',?3)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            format!(
                "device={} total={} created={} updated={} unchanged={} stale={} conflicts={} deleted={} truncated={}",
                bundle.device.id,
                summary.counts.total,
                summary.counts.created,
                summary.counts.updated,
                summary.counts.unchanged,
                summary.counts.skipped_stale,
                summary.counts.conflicts,
                summary.counts.deleted_applied,
                bundle.truncated,
            ),
            now,
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(summary)
}

/// 导出分享包：全部 mobile_* 条目（含删除墓碑，但墓碑不带正文）。
/// 超上限时 truncated=true 如实标注，不冒充全量。
pub fn export_bundle(db: &rusqlite::Connection) -> Result<MobileBundle, String> {
    ensure_tables(db)?;
    let mut stmt = db
        .prepare(
            "SELECT provider,remote_id,item_type,title,content,source_uri,deleted,space,metadata,updated_at
             FROM source_items WHERE provider LIKE 'mobile\\_%' ESCAPE '\\'
             ORDER BY updated_at DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([(MAX_ITEMS + 1) as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)? != 0,
                row.get::<_, String>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, String>(9)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let truncated = rows.len() > MAX_ITEMS;
    let mut cursor: Option<String> = None;
    let mut items = Vec::new();
    for (
        provider,
        remote_id,
        item_type,
        title,
        content,
        source_uri,
        deleted,
        space,
        metadata,
        updated_at,
    ) in rows.into_iter().take(MAX_ITEMS)
    {
        if cursor.is_none() && !updated_at.is_empty() {
            cursor = Some(updated_at.clone());
        }
        items.push(MobileItem {
            provider,
            remote_id,
            item_type,
            // 删除墓碑只传删除信号，不把已删正文再分享出去。
            title: if deleted { String::new() } else { title },
            content: if deleted { String::new() } else { content },
            source_uri: if deleted { String::new() } else { source_uri },
            updated_at,
            deleted,
            space,
            metadata: if deleted {
                serde_json::json!({})
            } else {
                serde_json::from_str(&metadata).unwrap_or_else(|_| serde_json::json!({}))
            },
        });
    }
    Ok(MobileBundle {
        format: BUNDLE_FORMAT.to_string(),
        version: BUNDLE_VERSION,
        device: MobileDevice {
            id: "desktop-share".to_string(),
            name: "Copernicus 桌面端".to_string(),
            platform: "other".to_string(),
        },
        exported_at: chrono::Utc::now().to_rfc3339(),
        cursor,
        truncated,
        note: truncated.then(|| format!("条目超过单包上限 {MAX_ITEMS}，本包只含最近更新的一部分")),
        items,
    })
}

fn read_bundle_file(path: &str) -> Result<MobileBundle, String> {
    let metadata = std::fs::metadata(path).map_err(|e| format!("无法读取分享包文件：{e}"))?;
    if metadata.len() > MAX_BUNDLE_BYTES {
        return Err("分享包超过 10MB 上限，请分包导入".into());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    parse_bundle(&raw)
}

/// 预览：只读分类计数，不写库。界面先预览、用户确认后才导入。
#[tauri::command]
pub async fn cmd_preview_mobile_bundle(
    app: AppHandle,
    path: String,
) -> Result<BundleSummary, String> {
    let bundle = read_bundle_file(&path)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    summarize(&db, &bundle)
}

#[tauri::command]
pub async fn cmd_import_mobile_bundle(
    app: AppHandle,
    path: String,
) -> Result<BundleSummary, String> {
    let bundle = read_bundle_file(&path)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut db = daemon.db.lock().unwrap();
    import_bundle(&mut db, &bundle)
}

#[derive(Serialize)]
pub struct MobileExportResult {
    pub path: String,
    pub count: usize,
    pub truncated: bool,
}

#[tauri::command]
pub async fn cmd_export_mobile_share_bundle(
    app: AppHandle,
    path: String,
) -> Result<MobileExportResult, String> {
    let bundle = {
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        export_bundle(&db)?
    };
    let count = bundle.items.len();
    let truncated = bundle.truncated;
    let json = serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("写入分享包失败：{e}"))?;
    Ok(MobileExportResult {
        path,
        count,
        truncated,
    })
}

#[derive(Serialize)]
pub struct MobileItemView {
    pub provider: String,
    pub title: String,
    pub excerpt: String,
    pub space: String,
    pub updated_at: String,
    pub synced_at: String,
}

/// 最近导入的手机条目（真实读库；空就是空，不编示例数据）。
#[tauri::command]
pub async fn cmd_list_mobile_items(app: AppHandle) -> Result<Vec<MobileItemView>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    ensure_tables(&db)?;
    let mut stmt = db
        .prepare(
            "SELECT provider,title,content,space,updated_at,synced_at FROM source_items
             WHERE provider LIKE 'mobile\\_%' ESCAPE '\\' AND deleted=0
             ORDER BY synced_at DESC LIMIT 50",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let content: String = row.get(2)?;
            Ok(MobileItemView {
                provider: row.get(0)?,
                title: row.get(1)?,
                excerpt: content.chars().take(200).collect(),
                space: row.get(3)?,
                updated_at: row.get(4)?,
                synced_at: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// 点选要导入的分享包（不让用户手输路径）。
#[tauri::command]
pub async fn cmd_pick_mobile_bundle_source(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择手机分享包")
            .add_filter("Copernicus 手机分享包", &["json"])
            .blocking_pick_file()
            .and_then(|path| path.into_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

/// 点选分享包导出目的地。
#[tauri::command]
pub async fn cmd_pick_mobile_bundle_destination(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("导出手机分享包")
            .set_file_name("copernicus-mobile-share.json")
            .add_filter("Copernicus 手机分享包", &["json"])
            .blocking_save_file()
            .and_then(|path| path.into_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bundle_json(items: &str) -> String {
        format!(
            r#"{{"format":"copernicus-mobile-bundle","version":1,
                "device":{{"id":"iphone-1","name":"我的手机","platform":"ios"}},
                "exported_at":"2026-12-22T01:00:00+08:00","cursor":"cur-1",
                "truncated":false,"items":[{items}]}}"#
        )
    }
    fn note(remote_id: &str, content: &str, updated_at: &str) -> String {
        format!(
            r#"{{"provider":"mobile_note","remote_id":"{remote_id}","item_type":"note",
                "title":"随手记","content":"{content}","updated_at":"{updated_at}","space":"life"}}"#
        )
    }
    fn db() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        ensure_tables(&conn).unwrap();
        conn
    }

    #[test]
    fn parse_rejects_bad_format_provider_secret_and_file_uri() {
        assert!(parse_bundle("{}").is_err());
        let bad_provider = bundle_json(
            r#"{"provider":"mobile_health","remote_id":"h:1","item_type":"note","updated_at":"2026-12-22T01:00:00+08:00"}"#,
        );
        assert!(parse_bundle(&bad_provider).is_err());
        let secret = bundle_json(
            r#"{"provider":"mobile_share","remote_id":"s:1","item_type":"share","updated_at":"2026-12-22T01:00:00+08:00","metadata":{"api_token":"x"}}"#,
        );
        assert!(parse_bundle(&secret).is_err());
        let file_uri = bundle_json(
            r#"{"provider":"mobile_share","remote_id":"s:1","item_type":"share","source_uri":"file:///private/x","updated_at":"2026-12-22T01:00:00+08:00"}"#,
        );
        assert!(parse_bundle(&file_uri).is_err());
        let dup = bundle_json(&format!(
            "{},{}",
            note("note:1", "a", "2026-12-22T01:00:00+08:00"),
            note("note:1", "b", "2026-12-22T02:00:00+08:00")
        ));
        assert!(parse_bundle(&dup).is_err());
    }

    #[test]
    fn import_is_idempotent_and_never_overwrites_conflict_or_stale() {
        let mut conn = db();
        let v1 = parse_bundle(&bundle_json(&note(
            "note:1",
            "第一版",
            "2026-12-22T01:00:00+08:00",
        )))
        .unwrap();
        let first = import_bundle(&mut conn, &v1).unwrap();
        assert_eq!(first.counts.created, 1);
        // 同包重导：幂等 unchanged，不重复建行。
        let again = import_bundle(&mut conn, &v1).unwrap();
        assert_eq!(again.counts.unchanged, 1);
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM source_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
        // 同时间不同内容 = 冲突，不覆盖。
        let conflict = parse_bundle(&bundle_json(&note(
            "note:1",
            "被改过",
            "2026-12-22T01:00:00+08:00",
        )))
        .unwrap();
        assert_eq!(
            import_bundle(&mut conn, &conflict)
                .unwrap()
                .counts
                .conflicts,
            1
        );
        // 更旧 = 过期跳过。
        let stale = parse_bundle(&bundle_json(&note(
            "note:1",
            "旧版",
            "2026-12-21T01:00:00+08:00",
        )))
        .unwrap();
        assert_eq!(
            import_bundle(&mut conn, &stale)
                .unwrap()
                .counts
                .skipped_stale,
            1
        );
        let content: String = conn
            .query_row("SELECT content FROM source_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(content, "第一版");
        // 更新 + 墓碑。
        let newer = parse_bundle(&bundle_json(&note(
            "note:1",
            "第二版",
            "2026-12-22T03:00:00+08:00",
        )))
        .unwrap();
        assert_eq!(import_bundle(&mut conn, &newer).unwrap().counts.updated, 1);
        let tombstone = parse_bundle(&bundle_json(
            r#"{"provider":"mobile_note","remote_id":"note:1","item_type":"note","updated_at":"2026-12-22T04:00:00+08:00","deleted":true,"space":"life"}"#,
        ))
        .unwrap();
        assert_eq!(
            import_bundle(&mut conn, &tombstone)
                .unwrap()
                .counts
                .deleted_applied,
            1
        );
        // 游标与状态如实落库：imported 不是 synced。
        let (cursor, status): (String, String) = conn
            .query_row(
                "SELECT cursor,status FROM source_sync_state WHERE source_id='mobile:iphone-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(cursor, "cur-1");
        assert_eq!(status, "imported");
    }

    #[test]
    fn export_round_trips_and_tombstone_carries_no_content() {
        let mut conn = db();
        let v1 = parse_bundle(&bundle_json(&format!(
            "{},{}",
            note("note:1", "留着", "2026-12-22T01:00:00+08:00"),
            note("note:2", "删掉的正文", "2026-12-22T01:00:00+08:00")
        )))
        .unwrap();
        import_bundle(&mut conn, &v1).unwrap();
        let tombstone = parse_bundle(&bundle_json(
            r#"{"provider":"mobile_note","remote_id":"note:2","item_type":"note","title":"删掉的","content":"删掉的正文","updated_at":"2026-12-22T05:00:00+08:00","deleted":true,"space":"life"}"#,
        ))
        .unwrap();
        import_bundle(&mut conn, &tombstone).unwrap();
        let exported = export_bundle(&conn).unwrap();
        assert_eq!(exported.items.len(), 2);
        let deleted = exported.items.iter().find(|i| i.deleted).unwrap();
        assert_eq!(deleted.content, "");
        assert_eq!(deleted.title, "");
        // 导出的包能被自己的解析器接受（往返）。
        let raw = serde_json::to_string(&exported).unwrap();
        assert!(parse_bundle(&raw).is_ok());
    }
}
