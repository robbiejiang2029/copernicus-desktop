use crate::privacy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const KEYCHAIN_SERVICE: &str = "ai.copernicus.app";

pub fn load_provider_key(name: &str) -> Option<String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, &format!("provider:{name}"))
        .ok()?
        .get_password()
        .ok()
        .filter(|key| !key.is_empty())
}

pub fn store_provider_key(name: &str, api_key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &format!("provider:{name}"))
        .map_err(|e| format!("无法访问系统凭证库: {e}"))?;
    if api_key.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("无法从系统凭证库删除密钥: {e}")),
        };
    }
    entry
        .set_password(api_key)
        .map_err(|e| format!("无法保存到系统凭证库: {e}"))
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ProviderConfig {
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub anthropic: bool,
    #[serde(default)]
    pub credential: String,
    #[serde(skip)]
    pub api_key: String,
    pub model: String,
    #[serde(skip)]
    pub enabled: bool,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        ProviderConfig {
            name: "deepseek".into(),
            anthropic: false,
            credential: String::new(),
            base_url: "https://api.deepseek.com/v1".into(),
            api_key: String::new(),
            model: "deepseek-chat".into(),
            enabled: false,
        }
    }
}

pub struct Router {
    pub local_url: String,
    pub local_model: String,
    pub providers: Vec<ProviderConfig>,
    pub active: String, // "local" | provider name
}

impl Default for Router {
    fn default() -> Self {
        Router {
            local_url: "http://127.0.0.1:11434".into(),
            local_model: "qwen2.5:3b".into(),
            providers: vec![
                ProviderConfig {
                    name: "deepseek".into(),
                    anthropic: false,
                    credential: String::new(),
                    base_url: "https://api.deepseek.com/v1".into(),
                    api_key: String::new(),
                    model: "deepseek-chat".into(),
                    enabled: false,
                },
                ProviderConfig {
                    name: "claude".into(),
                    anthropic: true,
                    credential: String::new(),
                    base_url: "https://api.anthropic.com/v1".into(),
                    api_key: String::new(),
                    model: "claude-sonnet-4-6".into(),
                    enabled: false,
                },
            ],
            active: "deepseek".into(),
        }
    }
}

fn resolve_ollama_candidate(
    candidates: impl IntoIterator<Item = std::path::PathBuf>,
) -> Option<std::path::PathBuf> {
    candidates.into_iter().find(|candidate| candidate.is_file())
}

fn ollama_candidates() -> Vec<std::path::PathBuf> {
    use std::path::PathBuf;
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("COPERNICUS_OLLAMA_PATH") {
        candidates.push(PathBuf::from(path));
    }
    // Copernicus 托管的命令行版安装（一键安装产物）优先于系统安装位置。
    if let Some(exe) = crate::ollama_install::managed_ollama_exe() {
        candidates.push(exe);
    }
    let executable_name = if cfg!(windows) {
        "ollama.exe"
    } else {
        "ollama"
    };
    if let Some(path) = std::env::var_os("PATH") {
        candidates
            .extend(std::env::split_paths(&path).map(|directory| directory.join(executable_name)));
    }
    #[cfg(target_os = "macos")]
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/ollama"),
        PathBuf::from("/usr/local/bin/ollama"),
        PathBuf::from("/usr/bin/ollama"),
        PathBuf::from("/Applications/Ollama.app/Contents/Resources/ollama"),
        PathBuf::from("/Volumes/CZONE/.copernicus-build/ollama-runtime/ollama"),
    ]);
    #[cfg(target_os = "linux")]
    candidates.extend([
        PathBuf::from("/usr/bin/ollama"),
        PathBuf::from("/usr/local/bin/ollama"),
    ]);
    #[cfg(target_os = "windows")]
    {
        candidates.push(PathBuf::from(r"C:\Program Files\Ollama\ollama.exe"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs/Ollama/ollama.exe"));
        }
    }
    candidates
}

/// 本机是否已有任一可用的 Ollama 可执行（macOS 安装路径判断用）。
pub(crate) fn ollama_candidates_any() -> bool {
    resolve_ollama_candidate(ollama_candidates()).is_some()
}

pub(crate) fn start_installed_ollama() -> Result<(), String> {
    let executable = resolve_ollama_candidate(ollama_candidates()).ok_or_else(|| {
        "本机未找到 Ollama，请安装、启动 Ollama，或设置 COPERNICUS_OLLAMA_PATH".to_string()
    })?;
    let mut command = std::process::Command::new(&executable);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
        .arg("serve")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let models = std::path::Path::new("/Volumes/CZONE/.copernicus-build/ollama-models");
    let bundled = std::path::Path::new("/Volumes/CZONE/.copernicus-build/ollama-runtime/ollama");
    if executable == bundled && models.is_dir() && std::env::var_os("OLLAMA_MODELS").is_none() {
        command.env("OLLAMA_MODELS", models);
    }
    command
        .spawn()
        .map_err(|e| format!("无法启动 Ollama: {e}"))?;
    Ok(())
}

#[derive(Serialize)]
struct OllamaChatRequest<'a> {
    model: &'a str,
    messages: Vec<OpenAIMessage>,
    stream: bool,
}
#[derive(Deserialize)]
struct OllamaChatResponse {
    message: OpenAIMessage,
    // Ollama 真实计数；旧版本/异常响应可能缺失，缺失记未采集不估算。
    prompt_eval_count: Option<i64>,
    eval_count: Option<i64>,
}

