// Ollama 命令行版一键安装（免客户端）。
// 哲学⑧：未装本机 AI 时不再只给下载页链接——一次确认后下载、解压、拉起、
// 自动接入全程自动；确认属于安装软件的副作用（哲学⑥⑧：扩权才确认）。
// 哲学⑪：来源、体积、安装目录在确认框如实告知；任何一步失败如实报错，
// 不冒充装好，也不留半成品冒充可用（失败后残留文件会在下次安装时覆盖）。

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const OLLAMA_CLI_DEFAULT_URL: &str =
    "https://github.com/ollama/ollama/releases/latest/download/ollama-windows-amd64.zip";
/// 确认框里如实告知的参考体积（官方 zip 当前约 1.7GB，版本会浮动，措辞用"约"）。
pub const OLLAMA_CLI_SIZE_NOTE: &str = "约 1.7GB";

#[derive(Serialize)]
pub struct OllamaCliInstallResult {
    pub status: String,
    pub exe_path: String,
    pub version: String,
}

/// Copernicus 托管的命令行版安装目录（LOCALAPPDATA 下，不写注册表、不动系统目录）。
pub fn managed_ollama_dir() -> Option<std::path::PathBuf> {
    if cfg!(not(target_os = "windows")) {
        return None;
    }
    std::env::var_os("LOCALAPPDATA").map(|local| {
        std::path::PathBuf::from(local)
            .join("Copernicus")
            .join("ollama")
            .join("bin")
    })
}

/// 托管安装的 ollama 可执行文件；存在且是文件才返回（wake 自动拉起会用到）。
pub fn managed_ollama_exe() -> Option<std::path::PathBuf> {
    let dir = managed_ollama_dir()?;
    let exe = dir.join(if cfg!(windows) {
        "ollama.exe"
    } else {
        "ollama"
    });
    if exe.is_file() {
        Some(exe)
    } else {
        None
    }
}

fn emit_progress(app: &AppHandle, stage: &str, downloaded: u64, total: u64) {
    app.emit(
        "ollama-install-progress",
        serde_json::json!({"stage": stage, "downloaded": downloaded, "total": total}),
    )
    .ok();
}

#[tauri::command]
pub async fn cmd_install_ollama_cli(
    app: AppHandle,
    url_override: Option<String>,
) -> Result<OllamaCliInstallResult, String> {
    #[cfg(target_os = "windows")]
    {
        install_windows(&app, url_override).await
    }
    #[cfg(target_os = "macos")]
    {
        let _ = &url_override;
        install_macos(&app).await
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (&app, &url_override);
        Err("当前系统暂不支持命令行自动安装，请使用官方下载页安装 Ollama".to_string())
    }
}

/// macOS：有 Homebrew 就 `brew install ollama`（命令行版，免 GUI 客户端）；
/// 没有 Homebrew 时如实告知两条真实路径，不假成功。
#[cfg(target_os = "macos")]
async fn install_macos(app: &AppHandle) -> Result<OllamaCliInstallResult, String> {
    use tokio::process::Command;

    let brew_check = Command::new("/bin/sh")
        .args(["-lc", "command -v brew"])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let brew_path = String::from_utf8_lossy(&brew_check.stdout)
        .trim()
        .to_string();
    if brew_check.status.success() && !brew_path.is_empty() {
        emit_progress(app, "brew", 0, 0);
        let install = Command::new(&brew_path)
            .args(["install", "ollama"])
            .stdin(std::process::Stdio::null())
            .output()
            .await
            .map_err(|e| format!("Homebrew 安装中断：{e}"))?;
        if !install.status.success() {
            let stderr = String::from_utf8_lossy(&install.stderr);
            let tail: Vec<&str> = stderr.lines().rev().take(5).collect();
            let tail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
            return Err(format!("brew install ollama 失败：{tail}"));
        }
    } else if !crate::router::ollama_candidates_any() {
        return Err("本机未找到 Homebrew 也未安装 Ollama：请先安装 Homebrew（brew.sh），或从官方下载页安装 Ollama".to_string());
    } else {
        // 已有 Ollama（brew 之外的路径装过）就不重复安装，直接走校验拉起。
    }

    // 校验：任一候选路径可执行 --version。
    let exe_path = std::path::PathBuf::from(
        std::env::var_os("COPERNICUS_OLLAMA_PATH")
            .unwrap_or_else(|| "/opt/homebrew/bin/ollama".into()),
    );
    let exe_path = if exe_path.is_file() {
        exe_path
    } else {
        let usr_local = std::path::PathBuf::from("/usr/local/bin/ollama");
        if usr_local.is_file() {
            usr_local
        } else {
            exe_path
        }
    };
    let version_output = Command::new(&exe_path)
        .arg("--version")
        .output()
        .await
        .map_err(|e| format!("ollama 无法运行：{e}"))?;
    if !version_output.status.success() {
        return Err("ollama --version 执行失败".to_string());
    }
    let version = String::from_utf8_lossy(&version_output.stdout)
        .trim()
        .to_string();

    emit_progress(app, "starting", 0, 0);
    crate::router::start_installed_ollama()?;
    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| e.to_string())?;
    let mut reachable = false;
    for _ in 0..20 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if client
            .get("http://127.0.0.1:11434/api/tags")
            .timeout(std::time::Duration::from_secs(2))
            .send()
            .await
            .is_ok()
        {
            reachable = true;
            break;
        }
    }
    emit_progress(app, "done", 0, 0);
    Ok(OllamaCliInstallResult {
        status: if reachable {
            "installed".to_string()
        } else {
            "installed_not_running".to_string()
        },
        exe_path: exe_path.to_string_lossy().to_string(),
        version,
    })
}

