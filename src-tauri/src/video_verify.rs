//! 成片核对（产品定义第五章·视频制作：外部渲染器完成的成片必须核对
//! 时长、分辨率、音轨、字幕、首尾和输出路径）。
//! 哲学⑪：ffprobe/ffmpeg 未安装时如实报错并给出真实安装路径，不冒充已核对；
//! 哲学⑫：核对结果可进入任务验证记录，以证据建立信任。

use serde::Serialize;
use std::path::{Path, PathBuf};
use tokio::process::Command;

pub const VIDEO_EXTENSIONS: [&str; 8] = ["mp4", "mov", "mkv", "avi", "webm", "m4v", "wmv", "flv"];

#[derive(Serialize, Clone)]
pub struct VideoVerifyReport {
    pub path: String,
    pub file_exists: bool,
    pub file_size: u64,
    pub duration_seconds: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_present: bool,
    pub audio_codec: Option<String>,
    pub subtitle_present: bool,
    pub head_decodable: Option<bool>,
    pub tail_decodable: Option<bool>,
    pub issues: Vec<String>,
    pub checked_at: String,
}

/// 纯函数：路径是否为常见视频文件扩展名。
pub fn is_video_path(path: &str) -> bool {
    let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) else {
        return false;
    };
    VIDEO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

/// 纯函数："30/1"、"2997/100"、"0/0" 之类帧率字符串转 f64；解析失败如实返回 None。
pub fn parse_rate(raw: &str) -> Option<f64> {
    let mut parts = raw.splitn(2, '/');
    let num: f64 = parts.next()?.trim().parse().ok()?;
    let den = match parts.next() {
        Some(d) => d.trim().parse::<f64>().ok()?,
        None => 1.0,
    };
    if den <= 0.0 || num <= 0.0 {
        return None;
    }
    Some(num / den)
}

/// 纯函数：核对结论摘要（进任务验证记录的一行证据）。
pub fn summarize(report: &VideoVerifyReport) -> String {
    if !report.file_exists {
        return "文件不存在".to_string();
    }
    if report.issues.is_empty() {
        let mut parts = vec!["通过".to_string()];
        if let Some(d) = report.duration_seconds {
            parts.push(format!("时长 {}s", round1(d)));
        }
        if let (Some(w), Some(h)) = (report.width, report.height) {
            parts.push(format!("{}×{}", w, h));
        }
        if let Some(f) = report.fps {
            parts.push(format!("{}fps", round1(f)));
        }
        if let Some(c) = &report.video_codec {
            parts.push(c.clone());
        }
        parts.push(if report.audio_present {
            "有音轨".to_string()
        } else {
            "无音轨".to_string()
        });
        return parts.join("，");
    }
    format!("未通过：{}", report.issues.join("；"))
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(custom) = std::env::var("COPERNICUS_FFPROBE_PATH") {
        let p = PathBuf::from(custom);
        if let Some(parent) = p.parent() {
            dirs.push(parent.to_path_buf());
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        // winget Gyan.FFmpeg 布局：.../WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-*/bin
        let packages = PathBuf::from(&local).join("Microsoft/WinGet/Packages");
        if let Ok(entries) = std::fs::read_dir(&packages) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("Gyan.FFmpeg") {
                    if let Ok(roots) = std::fs::read_dir(entry.path()) {
                        for root in roots.flatten() {
                            dirs.push(root.path().join("bin"));
                        }
                    }
                }
            }
        }
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs
}

fn find_tool(name: &str) -> Option<PathBuf> {
    // PATH 直接可用
    let bare = if cfg!(target_os = "windows") {
        PathBuf::from(format!("{name}.exe"))
    } else {
        PathBuf::from(name)
    };
    let ok = |p: &Path| p.is_file();
    if ok(&bare) {
        return Some(bare);
    }
    for dir in candidate_dirs() {
        let p = dir.join(&bare);
        if ok(&p) {
            return Some(p);
        }
    }
    None
}

async fn run_tool(tool: &Path, args: &[&str]) -> Result<(bool, String), String> {
    let out = Command::new(tool)
        .args(args)
        .creation_flags_suppress()
        .output()
        .await
        .map_err(|e| format!("无法启动 {}：{e}", tool.display()))?;
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    Ok((out.status.success(), stderr))
}

trait SuppressWindow {
    fn creation_flags_suppress(&mut self) -> &mut Self;
}

#[cfg(target_os = "windows")]
impl SuppressWindow for Command {
    fn creation_flags_suppress(&mut self) -> &mut Self {
        // CREATE_NO_WINDOW：后台工具调用不闪黑框
        self.creation_flags(0x0800_0000)
    }
}

#[cfg(not(target_os = "windows"))]
impl SuppressWindow for Command {
    fn creation_flags_suppress(&mut self) -> &mut Self {
        self
    }
}