/// 一次模型调用的真实 token 用量（服务商/Ollama 响应里返回的 usage）。
/// 任一字段缺失保持 None；整体拿不到时上层记未采集，绝不按字数估算。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TokenUsage {
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
}

impl TokenUsage {
    fn from_parts(input: Option<i64>, output: Option<i64>) -> Option<Self> {
        let clean = |v: Option<i64>| v.filter(|n| *n >= 0);
        let (input_tokens, output_tokens) = (clean(input), clean(output));
        if input_tokens.is_none() && output_tokens.is_none() {
            None
        } else {
            Some(TokenUsage {
                input_tokens,
                output_tokens,
            })
        }
    }
}

/// 解析云端响应 usage：OpenAI 兼容走 prompt/completion_tokens，
/// Anthropic 走 input/output_tokens。没有 usage 返回 None。
pub fn parse_cloud_usage(reply: &serde_json::Value, anthropic: bool) -> Option<TokenUsage> {
    let usage = reply.get("usage")?;
    let get = |key: &str| usage.get(key).and_then(|v| v.as_i64());
    if anthropic {
        TokenUsage::from_parts(get("input_tokens"), get("output_tokens"))
    } else {
        TokenUsage::from_parts(get("prompt_tokens"), get("completion_tokens"))
    }
}

#[derive(Serialize, Deserialize)]
struct OpenAIMessage {
    role: String,
    content: String,
}

/// 已安装模型清单是否含目标模型：精确匹配，或目标未带标签时同名任意标签
/// （Ollama 清单里是 qwen2.5:latest 这类带标签名，配置可能只写 qwen2.5）。
fn local_model_installed(installed: &[String], wanted: &str) -> bool {
    let wanted = wanted.trim();
    if wanted.is_empty() {
        return false;
    }
    installed.iter().any(|name| {
        name == wanted || (!wanted.contains(':') && name.split(':').next() == Some(wanted))
    })
}

