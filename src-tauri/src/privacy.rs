use regex::Regex;

pub struct ProtectedHistory {
    pub messages: Vec<(String, String)>,
    replacements: Vec<(String, String)>,
}

pub fn requires_local(history: &[(String, String)]) -> bool {
    history.iter().any(|(_, text)| {
        [
            "绝密",
            "机密",
            "仅本地",
            "不要上云",
            "不得上云",
            "密码",
            "口令",
            "私钥",
            "助记词",
            "password",
            "private key",
            "seed phrase",
            "ssh-rsa",
            "-----begin private key-----",
        ]
        .iter()
        .any(|marker| text.to_lowercase().contains(marker))
    })
}

pub fn redact(history: &[(String, String)]) -> ProtectedHistory {
    let patterns = [
        r"\b1[3-9]\d{9}\b",                                    // Mainland mobile number
        r"\b\d{17}[\dXx]\b",                                   // Mainland ID number
        r"(?i)\bsk-[A-Za-z0-9_-]{16,}\b",                      // Common API key format
        r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", // Email address
        r"\b(?:\d[ -]?){15,19}\b", // Payment card number with optional separators
        r"(?i)\b(?:api[_-]?key|access[_-]?token|secret[_-]?key)\s*[:=]\s*[A-Za-z0-9_./+-]{8,}\b",
        r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]{12,}\b",
    ];
    let mut messages = history.to_vec();
    let mut replacements: Vec<(String, String)> = Vec::new();
    for pattern in patterns {
        let regex = Regex::new(pattern).expect("privacy pattern must compile");
        for (_, content) in &mut messages {
            let matches: Vec<String> = regex
                .find_iter(content)
                .map(|m| m.as_str().to_owned())
                .collect();
            for original in matches {
                let placeholder = if let Some((placeholder, _)) =
                    replacements.iter().find(|(_, value)| value == &original)
                {
                    placeholder.clone()
                } else {
                    let mut index = replacements.len() + 1;
                    let placeholder = loop {
                        let candidate = format!("[PRIVATE_{}]", index);
                        if !history.iter().any(|(_, text)| text.contains(&candidate)) {
                            break candidate;
                        }
                        index += 1;
                    };
                    replacements.push((placeholder.clone(), original.clone()));
                    placeholder
                };
                *content = content.replace(&original, &placeholder);
            }
        }
    }
    ProtectedHistory {
        messages,
        replacements,
    }
}

impl ProtectedHistory {
    pub fn restore(&self, mut reply: String) -> String {
        for (placeholder, original) in &self.replacements {
            reply = reply.replace(placeholder, original);
        }
        reply
    }

    pub fn count(&self) -> usize {
        self.replacements.len()
    }
}

#[cfg(test)]
mod tests {
    use super::{redact, requires_local};

    #[test]
    fn redacts_history_and_restores_reply_locally() {
        let original = "给 robbie@example.com 发摘要，手机号 13800138000";
        let protected = redact(&[("user".into(), original.into())]);
        assert!(!protected.messages[0].1.contains("robbie@example.com"));
        assert!(!protected.messages[0].1.contains("13800138000"));
        assert_eq!(protected.count(), 2);
        assert_eq!(
            protected.restore("联系 [PRIVATE_1]".into()),
            "联系 13800138000"
        );
    }

    #[test]
    fn explicit_secret_marker_requires_local() {
        assert!(requires_local(&[("user".into(), "绝密：本地处理".into())]));
        assert!(!requires_local(&[("user".into(), "普通问题".into())]));
        assert!(requires_local(&[("user".into(), "请看我的密码".into())]));
        assert!(requires_local(&[(
            "user".into(),
            "Here is my private key".into()
        )]));
    }

    #[test]
    fn redacts_card_and_token_without_placeholder_collision() {
        let text = "原文 [PRIVATE_1]；卡号 6222021234567890123；access_token=abcdef1234567890";
        let protected = redact(&[("user".into(), text.into())]);
        assert_eq!(protected.count(), 2);
        assert!(!protected.messages[0].1.contains("6222021234567890123"));
        assert!(!protected.messages[0].1.contains("abcdef1234567890"));
        assert!(protected.messages[0].1.contains("[PRIVATE_1]"));
        assert_eq!(
            protected
                .restore("[PRIVATE_1] [PRIVATE_2]".into())
                .starts_with("[PRIVATE_1] "),
            true
        );
    }

    #[test]
    fn protects_bearer_tokens_and_private_key_headers() {
        let text = "Authorization: Bearer abcdefghijklmnop12345";
        let protected = redact(&[("user".into(), text.into())]);
        assert_eq!(protected.count(), 1);
        assert!(!protected.messages[0].1.contains("abcdefghijklmnop12345"));
        assert!(requires_local(&[(
            "user".into(),
            "-----BEGIN PRIVATE KEY-----".into()
        )]));
    }
}