pub async fn verify_video(path: &str) -> Result<VideoVerifyReport, String> {
    if path.trim().is_empty() {
        return Err("路径为空".to_string());
    }
    let Some(ffprobe) = find_tool("ffprobe") else {
        return Err("本机未找到 ffprobe（用于读取视频元数据）。可安装 FFmpeg（Windows 可用 winget install Gyan.FFmpeg，macOS 可用 brew install ffmpeg）后重试，或设置环境变量 COPERNICUS_FFPROBE_PATH 指向 ffprobe 可执行文件。".to_string());
    };
    let ffmpeg = find_tool("ffmpeg");

    let mut report = VideoVerifyReport {
        path: path.to_string(),
        file_exists: false,
        file_size: 0,
        duration_seconds: None,
        width: None,
        height: None,
        fps: None,
        video_codec: None,
        audio_present: false,
        audio_codec: None,
        subtitle_present: false,
        head_decodable: None,
        tail_decodable: None,
        issues: Vec::new(),
        checked_at: chrono::Utc::now().to_rfc3339(),
    };

    let p = Path::new(path);
    if !p.is_file() {
        report.issues.push("文件不存在".to_string());
        return Ok(report);
    }
    report.file_exists = true;
    let meta = std::fs::metadata(p).map_err(|e| format!("无法读取文件信息：{e}"))?;
    report.file_size = meta.len();
    if report.file_size == 0 {
        report.issues.push("文件为空".to_string());
    }

    let probe = Command::new(&ffprobe)
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path,
        ])
        .creation_flags_suppress()
        .output()
        .await
        .map_err(|e| format!("无法启动 ffprobe：{e}"))?;
    if !probe.status.success() {
        return Err(format!(
            "ffprobe 读取失败：{}",
            first_line(&String::from_utf8_lossy(&probe.stderr))
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(&String::from_utf8_lossy(&probe.stdout))
        .map_err(|e| format!("ffprobe 输出解析失败：{e}"))?;

    if let Some(duration) = parsed
        .pointer("/format/duration")
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
    {
        report.duration_seconds = Some(duration);
    } else {
        report.issues.push("无法读取时长".to_string());
    }

    for stream in parsed
        .pointer("/streams")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
    {
        let codec_type = stream
            .pointer("/codec_type")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        match codec_type {
            "video" if report.width.is_none() => {
                report.width = stream
                    .pointer("/width")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as u32);
                report.height = stream
                    .pointer("/height")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as u32);
                report.video_codec = stream
                    .pointer("/codec_name")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                report.fps = stream
                    .pointer("/avg_frame_rate")
                    .and_then(|v| v.as_str())
                    .and_then(parse_rate)
                    .or_else(|| {
                        stream
                            .pointer("/r_frame_rate")
                            .and_then(|v| v.as_str())
                            .and_then(parse_rate)
                    });
            }
            "audio" if !report.audio_present => {
                report.audio_present = true;
                report.audio_codec = stream
                    .pointer("/codec_name")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
            }
            "subtitle" => report.subtitle_present = true,
            _ => {}
        }
    }
    if report.width.is_none() {
        report.issues.push("视频流缺失（无画面）".to_string());
    }
    if !report.audio_present {
        report.issues.push("无音轨".to_string());
    }

    if let Some(ffmpeg) = ffmpeg {
        let (head_ok, _) = run_tool(
            &ffmpeg,
            &[
                "-v", "error", "-ss", "0", "-t", "1", "-i", path, "-f", "null", "-",
            ],
        )
        .await?;
        report.head_decodable = Some(head_ok);
        if !head_ok {
            report.issues.push("首帧解码失败".to_string());
        }
        let (tail_ok, _) = run_tool(
            &ffmpeg,
            &["-v", "error", "-sseof", "-1", "-i", path, "-f", "null", "-"],
        )
        .await?;
        report.tail_decodable = Some(tail_ok);
        if !tail_ok {
            report.issues.push("尾帧解码失败".to_string());
        }
    } else {
        report.head_decodable = None;
        report.tail_decodable = None;
    }

    Ok(report)
}

fn first_line(s: &str) -> String {
    s.lines().next().unwrap_or("").to_string()
}