#[cfg(target_os = "windows")]
async fn install_windows(
    app: &AppHandle,
    url_override: Option<String>,
) -> Result<OllamaCliInstallResult, String> {
    use std::io::Write;
    #[cfg(target_os = "windows")]
    use std::os::windows::process::CommandExt;
    use std::time::Instant;

    let url = url_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| OLLAMA_CLI_DEFAULT_URL.to_string());
    if !url.starts_with("https://") {
        return Err("下载地址必须是 https 链接".to_string());
    }
    let dir = managed_ollama_dir().ok_or("无法确定安装目录：LOCALAPPDATA 缺失")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let zip_path = dir.join("ollama-download.zip");
    let exe_path = dir.join("ollama.exe");

    // 1. 流式下载（reqwest），每秒发一次进度事件，不打断用户其他操作。
    emit_progress(app, "download", 0, 0);
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(3600))
        .send()
        .await
        .map_err(|e| format!("下载失败：{e}（可使用中转/镜像地址重试）"))?;
    if !response.status().is_success() {
        return Err(format!("下载失败：HTTP {}", response.status()));
    }
    let total = response.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(&zip_path).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut stream = response;
    while let Some(chunk) = stream.chunk().await.map_err(|e| format!("下载中断：{e}"))? {
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed().as_millis() >= 1000 {
            last_emit = Instant::now();
            emit_progress(app, "download", downloaded, total);
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if downloaded == 0 {
        return Err("下载失败：未收到任何数据".to_string());
    }

    // 2. 解压（zip crate），zip-slip 防护：拒绝路径逃逸的条目。
    emit_progress(app, "extract", 0, 0);
    let archive_file = std::fs::File::open(&zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(archive_file).map_err(|e| e.to_string())?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        let entry_path = std::path::Path::new(&name).to_path_buf();
        if entry_path.is_absolute() || name.contains("..") {
            continue; // 可疑路径条目直接跳过，不写盘
        }
        let out_path = dir.join(&entry_path);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out_file = std::fs::File::create(&out_path).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
    }
    if !exe_path.is_file() {
        return Err("解压后未找到 ollama.exe，下载包可能不完整，请重试或换镜像地址".to_string());
    }
    let _ = std::fs::remove_file(&zip_path);

    // 3. 校验可执行（如实拿到版本号，失败即报错不留假状态）。
    let version_output = std::process::Command::new(&exe_path)
        .arg("--version")
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| format!("ollama.exe 无法运行：{e}"))?;
    if !version_output.status.success() {
        return Err("ollama.exe --version 执行失败，安装包可能损坏".to_string());
    }
    let version = String::from_utf8_lossy(&version_output.stdout)
        .trim()
        .to_string();

    // 4. 自动拉起服务并等待就绪（走统一候选路径逻辑，重启后也能自动唤醒）。
    emit_progress(app, "starting", 0, 0);
    crate::router::start_installed_ollama()?;
    let ready = reqwest::Client::builder()
        .build()
        .map_err(|e| e.to_string())?;
    let mut reachable = false;
    for _ in 0..20 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if ready
            .get("http://127.0.0.1:11434/api/tags")
            .timeout(std::time::Duration::from_secs(2))
            .send()
            .await
            .is_ok()
        {
            reachable = true;
            break;
        }
    }
    emit_progress(app, "done", 0, 0);
    Ok(OllamaCliInstallResult {
        status: if reachable {
            "installed".to_string()
        } else {
            "installed_not_running".to_string()
        },
        exe_path: exe_path.to_string_lossy().to_string(),
        version,
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn managed_dir_is_under_localappdata() {
        let dir = managed_ollama_dir().expect("LOCALAPPDATA 应存在");
        assert!(dir.starts_with(std::env::var_os("LOCALAPPDATA").unwrap()));
        assert!(dir.ends_with(
            std::path::Path::new("Copernicus")
                .join("ollama")
                .join("bin")
        ));
    }

    #[test]
    fn default_url_is_official_https_zip() {
        assert!(OLLAMA_CLI_DEFAULT_URL.starts_with("https://github.com/ollama/ollama/releases/"));
        assert!(OLLAMA_CLI_DEFAULT_URL.ends_with(".zip"));
    }

    #[test]
    fn size_note_is_honest_approximation() {
        assert!(OLLAMA_CLI_SIZE_NOTE.contains("约"));
    }
}