impl Router {
    pub fn route_for(&self, history: &[(String, String)], risk: &str) -> &'static str {
        if matches!(risk.to_uppercase().as_str(), "L2" | "L3")
            || privacy::requires_local(history)
            || self.active == "local"
        {
            "local"
        } else {
            "cloud"
        }
    }
    pub fn active_provider(&self) -> String {
        self.active.clone()
    }

    /// 派活/对话前置检查（PR #22 P1）：无可用模型时立即诚实报错落终态，
    /// 不进 running 无限转圈。本机路由查 /api/tags 真实模型清单（默认地址
    /// 未启动时先代为拉起，与 call_ollama 同口径）；云路由查配置与密钥。
    /// 只做可用性判定，不发推理请求、不计费。
    pub async fn ensure_model_available(
        &self,
        history: &[(String, String)],
        risk: &str,
    ) -> Result<(), String> {
        if self.route_for(history, risk) == "cloud" {
            let provider = self
                .providers
                .iter()
                .find(|p| p.name == self.active)
                .ok_or_else(|| {
                    "还没连接 AI 模型：当前云模型配置不存在。先在设置里连接一个模型，再派活。"
                        .to_string()
                })?;
            if provider.api_key.trim().is_empty() || provider.model.trim().is_empty() {
                return Err(
                    "还没连接 AI 模型：云模型还没填好。先在设置里连接一个模型，再派活。"
                        .to_string(),
                );
            }
            return Ok(());
        }
        let base = self.local_url.trim_end_matches('/');
        let models = match self.fetch_local_model_names(base).await {
            Some(models) => models,
            None => {
                // 默认本机地址且端口未监听：代为拉起已安装的 Ollama 再查一次；
                // 未安装/拉不起/自定义地址不可达，一律诚实报未连接，不假装在生成。
                let started = base == "http://127.0.0.1:11434"
                    && std::net::TcpStream::connect_timeout(
                        &"127.0.0.1:11434".parse().unwrap(),
                        std::time::Duration::from_millis(300),
                    )
                    .is_err()
                    && start_installed_ollama().is_ok();
                let mut found = None;
                if started {
                    for _ in 0..12 {
                        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                        if let Some(models) = self.fetch_local_model_names(base).await {
                            found = Some(models);
                            break;
                        }
                    }
                }
                found.ok_or_else(|| {
                    "还没连接 AI 模型：本机 AI 没有在运行。先在设置里连接云模型，或安装并打开本机 AI，再派活。"
                        .to_string()
                })?
            }
        };
        if local_model_installed(&models, &self.local_model) {
            Ok(())
        } else {
            Err(format!(
                "还没连接 AI 模型：本机 AI 里没有模型 {}（已安装：{}）。先在设置里连接云模型，或给本机 AI 装上这个模型，再派活。",
                self.local_model,
                if models.is_empty() {
                    "无".to_string()
                } else {
                    models.join("、")
                }
            ))
        }
    }

    async fn fetch_local_model_names(&self, base: &str) -> Option<Vec<String>> {
        let client = ollama_client(base)
            .timeout(std::time::Duration::from_secs(3))
            .build()
            .ok()?;
        let tags = client
            .get(format!("{base}/api/tags"))
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?
            .json::<serde_json::Value>()
            .await
            .ok()?;
        Some(
            tags["models"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|entry| entry["name"].as_str().map(str::to_string))
                .collect(),
        )
    }

    pub async fn chat(&self, prompt: &str) -> Result<String, String> {
        self.chat_with_history(&[("user".into(), prompt.to_string())])
            .await
    }

    /// Route by risk level: L2/L3 → local Ollama only; L0/L1 → configured provider.
    /// If local is unavailable and risk < L2, fall back to cloud.
    pub async fn chat_with_risk(
        &self,
        history: &[(String, String)],
        risk: &str,
    ) -> Result<String, String> {
        Ok(self.chat_with_risk_with_usage(history, risk).await?.0)
    }

    /// 同 chat_with_risk，另带本次真实 token 用量（拿不到为 None）。
    pub async fn chat_with_risk_with_usage(
        &self,
        history: &[(String, String)],
        risk: &str,
    ) -> Result<(String, Option<TokenUsage>), String> {
        let force_local = self.route_for(history, risk) == "local";
        if force_local {
            return self
                .call_ollama_with_usage(history)
                .await
                .map_err(|e| format!("本地模型不可用，敏感内容未发送到云端: {e}"));
        }
        self.chat_with_history_with_usage(history).await
    }

    /// 按画像名调用指定云端模型（多智能体群聊按智能体各自的模型路由用）。
    /// None/"local" 走本地 Ollama；隐私脱敏与普通对话同一通道。
    pub async fn chat_with_named_provider(
        &self,
        name: Option<&str>,
        history: &[(String, String)],
    ) -> Result<String, String> {
        Ok(self
            .chat_with_named_provider_with_usage(name, history)
            .await?
            .0)
    }

    /// 同 chat_with_named_provider，另带本次真实 token 用量（拿不到为 None）。
    pub async fn chat_with_named_provider_with_usage(
        &self,
        name: Option<&str>,
        history: &[(String, String)],
    ) -> Result<(String, Option<TokenUsage>), String> {
        if history.is_empty() {
            return Err("No messages provided".into());
        }
        let cloud = name.filter(|n| !n.is_empty() && *n != "local");
        match cloud {
            None => self.call_ollama_with_usage(history).await,
            Some(name) => {
                let p = self
                    .providers
                    .iter()
                    .find(|p| p.name == name)
                    .ok_or_else(|| format!("未找到模型配置：{name}"))?;
                if p.api_key.is_empty() {
                    return Err(format!("模型配置 {name} 缺少密钥，请先在设置里填写"));
                }
                let protected = privacy::redact(history);
                let (reply, usage) = Self::call_cloud_with_usage(p, &protected.messages).await?;
                Ok((protected.restore(reply), usage))
            }
        }
    }

    pub async fn chat_with_history(&self, history: &[(String, String)]) -> Result<String, String> {
        Ok(self.chat_with_history_with_usage(history).await?.0)
    }

    /// 同 chat_with_history，另带本次真实 token 用量（拿不到为 None）。
    pub async fn chat_with_history_with_usage(
        &self,
        history: &[(String, String)],
    ) -> Result<(String, Option<TokenUsage>), String> {
        if history.is_empty() {
            return Err("No messages provided".into());
        }
        if self.active == "local" || privacy::requires_local(history) {
            self.call_ollama_with_usage(history).await
        } else {
            let p = self.providers.iter().find(|p| p.name == self.active);
            match p {
                Some(p) => {
                    let protected = privacy::redact(history);
                    let (reply, usage) =
                        Self::call_cloud_with_usage(p, &protected.messages).await?;
                    Ok((protected.restore(reply), usage))
                }
                None => Err(format!("Unknown provider: {}", self.active)),
            }
        }
    }

    async fn call_ollama(&self, history: &[(String, String)]) -> Result<String, String> {
        Ok(self.call_ollama_with_usage(history).await?.0)
    }

    async fn call_ollama_with_usage(
        &self,
        history: &[(String, String)],
    ) -> Result<(String, Option<TokenUsage>), String> {
        if history.is_empty() {
            return Err("No messages provided".into());
        }
        let client = ollama_client(&self.local_url)
            .timeout(std::time::Duration::from_secs(180))
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!("{}/api/chat", self.local_url);
        let body = OllamaChatRequest {
            model: &self.local_model,
            messages: history
                .iter()
                .map(|(role, content)| OpenAIMessage {
                    role: role.clone(),
                    content: content.clone(),
                })
                .collect(),
            stream: false,
        };
        let res = match client.post(&url).json(&body).send().await {
            Ok(res) => res,
            Err(first_error) => {
                if self.local_url.trim_end_matches('/') != "http://127.0.0.1:11434" {
                    return Err(format!("Ollama unavailable: {first_error}"));
                }
                // A slow inference can time out while the server is healthy.
                // Only start another server when the local port is actually closed.
                if std::net::TcpStream::connect_timeout(
                    &"127.0.0.1:11434".parse().unwrap(),
                    std::time::Duration::from_millis(300),
                )
                .is_ok()
                {
                    return Err(format!("Ollama 请求超时或中断，请稍后重试: {first_error}"));
                }
                start_installed_ollama()?;
                let mut last_error = first_error.to_string();
                let mut response = None;
                for _ in 0..12 {
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                    match client.post(&url).json(&body).send().await {
                        Ok(res) => {
                            response = Some(res);
                            break;
                        }
                        Err(error) => last_error = error.to_string(),
                    }
                }
                response.ok_or_else(|| format!("本地 Ollama 启动后仍不可用: {last_error}"))?
            }
        };
        let res = res
            .error_for_status()
            .map_err(|e| format!("Ollama HTTP error: {e}"))?;
        let parsed: OllamaChatResponse = res.json().await.map_err(|e| e.to_string())?;
        let usage = TokenUsage::from_parts(parsed.prompt_eval_count, parsed.eval_count);
        Ok((parsed.message.content, usage))
    }

    async fn call_cloud(
        provider: &ProviderConfig,
        history: &[(String, String)],
    ) -> Result<String, String> {
        Ok(Self::call_cloud_with_usage(provider, history).await?.0)
    }

    async fn call_cloud_with_usage(
        provider: &ProviderConfig,
        history: &[(String, String)],
    ) -> Result<(String, Option<TokenUsage>), String> {
        if provider.api_key.is_empty() {
            return Err("API key required".into());
        }
        let url = endpoint(&provider.base_url, provider.anthropic)?;
        let client = ollama_client(&url)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(90))
            .build()
            .map_err(|e| e.to_string())?;
        let messages: Vec<_> = history
            .iter()
            .filter(|(role, _)| !provider.anthropic || role != "system")
            .map(|(role, content)| serde_json::json!({"role":role,"content":content}))
            .collect();
        let mut body = serde_json::json!({"model":provider.model,"messages":messages});
        let request = if provider.anthropic {
            let system = history
                .iter()
                .filter(|(role, _)| role == "system")
                .map(|(_, text)| text.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            if !system.is_empty() {
                body["system"] = system.into();
            }
            body["max_tokens"] = 4096.into();
            client
                .post(url)
                .header("x-api-key", &provider.api_key)
                .header("anthropic-version", "2023-06-01")
        } else {
            client.post(url).bearer_auth(&provider.api_key)
        };
        let res = request
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("{} · HTTP {}", provider.name, res.status()));
        }
        let reply: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
        let text = if provider.anthropic {
            reply["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            reply["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or_default()
                .into()
        };
        if text.trim().is_empty() {
            return Err("Empty response".into());
        }
        let usage = parse_cloud_usage(&reply, provider.anthropic);
        Ok((text, usage))
    }
}