#[tauri::command]
pub async fn cmd_verify_video(path: String) -> Result<VideoVerifyReport, String> {
    verify_video(&path).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_path_by_extension() {
        assert!(is_video_path("D:/out/成片.mp4"));
        assert!(is_video_path("D:/out/成片.MOV"));
        assert!(!is_video_path("D:/out/成片.md"));
        assert!(!is_video_path("D:/out/成片"));
    }

    #[test]
    fn rate_parsing() {
        assert_eq!(parse_rate("30/1"), Some(30.0));
        assert!((parse_rate("2997/100").unwrap() - 29.97).abs() < 0.01);
        assert_eq!(parse_rate("0/0"), None);
        assert_eq!(parse_rate("abc"), None);
        assert_eq!(parse_rate("24"), Some(24.0));
    }

    #[test]
    fn summarize_pass_and_fail() {
        let mut r = VideoVerifyReport {
            path: "a.mp4".into(),
            file_exists: true,
            file_size: 1,
            duration_seconds: Some(83.45),
            width: Some(1920),
            height: Some(1080),
            fps: Some(29.97),
            video_codec: Some("h264".into()),
            audio_present: true,
            audio_codec: Some("aac".into()),
            subtitle_present: false,
            head_decodable: Some(true),
            tail_decodable: Some(true),
            issues: vec![],
            checked_at: String::new(),
        };
        let ok = summarize(&r);
        assert!(ok.starts_with("通过") && ok.contains("1920×1080") && ok.contains("有音轨"));
        r.issues = vec!["无音轨".into(), "尾帧解码失败".into()];
        let bad = summarize(&r);
        assert!(bad.starts_with("未通过") && bad.contains("尾帧解码失败"));
        r.file_exists = false;
        assert_eq!(summarize(&r), "文件不存在");
    }

    /// 真实数据端到端（哲学⑫：以证据建立信任）：ffmpeg 生成真实样片与
    /// 损坏样本，走完整 ffprobe/ffmpeg 核对链路。无 ffmpeg 的机器自动跳过
    /// （CI 构建环境无 ffmpeg，本地实机验证）。
    #[tokio::test]
    async fn real_sample_pass_and_corrupt_detected() {
        use std::process::Command as StdCommand;
        let Some(ffmpeg) = find_tool("ffmpeg") else {
            eprintln!("skip: 本机无 ffmpeg，跳过真实样片验证");
            return;
        };
        if find_tool("ffprobe").is_none() {
            eprintln!("skip: 本机无 ffprobe，跳过真实样片验证");
            return;
        }
        let dir = std::env::temp_dir().join(format!("cop-video-e2e-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);

        // ① 真实样片：2 秒 testsrc 画面 + 440Hz 正弦音轨，全项应通过
        let good = dir.join("good.mp4");
        let gen = StdCommand::new(&ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc=duration=2:size=320x240:rate=15",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
                "-shortest",
                good.to_str().unwrap(),
            ])
            .output()
            .expect("无法启动 ffmpeg 生成样片");
        assert!(
            gen.status.success(),
            "ffmpeg 生成样片失败：{}",
            String::from_utf8_lossy(&gen.stderr)
        );

        let report = verify_video(good.to_str().unwrap())
            .await
            .expect("核对真实样片不应报错");
        assert!(report.file_exists && report.file_size > 0);
        let dur = report.duration_seconds.expect("真实样片应能读到时长");
        assert!(dur > 1.0 && dur < 3.0, "时长应在 2 秒附近，实际 {dur}");
        assert_eq!(report.width, Some(320));
        assert_eq!(report.height, Some(240));
        assert_eq!(report.fps, Some(15.0));
        assert!(report.audio_present, "样片含音轨");
        assert!(report.head_decodable == Some(true), "首帧应可解码");
        assert!(report.tail_decodable == Some(true), "尾帧应可解码");
        assert!(
            report.issues.is_empty(),
            "真实样片不应有任何问题项：{:?}",
            report.issues
        );

        // ② 无声样片：无音轨应如实进 issues（不冒充通过）
        let silent = dir.join("silent.mp4");
        let gen = StdCommand::new(&ffmpeg)
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc=duration=1:size=160x120:rate=10",
                silent.to_str().unwrap(),
            ])
            .output()
            .expect("无法启动 ffmpeg 生成无声样片");
        assert!(gen.status.success());
        let report = verify_video(silent.to_str().unwrap())
            .await
            .expect("核对无声样片不应报错");
        assert!(!report.audio_present);
        assert!(
            report.issues.iter().any(|i| i.contains("无音轨")),
            "无音轨必须列入问题：{:?}",
            report.issues
        );

        // ③ 损坏样本：垃圾字节伪装 .mp4，核对必须不通过（Err 或如实列问题）
        let corrupt = dir.join("corrupt.mp4");
        std::fs::write(&corrupt, vec![b'C'; 2048]).expect("写损坏样本失败");
        match verify_video(corrupt.to_str().unwrap()).await {
            Err(_) => {} // ffprobe 直接失败 → 如实报错
            Ok(report) => assert!(
                !report.issues.is_empty() || report.duration_seconds.is_none(),
                "损坏样本不得冒充通过：{:?}",
                report.issues
            ),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
