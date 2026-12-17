use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

const MODEL: &str = "nomic-embed-text";
const AUTOBUILD_BATCH_DELAY_SECS: u64 = 2;

static AUTOBUILD_RUNNING: AtomicBool = AtomicBool::new(false);

pub fn register_sqlite_vec() {
    static REGISTER: std::sync::Once = std::sync::Once::new();
    REGISTER.call_once(|| unsafe {
        rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute(
            sqlite_vec::sqlite3_vec_init as *const (),
        )));
    });
}

#[derive(Serialize)]
struct EmbedRequest<'a> {
    model: &'a str,
    input: &'a [String],
}

#[derive(Deserialize)]
struct EmbedResponse {
    embeddings: Vec<Vec<f32>>,
}

#[derive(Serialize)]
pub struct SemanticHit {
    pub path: String,
    pub score: f32,
    pub excerpt: String,
}

fn init_vectors(db: &Connection) -> Result<(), String> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS document_chunk_vectors (
        path TEXT NOT NULL, chunk_index INTEGER NOT NULL, model TEXT NOT NULL,
        indexed_at TEXT NOT NULL, excerpt TEXT NOT NULL, vector TEXT NOT NULL,
        PRIMARY KEY(path,chunk_index)
    );
    CREATE TABLE IF NOT EXISTS semantic_index_completed (
        path TEXT PRIMARY KEY, model TEXT NOT NULL, indexed_at TEXT NOT NULL
    )",
    )
    .map_err(|e| e.to_string())
}

pub(crate) fn ensure_index_tables(db: &Connection) -> Result<(), String> {
    init_vectors(db)
}

fn chunks(content: &str) -> Vec<String> {
    let chars: Vec<char> = content.chars().collect();
    chars
        .chunks(1500)
        .map(|slice| slice.iter().collect())
        .collect()
}