#[cfg(test)]
mod local_chat_tests {
    use super::{local_model_installed, resolve_ollama_candidate, Router};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn ollama_resolver_skips_missing_paths_and_uses_first_installed_candidate() {
        let root = std::env::temp_dir().join(format!("copernicus-ollama-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let first = root.join("preferred-ollama");
        let second = root.join("fallback-ollama");
        std::fs::write(&first, "test binary").unwrap();
        std::fs::write(&second, "test binary").unwrap();
        let missing = root.join("missing");
        assert_eq!(
            resolve_ollama_candidate([missing, first.clone(), second]),
            Some(first)
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn parse_cloud_usage_reads_real_reported_tokens_only() {
        let openai = serde_json::json!({
            "usage": {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18}
        });
        assert_eq!(
            super::parse_cloud_usage(&openai, false),
            Some(super::TokenUsage {
                input_tokens: Some(11),
                output_tokens: Some(7)
            })
        );
        let anthropic = serde_json::json!({"usage": {"input_tokens": 3, "output_tokens": 5}});
        assert_eq!(
            super::parse_cloud_usage(&anthropic, true),
            Some(super::TokenUsage {
                input_tokens: Some(3),
                output_tokens: Some(5)
            })
        );
        // 没返回 usage / 负数脏数据：一律未采集，不估算。
        assert_eq!(
            super::parse_cloud_usage(&serde_json::json!({}), false),
            None
        );
        let dirty = serde_json::json!({"usage": {"prompt_tokens": -1}});
        assert_eq!(super::parse_cloud_usage(&dirty, false), None);
    }

    #[test]
    fn local_model_installed_matches_exact_and_untagged_names() {
        let installed = vec!["qwen2.5:3b".to_string(), "llama3:latest".to_string()];
        assert!(local_model_installed(&installed, "qwen2.5:3b"));
        assert!(local_model_installed(&installed, "llama3"));
        assert!(!local_model_installed(&installed, "qwen2.5:7b"));
        assert!(!local_model_installed(&installed, "mistral"));
        assert!(!local_model_installed(&[], "qwen2.5:3b"));
        assert!(!local_model_installed(&installed, ""));
    }

    #[tokio::test]
    async fn ensure_model_available_rejects_cloud_without_key() {
        // 默认 active=deepseek 且无密钥：前置检查应立即诚实报错，不发请求。
        let router = Router::default();
        let history = vec![("user".into(), "整理下载文件夹".into())];
        let error = router
            .ensure_model_available(&history, "L0")
            .await
            .unwrap_err();
        assert!(error.contains("还没连接 AI 模型"), "{error}");
    }

    #[tokio::test]
    async fn local_route_preserves_system_and_history_without_cloud_fallback() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let mut buf = [0u8; 4096];
            let header_end = loop {
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
                if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    break i + 4;
                }
            };
            let headers = String::from_utf8_lossy(&bytes[..header_end]);
            assert!(headers.starts_with("POST /api/chat HTTP/1.1"));
            let size: usize = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length: ")
                        .and_then(|n| n.trim().parse().ok())
                })
                .unwrap();
            while bytes.len() - header_end < size {
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
            }
            let body: serde_json::Value =
                serde_json::from_slice(&bytes[header_end..header_end + size]).unwrap();
            assert_eq!(body["messages"][0]["role"], "system");
            assert_eq!(body["messages"][0]["content"], "专注模式");
            assert_eq!(body["messages"][1]["content"], "上文");
            assert_eq!(body["messages"][2]["content"], "机密：继续");
            let reply = r#"{"message":{"role":"assistant","content":"已保留上下文"}}"#;
            stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\n\r\n{}", reply.len(), reply).as_bytes()).await.unwrap();
        });
        let mut router = Router::default();
        router.local_url = format!("http://{addr}");
        let history = vec![
            ("system".into(), "专注模式".into()),
            ("assistant".into(), "上文".into()),
            ("user".into(), "机密：继续".into()),
        ];
        assert_eq!(
            router.chat_with_risk(&history, "L2").await.unwrap(),
            "已保留上下文"
        );
        server.await.unwrap();
    }
}

