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

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProviderConfig {
    pub name: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub enabled: bool,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        ProviderConfig {
            name: "deepseek".into(),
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
                    base_url: "https://api.deepseek.com/v1".into(),
                    api_key: String::new(),
                    model: "deepseek-chat".into(),
                    enabled: false,
                },
                ProviderConfig {
                    name: "claude".into(),
                    base_url: "https://api.anthropic.com/v1".into(),
                    api_key: String::new(),
                    model: "[REDACTED]".into(),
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

fn start_installed_ollama() -> Result<(), String> {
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
}

#[derive(Serialize, Deserialize)]
struct OpenAIMessage {
    role: String,
    content: String,
}
#[derive(Serialize, Deserialize)]
struct OpenAIRequest {
    model: String,
    messages: Vec<OpenAIMessage>,
}
#[derive(Serialize, Deserialize)]
struct OpenAIChoice {
    message: OpenAIMessage,
}
#[derive(Serialize, Deserialize)]
struct OpenAIResponse {
    choices: Vec<OpenAIChoice>,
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
        let force_local = self.route_for(history, risk) == "local";
        if force_local {
            return self
                .call_ollama(history)
                .await
                .map_err(|e| format!("本地模型不可用，敏感内容未发送到云端: {e}"));
        }
        self.chat_with_history(history).await
    }

    pub async fn chat_with_history(&self, history: &[(String, String)]) -> Result<String, String> {
        if history.is_empty() {
            return Err("No messages provided".into());
        }
        if self.active == "local" || privacy::requires_local(history) {
            self.call_ollama(history).await
        } else {
            let p = self.providers.iter().find(|p| p.name == self.active);
            match p {
                Some(p) => {
                    let protected = privacy::redact(history);
                    let reply = self
                        .call_openai_compat_with_history(p, &protected.messages)
                        .await?;
                    Ok(protected.restore(reply))
                }
                None => Err(format!("Unknown provider: {}", self.active)),
            }
        }
    }

    async fn call_ollama(&self, history: &[(String, String)]) -> Result<String, String> {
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
        Ok(parsed.message.content)
    }

    async fn call_openai_compat_with_history(
        &self,
        provider: &ProviderConfig,
        history: &[(String, String)],
    ) -> Result<String, String> {
        if provider.api_key.is_empty() {
            return Err(format!(
                "No API key set for {}. Add it in Settings.",
                provider.name
            ));
        }
        let client = Client::builder()
            .timeout(std::time::Duration::from_secs(90))
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!("{}/chat/completions", provider.base_url);
        let req = OpenAIRequest {
            model: provider.model.clone(),
            messages: history
                .iter()
                .map(|(role, content)| OpenAIMessage {
                    role: role.clone(),
                    content: content.clone(),
                })
                .collect(),
        };
        let res = client
            .post(&url)
            .bearer_auth(&provider.api_key)
            .json(&req)
            .send()
            .await
            .map_err(|e| format!("{} error: {e}", provider.name))?;
        let parsed: OpenAIResponse = res.json().await.map_err(|e| e.to_string())?;
        parsed
            .choices
            .into_iter()
            .next()
            .map(|c| c.message.content)
            .ok_or_else(|| "Empty response".into())
    }
}

#[cfg(test)]
mod local_chat_tests {
    use super::{resolve_ollama_candidate, Router};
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

#[derive(Serialize)]
pub struct ProviderInfo {
    pub name: String,
    pub model: String,
    pub has_key: bool,
    pub enabled: bool,
}

#[tauri::command]
pub async fn cmd_list_providers(app: AppHandle) -> Result<Vec<ProviderInfo>, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let router = daemon.router.lock().await;
    Ok(router
        .providers
        .iter()
        .map(|p| ProviderInfo {
            name: p.name.clone(),
            model: p.model.clone(),
            has_key: !p.api_key.is_empty(),
            enabled: p.enabled,
        })
        .collect())
}

#[derive(Deserialize)]
pub struct ProviderKey {
    pub name: String,
    pub api_key: String,
}

#[tauri::command]
pub async fn cmd_set_provider_keys(app: AppHandle, keys: Vec<ProviderKey>) -> Result<(), String> {
    let known = ["deepseek", "claude", "openai"];
    if keys.iter().any(|key| !known.contains(&key.name.as_str())) {
        return Err("未知模型提供方".into());
    }
    for key in &keys {
        if key.api_key.trim().is_empty() {
            continue;
        }
        store_provider_key(&key.name, &key.api_key)?;
    }
    {
        let daemon = app.state::<crate::daemon::Daemon>();
        let mut router = daemon.router.lock().await;
        for k in &keys {
            if k.api_key.trim().is_empty() {
                continue;
            }
            if let Some(p) = router.providers.iter_mut().find(|p| p.name == k.name) {
                p.api_key = k.api_key.clone();
                p.enabled = !k.api_key.is_empty();
            }
        }
        // Auto-select best available provider
        if router.active == "local" {
            if let Some(p) = router.providers.iter().find(|p| p.enabled) {
                router.active = p.name.clone();
            }
        }
    }
    // Remove legacy plaintext values only after secure storage succeeds.
    {
        let daemon = app.state::<crate::daemon::Daemon>();
        let db = daemon.db.lock().unwrap();
        for k in keys {
            if !k.api_key.trim().is_empty() {
                crate::daemon::db_delete(&db, &format!("provider_key_{}", k.name));
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_delete_provider_key(app: AppHandle, name: String) -> Result<(), String> {
    if !["deepseek", "claude", "openai"].contains(&name.as_str()) {
        return Err("未知模型提供方".into());
    }
    store_provider_key(&name, "")?;
    let daemon = app.state::<crate::daemon::Daemon>();
    let mut router = daemon.router.lock().await;
    if let Some(provider) = router.providers.iter_mut().find(|p| p.name == name) {
        provider.api_key.clear();
        provider.enabled = false;
    }
    if router.active == name {
        router.active = router
            .providers
            .iter()
            .find(|p| p.enabled)
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "local".into());
    }
    crate::daemon::db_delete(&daemon.db.lock().unwrap(), &format!("provider_key_{name}"));
    Ok(())
}