fn indexed_documents(db: &Connection) -> Result<Vec<(String, String, String)>, String> {
    let mut stmt = db.prepare("SELECT d.path,d.content,d.indexed_at FROM indexed_documents d
        LEFT JOIN semantic_index_completed c ON c.path=d.path AND c.model=?1 AND c.indexed_at=d.indexed_at
        WHERE c.path IS NULL ORDER BY d.path LIMIT 25")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([MODEL], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn document_chunks(db: &Connection, path: &str, stamp: &str) -> Result<usize, String> {
    db.query_row(
        "SELECT content FROM indexed_documents WHERE path=?1 AND indexed_at=?2",
        rusqlite::params![path, stamp],
        |r| r.get::<_, String>(0),
    )
    .map(|content| {
        chunks(&content)
            .into_iter()
            .filter(|part| !part.trim().is_empty())
            .count()
    })
    .map_err(|e| e.to_string())
}

fn completed_documents(db: &Connection) -> Result<usize, String> {
    db.query_row(
        "SELECT COUNT(*) FROM indexed_documents d JOIN semantic_index_completed c
        ON c.path=d.path AND c.model=?1 AND c.indexed_at=d.indexed_at",
        [MODEL],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct IndexProgress {
    pub chunks: usize,
    pub completed_documents: usize,
    pub total_documents: usize,
    pub remaining_documents: usize,
    pub complete: bool,
}

fn remaining_documents(db: &Connection) -> Result<usize, String> {
    db.query_row("SELECT COUNT(*) FROM indexed_documents d
        LEFT JOIN semantic_index_completed c ON c.path=d.path AND c.model=?1 AND c.indexed_at=d.indexed_at
        WHERE c.path IS NULL", [MODEL], |r| r.get(0)).map_err(|e| e.to_string())
}

pub(crate) async fn embed(base: &str, input: &str) -> Result<Vec<f32>, String> {
    embed_batch(base, &[input.to_string()])
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| "Embedding 返回为空".into())
}

async fn embed_batch(base: &str, input: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if input.is_empty() {
        return Ok(Vec::new());
    }
    let response = crate::router::ollama_client(base)
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("{}/api/embed", base.trim_end_matches('/')))
        .json(&EmbedRequest {
            model: MODEL,
            input,
        })
        .send()
        .await
        .map_err(|e| format!("本地 Embedding 服务不可用：{e}"))?
        .error_for_status()
        .map_err(|e| format!("请检查 Ollama 是否已安装 {MODEL}：{e}"))?;
    let vectors = response
        .json::<EmbedResponse>()
        .await
        .map_err(|e| e.to_string())?
        .embeddings;
    if vectors
        .iter()
        .any(|vector| vector.is_empty() || vector.iter().any(|n| !n.is_finite()))
    {
        return Err("Embedding 向量无效".into());
    }
    Ok(vectors)
}

#[tauri::command]
pub async fn cmd_build_semantic_index(app: AppHandle) -> Result<IndexProgress, String> {
    build_semantic_index_once(&app).await
}

/// 单轮增量构建：只处理尚未完成语义索引的文档（每轮最多 25 份），
/// 只补缺失的 chunk。可被手动按钮与自动循环复用。
pub(crate) async fn build_semantic_index_once(app: &AppHandle) -> Result<IndexProgress, String> {
    let (base, documents, total_documents) = {
        let daemon = app.state::<crate::daemon::Daemon>();
        let base = daemon.router.lock().await.local_url.clone();
        let db = daemon.db.lock().unwrap();
        init_vectors(&db)?;
        (
            base,
            indexed_documents(&db)?,
            db.query_row("SELECT COUNT(*) FROM indexed_documents", [], |r| {
                r.get::<_, usize>(0)
            })
            .map_err(|e| e.to_string())?,
        )
    };
    let mut done = 0;
    for (path, content, indexed_at) in documents {
        let missing: Vec<(usize, String)> = {
            let daemon = app.state::<crate::daemon::Daemon>();
            let db = daemon.db.lock().unwrap();
            chunks(&content).into_iter().enumerate().filter(|(_, part)| !part.trim().is_empty()).filter(|(index, _)|
                db.query_row("SELECT 1 FROM document_chunk_vectors WHERE path=?1 AND chunk_index=?2 AND model=?3 AND indexed_at=?4", rusqlite::params![path,*index as i64,MODEL,indexed_at], |_| Ok(())).is_err()).collect()
        };
        for batch in missing.chunks(32) {
            let inputs: Vec<String> = batch.iter().map(|(_, input)| input.clone()).collect();
            let vectors = embed_batch(&base, &inputs).await?;
            if vectors.len() != batch.len() {
                return Err(format!(
                    "Embedding 返回数量不匹配：请求 {} 段，返回 {} 段",
                    batch.len(),
                    vectors.len()
                ));
            }
            for ((index, input), vector) in batch.iter().zip(vectors) {
                let daemon = app.state::<crate::daemon::Daemon>();
                let db = daemon.db.lock().unwrap();
                db.execute("INSERT INTO document_chunk_vectors(path,chunk_index,model,indexed_at,excerpt,vector)
                VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(path,chunk_index) DO UPDATE SET
                model=excluded.model,indexed_at=excluded.indexed_at,excerpt=excluded.excerpt,vector=excluded.vector",
                rusqlite::params![path,*index as i64,MODEL,indexed_at,input.chars().take(180).collect::<String>(),serde_json::to_string(&vector).map_err(|e| e.to_string())?])
                .map_err(|e| e.to_string())?;
                done += 1;
            }
        }
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        let expected_chunks = document_chunks(&db, &path, &indexed_at)?;
        let indexed_chunks: usize = db.query_row("SELECT COUNT(*) FROM document_chunk_vectors WHERE path=?1 AND model=?2 AND indexed_at=?3", rusqlite::params![path, MODEL, indexed_at], |r| r.get(0)).map_err(|e| e.to_string())?;
        if indexed_chunks < expected_chunks {
            continue;
        }
        db.execute(
            "INSERT INTO semantic_index_completed(path,model,indexed_at) VALUES(?1,?2,?3)
            ON CONFLICT(path) DO UPDATE SET model=excluded.model,indexed_at=excluded.indexed_at",
            rusqlite::params![path, MODEL, indexed_at],
        )
        .map_err(|e| e.to_string())?;
    }
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    let remaining = remaining_documents(&db)?;
    Ok(IndexProgress {
        chunks: done,
        completed_documents: completed_documents(&db)?,
        total_documents,
        remaining_documents: remaining,
        complete: remaining == 0,
    })
}

struct AutoBuildGuard;

impl Drop for AutoBuildGuard {
    fn drop(&mut self) {
        AUTOBUILD_RUNNING.store(false, Ordering::Release);
    }
}

fn has_pending_semantic_documents(db: &Connection) -> Result<bool, String> {
    remaining_documents(db).map(|n| n > 0)
}

/// 自动增量语义索引：资料扫描完成后与启动时触发，后台循环直到没有待索引文档。
/// 一次只允许一个循环；没有待索引文档时静默退出（不发事件，避免打扰）；
/// 本地 Embedding 不可用时如实发 failed 事件并停止，等下次触发再重试。
pub fn spawn_semantic_autobuild(app: AppHandle, initial_delay_secs: u64) {
    if AUTOBUILD_RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return; // 已有自动索引在跑，无需重复
    }
    tauri::async_runtime::spawn(async move {
        let _guard = AutoBuildGuard;
        if initial_delay_secs > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(initial_delay_secs)).await;
        }
        {
            let daemon = app.state::<crate::daemon::Daemon>();
            let db = daemon.db.lock().unwrap();
            match has_pending_semantic_documents(&db) {
                Ok(true) => {}
                Ok(false) => return,
                Err(error) => {
                    app.emit(
                        "semantic-index-updated",
                        serde_json::json!({"state": "failed", "error": error}),
                    )
                    .ok();
                    return;
                }
            }
        }
        loop {
            let progress = match build_semantic_index_once(&app).await {
                Ok(progress) => progress,
                Err(error) => {
                    app.emit(
                        "semantic-index-updated",
                        serde_json::json!({"state": "failed", "error": error}),
                    )
                    .ok();
                    return;
                }
            };
            app.emit(
                "semantic-index-updated",
                serde_json::json!({"state": "running", "progress": progress}),
            )
            .ok();
            if progress.complete {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_secs(AUTOBUILD_BATCH_DELAY_SECS)).await;
        }
    });
}