// ── Tauri commands ───────────────────────────────────────────────────────────

#[tauri::command]
pub async fn cmd_test_local_model(app: AppHandle) -> Result<bool, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    let url = format!("{}/api/tags", router.local_url);
    drop(router);
    let client = ollama_client(&url).build().map_err(|e| e.to_string())?;
    Ok(client
        .get(&url)
        .timeout(std::time::Duration::from_secs(3))
        .send()
        .await
        .is_ok())
}

/// 启动时自动唤醒的结果分类：状态稳定键由前端渲染。
/// ready/awake = 可用；not_installed = 本机未安装；not_running = 已安装但拉起失败；
/// unreachable = 服务地址不可达（自定义地址不代为拉起）。
#[derive(Serialize)]
pub struct LocalModelWake {
    pub status: String,
    pub base_url: String,
    pub model: String,
}

#[tauri::command]
pub async fn cmd_wake_local_model(app: AppHandle) -> Result<LocalModelWake, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    let base_url = router.local_url.trim_end_matches('/').to_string();
    let model = router.local_model.clone();
    drop(router);
    let wake = |status: &str| {
        Ok(LocalModelWake {
            status: status.to_string(),
            base_url: base_url.clone(),
            model: model.clone(),
        })
    };
    let client = ollama_client(&base_url)
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{base_url}/api/tags");
    if client.get(&url).send().await.is_ok() {
        return wake("ready");
    }
    // 只有本机默认地址才代为拉起；自定义地址不属于可控进程，不代启。
    if base_url != "http://127.0.0.1:11434" {
        return wake("unreachable");
    }
    if tokio::net::TcpStream::connect("127.0.0.1:11434")
        .await
        .is_ok()
    {
        // 端口有监听但 /api/tags 失败：服务异常，不做拉起动作，如实上报。
        return wake("unreachable");
    }
    if resolve_ollama_candidate(ollama_candidates()).is_none() {
        return wake("not_installed");
    }
    start_installed_ollama()?;
    for _ in 0..20 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if client.get(&url).send().await.is_ok() {
            return wake("awake");
        }
    }
    wake("not_running")
}

#[derive(Serialize)]
pub struct LocalModelStatus {
    pub base_url: String,
    pub model: String,
    pub models: Vec<String>,
    pub model_installed: bool,
    pub reply: String,
}

#[derive(Serialize)]
pub struct LocalModelConfig {
    pub base_url: String,
    pub model: String,
}

#[tauri::command]
pub async fn cmd_get_local_model_config(app: AppHandle) -> Result<LocalModelConfig, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    Ok(LocalModelConfig {
        base_url: router.local_url.clone(),
        model: router.local_model.clone(),
    })
}

#[tauri::command]
pub async fn cmd_test_local_model_chat(app: AppHandle) -> Result<LocalModelStatus, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    let base_url = router.local_url.trim_end_matches('/').to_string();
    let model = router.local_model.clone();
    let client = ollama_client(&base_url)
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{base_url}/api/tags");
    let mut response = client.get(&url).send().await;
    if base_url == "http://127.0.0.1:11434"
        && response.as_ref().is_err_and(|err| err.is_connect())
        && tokio::net::TcpStream::connect("127.0.0.1:11434")
            .await
            .is_err()
    {
        start_installed_ollama()?;
        for _ in 0..20 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            response = client.get(&url).send().await;
            if !response.as_ref().is_err_and(|err| err.is_connect()) {
                break;
            }
        }
    }
    let tags = response
        .map_err(|_| format!("无法连接 Ollama（{base_url}）。请打开 Ollama，检查服务地址后重试。"))?
        .error_for_status()
        .map_err(|e| format!("Ollama 服务返回错误：{e}"))?
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("无法读取 Ollama 模型列表：{e}"))?;
    let models: Vec<String> = tags["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry["name"].as_str().map(str::to_string))
        .collect();
    if !models.iter().any(|installed| installed == &model) {
        return Err(format!(
            "Ollama 已连接，但没有模型 {model}。已安装模型：{}。请先运行 ollama pull {model}，或在设置中改选已安装模型。",
            if models.is_empty() { "无".into() } else { models.join("、") }
        ));
    }
    let reply = router
        .call_ollama(&[("user".into(), "只回答：本地模型正常".into())])
        .await
        .map_err(|e| format!("模型 {model} 存在，但生成测试失败：{e}"))?;
    Ok(LocalModelStatus {
        base_url,
        model,
        models,
        model_installed: true,
        reply,
    })
}

#[tauri::command]
pub async fn cmd_set_local_model_config(
    app: AppHandle,
    base_url: String,
    model: String,
) -> Result<(), String> {
    let (base_url, model) = normalize_local_model_config(&base_url, &model)?;
    let daemon = app.state::<crate::daemon::Daemon>();
    {
        let db = daemon.db.lock().unwrap();
        crate::daemon::db_set(&db, "ollamaUrl", &base_url);
        crate::daemon::db_set(&db, "ollamaModel", &model);
    }
    let mut router = daemon.router.lock().await;
    router.local_url = base_url;
    router.local_model = model;
    Ok(())
}

pub(crate) fn ollama_client(base: &str) -> reqwest::ClientBuilder {
    let client = Client::builder();
    if let Ok(url) = reqwest::Url::parse(base) {
        if matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
            return client.no_proxy();
        }
    }
    client
}

fn normalize_local_model_config(base_url: &str, model: &str) -> Result<(String, String), String> {
    let base_url = base_url.trim().trim_end_matches('/').trim();
    let model = model.trim();
    let parsed = reqwest::Url::parse(base_url).map_err(|_| "Ollama 地址格式不正确".to_string())?;
    if !["http", "https"].contains(&parsed.scheme()) || parsed.host_str().is_none() {
        return Err("Ollama 地址必须是有效的 HTTP 或 HTTPS 地址".into());
    }
    let host = parsed.host_str().unwrap_or_default();
    if parsed.scheme() == "http" && !["localhost", "127.0.0.1", "::1"].contains(&host) {
        return Err("远程 Ollama 地址必须使用 HTTPS，避免敏感对话以明文传输".into());
    }
    if model.is_empty() || model.len() > 200 || model.chars().any(char::is_whitespace) {
        return Err("模型名称不能为空，且不能包含空格".into());
    }
    Ok((base_url.into(), model.into()))
}

#[cfg(test)]
mod local_model_config_tests {
    use super::normalize_local_model_config;

    #[test]
    fn accepts_http_and_https_and_trims_values() {
        assert_eq!(
            normalize_local_model_config(" http://127.0.0.1:11434/ ", " qwen2.5:3b ").unwrap(),
            ("http://127.0.0.1:11434".into(), "qwen2.5:3b".into())
        );
        assert!(normalize_local_model_config("https://ollama.example", "llama3").is_ok());
        assert!(normalize_local_model_config("http://ollama.example", "llama3").is_err());
    }

    #[test]
    fn rejects_unsafe_or_incomplete_local_model_config() {
        assert!(normalize_local_model_config("file:///tmp/ollama", "qwen2.5:3b").is_err());
        assert!(normalize_local_model_config("http://127.0.0.1", "").is_err());
        assert!(normalize_local_model_config("http://127.0.0.1", "two words").is_err());
    }
}

#[derive(Serialize, Deserialize)]
struct ModelSettings {
    providers: Vec<ProviderConfig>,
    active: String,
}