#[tauri::command]
pub async fn cmd_semantic_search(
    app: AppHandle,
    query: String,
) -> Result<Vec<SemanticHit>, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 200 {
        return Err("请输入 1–200 字的搜索内容".into());
    }
    let base = {
        let daemon = app.state::<crate::daemon::Daemon>();
        let base = daemon.router.lock().await.local_url.clone();
        base
    };
    let target = embed(&base, query).await?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    search_with_vector(&db, &target, &crate::brain::selected_ontology_space(&db))
}

pub(crate) fn search_with_vector(
    db: &Connection,
    target: &[f32],
    space: &str,
) -> Result<Vec<SemanticHit>, String> {
    init_vectors(&db)?;
    let serialized = serde_json::to_string(&target).map_err(|e| e.to_string())?;
    let mut stmt = db.prepare("SELECT v.path,v.excerpt,vec_distance_cosine(vec_f32(v.vector),vec_f32(?2)) AS distance
        FROM document_chunk_vectors v JOIN indexed_documents d ON v.path=d.path AND v.indexed_at=d.indexed_at
        WHERE v.model=?1 AND EXISTS(
            SELECT 1 FROM ontology_nodes n
            WHERE n.kind IN ('document','spreadsheet') AND json_extract(n.props,'$.path')=v.path
            AND (n.space=?3 OR EXISTS(
                SELECT 1 FROM ontology_space_grants g WHERE g.node_id=n.id AND g.to_space=?3
            ))
        ) ORDER BY distance ASC LIMIT 20")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![MODEL, serialized, space], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, f32>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut hits = Vec::new();
    for row in rows {
        let (path, excerpt, distance) = row.map_err(|e| e.to_string())?;
        if hits.iter().any(|hit: &SemanticHit| hit.path == path) {
            continue;
        }
        hits.push(SemanticHit {
            path,
            score: 1.0 - distance,
            excerpt,
        });
        if hits.len() == 20 {
            break;
        }
    }
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::{chunks, embed, register_sqlite_vec};

    fn search_fixture() -> rusqlite::Connection {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE indexed_documents(path TEXT PRIMARY KEY,content TEXT,indexed_at TEXT);
             CREATE TABLE ontology_nodes(id TEXT PRIMARY KEY,kind TEXT,props TEXT,space TEXT);
             CREATE TABLE ontology_space_grants(node_id TEXT,to_space TEXT);",
        )
        .unwrap();
        db
    }

    fn add_source(db: &rusqlite::Connection, path: &str, kind: &str, space: &str) {
        db.execute(
            "INSERT INTO ontology_nodes VALUES(?1,?2,json_object('path',?1),?3)",
            rusqlite::params![path, kind, space],
        )
        .unwrap();
    }

    #[test]
    fn splits_long_documents_without_losing_tail() {
        let input = "甲".repeat(1600) + "结尾";
        let parts = chunks(&input);
        assert_eq!(parts.len(), 2);
        assert!(parts[1].ends_with("结尾"));
    }

    #[test]
    fn includes_documents_beyond_one_thousand() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE indexed_documents(path TEXT PRIMARY KEY,content TEXT,indexed_at TEXT)",
        )
        .unwrap();
        let tx = db.transaction().unwrap();
        for index in 0..1001 {
            tx.execute(
                "INSERT INTO indexed_documents VALUES(?1,'正文','now')",
                [format!("/{index}.txt")],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        super::init_vectors(&db).unwrap();
        assert_eq!(super::indexed_documents(&db).unwrap().len(), 25);
        for (path, _, stamp) in super::indexed_documents(&db).unwrap() {
            db.execute(
                "INSERT INTO semantic_index_completed VALUES(?1,?2,?3)",
                rusqlite::params![path, super::MODEL, stamp],
            )
            .unwrap();
        }
        assert_eq!(super::remaining_documents(&db).unwrap(), 976);
        assert_eq!(super::indexed_documents(&db).unwrap().len(), 25);
    }

    #[test]
    fn sqlite_vec_orders_neighbors() {
        register_sqlite_vec();
        let db = rusqlite::Connection::open_in_memory().unwrap();
        let near: f32 = db
            .query_row(
                "SELECT vec_distance_cosine(vec_f32('[1,0]'),vec_f32('[0.9,0.1]'))",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let far: f32 = db
            .query_row(
                "SELECT vec_distance_cosine(vec_f32('[1,0]'),vec_f32('[0,1]'))",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(near < far);
    }

    #[test]
    fn ranks_document_chunks_and_ignores_stale_vectors() {
        register_sqlite_vec();
        let db = search_fixture();
        super::init_vectors(&db).unwrap();
        for (path, vector, stamp) in [
            ("/near.csv", "[0.9,0.1]", "new"),
            ("/far.txt", "[0,1]", "new"),
            ("/stale.txt", "[1,0]", "old"),
        ] {
            add_source(
                &db,
                path,
                if path.ends_with(".csv") {
                    "spreadsheet"
                } else {
                    "document"
                },
                "work",
            );
            db.execute(
                "INSERT INTO indexed_documents VALUES(?1,'正文','new')",
                [path],
            )
            .unwrap();
            db.execute(
                "INSERT INTO document_chunk_vectors VALUES(?1,0,?2,?3,'片段',?4)",
                rusqlite::params![path, super::MODEL, stamp, vector],
            )
            .unwrap();
        }
        // More hidden chunks than the result limit: filtering must precede ranking.
        for i in 0..24 {
            let path = format!("/life/{i}.txt");
            add_source(&db, &path, "document", "life");
            db.execute(
                "INSERT INTO indexed_documents VALUES(?1,'生活资料','new')",
                [&path],
            )
            .unwrap();
            db.execute(
                "INSERT INTO document_chunk_vectors VALUES(?1,0,?2,'new','生活资料','[1,0]')",
                rusqlite::params![path, super::MODEL],
            )
            .unwrap();
        }
        let hits = super::search_with_vector(&db, &[1.0, 0.0], "work").unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].path, "/near.csv");
        db.execute(
            "INSERT INTO ontology_space_grants VALUES('/life/0.txt','work')",
            [],
        )
        .unwrap();
        let hits = super::search_with_vector(&db, &[1.0, 0.0], "work").unwrap();
        assert_eq!(hits[0].path, "/life/0.txt");
        assert_eq!(hits.len(), 3);
    }

    #[tokio::test]
    async fn calls_local_embedding_endpoint() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = [0u8; 2048];
            let n = stream.read(&mut bytes).await.unwrap();
            let request = String::from_utf8_lossy(&bytes[..n]);
            assert!(request.starts_with("POST /api/embed "));
            let reply = r#"{"embeddings":[[1.0,0.0]]}"#;
            stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\n\r\n{}",reply.len(),reply).as_bytes()).await.unwrap();
        });
        assert_eq!(
            embed(&format!("http://{addr}"), "项目计划").await.unwrap(),
            vec![1.0, 0.0]
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn real_model_ranks_related_chinese_documents_when_enabled() {
        if std::env::var("COPERNICUS_OLLAMA_LIVE").ok().as_deref() != Some("1") {
            return;
        }
        register_sqlite_vec();
        let db = search_fixture();
        super::init_vectors(&db).unwrap();
        for (path, content) in [
            ("/trip.txt", "下周去上海出差，需要预订高铁票和酒店。"),
            ("/backup.txt", "服务器数据库每日备份，保留七天快照。"),
        ] {
            add_source(&db, path, "document", "work");
            let vector = embed("http://127.0.0.1:11434", content).await.unwrap();
            db.execute(
                "INSERT INTO indexed_documents VALUES(?1,?2,'now')",
                rusqlite::params![path, content],
            )
            .unwrap();
            db.execute(
                "INSERT INTO document_chunk_vectors VALUES(?1,0,?2,'now',?3,?4)",
                rusqlite::params![
                    path,
                    super::MODEL,
                    content,
                    serde_json::to_string(&vector).unwrap()
                ],
            )
            .unwrap();
        }
        let query = embed("http://127.0.0.1:11434", "安排上海差旅住宿和车票")
            .await
            .unwrap();
        let hits = super::search_with_vector(&db, &query, "work").unwrap();
        assert_eq!(hits[0].path, "/trip.txt");
        assert!(
            hits[0].score >= 0.65,
            "related document score: {}",
            hits[0].score
        );
    }
}