fn endpoint(base: &str, anthropic: bool) -> Result<String, String> {
    let base = base.trim().trim_end_matches('/');
    let url = reqwest::Url::parse(base).map_err(|_| "Invalid API URL")?;
    if !(url.scheme() == "https"
        || (url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Use HTTPS or localhost, without credentials, query or fragment".into());
    }
    let suffix = if anthropic {
        "/messages"
    } else {
        "/chat/completions"
    };
    if base.ends_with(suffix) {
        Ok(base.to_string())
    } else {
        Ok(format!("{base}{suffix}"))
    }
}

impl Router {
    pub fn restore_profiles(&mut self, conn: &rusqlite::Connection) {
        if let Some(raw) = crate::daemon::db_get(conn, "cloud_profiles_v1") {
            self.active = "local".into();
            if let Ok(saved) = serde_json::from_str::<ModelSettings>(&raw) {
                self.providers = saved.providers;
                for p in &mut self.providers {
                    p.api_key = load_provider_key(&p.credential).unwrap_or_default();
                    p.enabled = !p.api_key.is_empty();
                }
                if self
                    .providers
                    .iter()
                    .any(|p| p.name == saved.active && p.enabled)
                {
                    self.active = saved.active;
                }
            }
        } else {
            for p in &mut self.providers {
                p.credential = p.name.clone();
            }
            if !self.providers.iter().any(|p| p.name == "openai") {
                let key = load_provider_key("openai").unwrap_or_default();
                self.providers.push(ProviderConfig {
                    name: "openai".into(),
                    credential: "openai".into(),
                    base_url: "https://api.openai.com/v1".into(),
                    model: "gpt-4o-mini".into(),
                    enabled: !key.is_empty(),
                    api_key: key,
                    anthropic: false,
                });
            }
        }
    }
}

#[tauri::command]
pub async fn cmd_list_providers(app: AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    let profiles:Vec<_>=router.providers.iter().map(|p|serde_json::json!({
        "name":p.name,"model":p.model,"base_url":p.base_url,"anthropic":p.anthropic,"has_key":p.enabled
    })).collect();
    Ok(serde_json::json!({"active":router.active,"profiles":profiles}))
}

#[derive(Deserialize)]
pub struct ProfileEdit {
    name: String,
    model: String,
    base_url: String,
    anthropic: bool,
    key: String,
}

#[tauri::command]
pub async fn cmd_cloud_profile(
    app: AppHandle,
    action: String,
    original: String,
    edit: Option<ProfileEdit>,
) -> Result<(), String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut router = daemon.router.lock().await;
    let mut config = ModelSettings {
        providers: router.providers.clone(),
        active: router.active.clone(),
    };
    let index = config.providers.iter().position(|p| p.name == original);
    let mut old_key = None;
    let mut new_key = None;
    match action.as_str() {
        "select" => {
            if original != "local" && !index.is_some_and(|i| config.providers[i].enabled) {
                return Err("API key required".into());
            }
            config.active = original;
        }
        "delete" => {
            let p = config.providers.remove(index.ok_or("Unknown profile")?);
            old_key = Some(p.credential);
            if config.active == p.name {
                config.active = "local".into();
            }
        }
        "save" | "test" => {
            let input = edit.ok_or("Missing profile")?;
            let name = input.name.trim().to_string();
            let model = input.model.trim().to_string();
            let base_url = input.base_url.trim().trim_end_matches('/').to_string();
            let url = endpoint(&base_url, input.anthropic)?;
            if name.is_empty()
                || name.eq_ignore_ascii_case("local")
                || model.is_empty()
                || name.len() > 160
                || model.len() > 512
                || (name != original && config.providers.iter().any(|p| p.name == name))
            {
                return Err("Invalid or duplicate profile name or model ID".into());
            }
            if !original.is_empty() && index.is_none() {
                return Err("Profile no longer exists".into());
            }
            let (credential, api_key) = if input.key.trim().is_empty() {
                let prev = &config.providers[index.ok_or("API key required")?];
                if !prev.enabled
                    || prev.anthropic != input.anthropic
                    || endpoint(&prev.base_url, prev.anthropic)? != url
                {
                    return Err("Enter the API key for this endpoint".into());
                }
                (prev.credential.clone(), prev.api_key.clone())
            } else {
                let id = uuid::Uuid::new_v4().to_string();
                new_key = Some(id.clone());
                (id, input.key.trim().to_string())
            };
            let profile = ProviderConfig {
                name,
                model,
                base_url,
                anthropic: input.anthropic,
                enabled: true,
                credential,
                api_key,
            };
            if action == "test" {
                drop(router);
                return Router::call_cloud(&profile, &[("user".into(), "Reply with OK".into())])
                    .await
                    .map(|_| ());
            }
            if let Some(id) = &new_key {
                store_provider_key(id, &profile.api_key)?;
            }
            if let Some(i) = index {
                if new_key.is_some() {
                    old_key = Some(config.providers[i].credential.clone());
                }
                if config.active == original {
                    config.active = profile.name.clone();
                }
                config.providers[i] = profile;
            } else {
                config.providers.push(profile);
            }
        }
        _ => return Err("Unknown action".into()),
    }
    let raw = serde_json::to_string(&config).map_err(|e| e.to_string())?;
    let db = daemon.db.lock().unwrap();
    if let Err(e)=db.execute("INSERT INTO settings(key,value) VALUES('cloud_profiles_v1',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[raw]){
        if let Some(id)=new_key{let _=store_provider_key(&id,"");}
        return Err(e.to_string());
    }
    router.providers = config.providers;
    router.active = config.active;
    if let Some(id) = old_key {
        store_provider_key(&id, "")?;
        crate::daemon::db_delete(&db, &format!("provider_key_{id}"));
    }
    Ok(())
}

/// 宽容解析 /models 响应：标准 OpenAI/Anthropic 都是 `{"data":[{"id":..}]}`，
/// 部分中转站直接返回 `[{id:..}]` 或用 `name` 字段。解析不出就如实报错，不编造列表。
fn parse_models_response(body: &serde_json::Value) -> Result<Vec<String>, String> {
    let items = body
        .get("data")
        .and_then(|value| value.as_array())
        .or_else(|| body.as_array())
        .ok_or("模型列表格式无法解析")?;
    let mut ids: Vec<String> = Vec::new();
    for item in items {
        let id = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|id| !id.is_empty());
        if let Some(id) = id {
            if !ids.contains(&id.to_string()) {
                ids.push(id.to_string());
            }
        }
    }
    if ids.is_empty() {
        return Err("模型列表为空或无法解析".into());
    }
    ids.sort();
    ids.truncate(500);
    Ok(ids)
}

#[tauri::command]
pub async fn cmd_list_remote_models(
    base_url: String,
    protocol: String,
    key: String,
) -> Result<Vec<String>, String> {
    let anthropic = protocol == "anthropic";
    let base = base_url.trim().trim_end_matches('/').to_string();
    let url = endpoint(&base, anthropic)?;
    let url = url
        .trim_end_matches(if anthropic {
            "/messages"
        } else {
            "/chat/completions"
        })
        .to_string();
    let models_url = format!("{url}/models");
    if key.trim().is_empty() {
        return Err("获取模型列表需要先填 API Key".into());
    }
    let client = ollama_client(&models_url)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let request = if anthropic {
        client
            .get(&models_url)
            .header("x-api-key", key.trim())
            .header("anthropic-version", "2023-06-01")
    } else {
        client.get(&models_url).bearer_auth(key.trim())
    };
    let res = request
        .send()
        .await
        .map_err(|e| format!("无法连接模型列表接口：{e}"))?;
    let status = res.status();
    let body: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("模型列表响应无法解析（HTTP {status}）：{e}"))?;
    if !status.is_success() {
        let detail = body
            .get("error")
            .and_then(|error| {
                error
                    .get("message")
                    .and_then(|message| message.as_str())
                    .or_else(|| error.as_str())
            })
            .or_else(|| body.get("message").and_then(|message| message.as_str()))
            .unwrap_or("请核对服务地址、协议和 API Key");
        return Err(format!("模型列表获取失败（HTTP {status}）：{detail}"));
    }
    parse_models_response(&body)
}

#[cfg(test)]
mod profile_tests {
    use super::*;

    #[test]
    fn parses_standard_and_relay_model_lists() {
        // 标准 OpenAI / Anthropic：{"data":[{"id":..}]}
        let standard = serde_json::json!({"data":[{"id":"gpt-4o"},{"id":"claude-3-5-sonnet"}]});
        let ids = parse_models_response(&standard).unwrap();
        assert_eq!(
            ids,
            vec!["claude-3-5-sonnet".to_string(), "gpt-4o".to_string()]
        );
        // 部分中转站：裸数组 + name 字段
        let relay =
            serde_json::json!([{"name":"deepseek-r1"},{"id":"gpt-4o"},{"name":"deepseek-r1"}]);
        let ids = parse_models_response(&relay).unwrap();
        assert_eq!(ids, vec!["deepseek-r1".to_string(), "gpt-4o".to_string()]);
        // 解析不出就报错，不返回空列表冒充成功
        assert!(parse_models_response(&serde_json::json!({"object":"list"})).is_err());
        assert!(parse_models_response(&serde_json::json!({"data":[{"id":""}]})).is_err());
    }

    #[tokio::test]
    async fn custom_chat_protocols() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for anthropic in [false, true] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let profile = ProviderConfig {
                base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
                anthropic,
                api_key: "test-only".into(),
                model: "custom-model".into(),
                ..Default::default()
            };
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0; 2048];
                loop {
                    let n = socket.read(&mut chunk).await.unwrap();
                    assert!(n > 0);
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.ends_with(b"}") {
                        break;
                    }
                }
                let request = String::from_utf8(buf).unwrap();
                let (headers, body) = request.split_once("\r\n\r\n").unwrap();
                let json: serde_json::Value = serde_json::from_str(body).unwrap();
                assert_eq!(json["model"], "custom-model");
                let reply = if anthropic {
                    assert!(headers.starts_with("POST /v1/messages "));
                    assert_eq!(json["system"], "guide");
                    assert_eq!(json["messages"][0]["role"], "user");
                    r#"{"content":[{"type":"text","text":"OK"}]}"#
                } else {
                    assert!(headers.starts_with("POST /v1/chat/completions "));
                    assert_eq!(json["messages"][0]["role"], "system");
                    r#"{"choices":[{"message":{"content":"OK"}}]}"#
                };
                socket
                    .write_all(
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                            reply.len(),
                            reply
                        )
                        .as_bytes(),
                    )
                    .await
                    .unwrap();
            });
            let result = Router::call_cloud(
                &profile,
                &[
                    ("system".into(), "guide".into()),
                    ("user".into(), "hi".into()),
                ],
            )
            .await;
            server.await.unwrap();
            assert_eq!(result.unwrap(), "OK");
        }
    }
    #[test]
    fn endpoints_and_metadata() {
        assert_eq!(
            endpoint("https://example.org/v1/", false).unwrap(),
            "https://example.org/v1/chat/completions"
        );
        assert_eq!(
            endpoint("https://example.org/v1/messages", true).unwrap(),
            "https://example.org/v1/messages"
        );
        assert!(endpoint("http://example.org", false).is_err());
        assert!(endpoint("https://example.org/v1?key=a", true).is_err());
        let p = ProviderConfig {
            api_key: "example-only".into(),
            ..Default::default()
        };
        assert!(!serde_json::to_string(&p).unwrap().contains("example-only"));
    }
}

/// 把本地模型从 Ollama 内存卸载（官方口径：generate + keep_alive=0）。
/// 服务不可达/失败时如实返回原因，不冒充已卸载。
#[tauri::command]
pub async fn cmd_unload_local_model(app: AppHandle) -> Result<String, String> {
    let (base_url, model) = {
        let daemon = app.state::<crate::daemon::Daemon>();
        let router = daemon.router.lock().await;
        (
            router.local_url.trim_end_matches('/').to_string(),
            router.local_model.clone(),
        )
    };
    let client = ollama_client(&base_url)
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{base_url}/api/generate");
    let body = serde_json::json!({ "model": model, "keep_alive": 0, "prompt": "" });
    let resp = match client.post(&url).json(&body).send().await {
        Ok(r) => r,
        Err(e) => return Err(format!("Ollama 不可达：{e}")),
    };
    if !resp.status().is_success() {
        return Err(format!("Ollama 返回 {}", resp.status()));
    }
    Ok(format!("模型 {model} 已从内存卸载"))
}
