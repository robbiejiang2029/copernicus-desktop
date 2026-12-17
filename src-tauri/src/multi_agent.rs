//! 桌面多智能体管理与群聊（产品定义第七章）。
//!
//! 边界（哲学⑩复杂度留在系统内部、哲学⑧少让用户动手）：
//! - 普通用户默认只面对 Copernicus；管理与群聊是高级视图，入口收在设置与对话侧栏。
//! - 群聊不是多模型同时输出：主持人维护议题/事实/分歧/决定/分工，成员只在与职责相关时发言。
//! - 每次模型调用照走预算闸门与 model_calls 记账，发言披露所用模型，可核对、不自报。

use crate::brain::Brain;
use crate::daemon::{current_action_context, Daemon};
use crate::semantic::{search_with_vector, SemanticHit};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

// ── 数据结构 ──────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SmartAgent {
    pub id: String,
    pub name: String,
    /// 模板键：writer/code/video/research/schedule/organizer/custom，名称由前端按语言渲染。
    pub role_key: String,
    /// 一句话职责（输入、完成条件）。
    pub responsibility: String,
    /// 云端画像名；空或 "local" = 本机模型。
    pub provider: String,
    /// 覆盖画像默认模型；空 = 用画像默认。
    pub model: String,
    /// 资料范围空间（work/life）。
    pub space: String,
    pub permission_tier: String,
    pub budget_calls: Option<i64>,
    pub budget_used: i64,
    pub disabled: bool,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct SmartAgentInput {
    pub name: String,
    pub role_key: String,
    pub responsibility: String,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_space")]
    pub space: String,
    #[serde(default = "default_tier")]
    pub permission_tier: String,
    pub budget_calls: Option<i64>,
}

fn default_space() -> String {
    "work".into()
}
fn default_tier() -> String {
    "read_only".into()
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ModeratorMerge {
    pub facts: Vec<String>,
    pub disagreements: Vec<String>,
    pub decision: String,
    pub assignments: Vec<Assignment>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Assignment {
    pub agent: String,
    pub task: String,
}

// ── 纯函数（可脱离 AppHandle/HTTP 测试） ─────────────────────────────────────

/// 预算闸门：budget_calls 为空=不限；与 CLI 适配器同一文案口径。
pub fn budget_gate(budget_used: i64, budget_calls: Option<i64>) -> Result<(), String> {
    match budget_calls {
        Some(limit) if budget_used >= limit => Err("预算已用尽".into()),
        _ => Ok(()),
    }
}

/// 主持人选人 JSON 容错解析：非法/越界/为空时回退全体成员（诚实降级，不丢轮次）。
pub fn parse_moderator_speakers(raw: &str, valid: &[String]) -> Vec<String> {
    let parsed: Option<Vec<String>> =
        serde_json::from_str(extract_json(raw))
            .ok()
            .and_then(|v: serde_json::Value| {
                v.get("speakers").and_then(|s| s.as_array()).map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
            });
    match parsed {
        Some(ids) if !ids.is_empty() => {
            let valid: Vec<&String> = valid.iter().collect();
            let picked: Vec<String> = ids.into_iter().filter(|id| valid.contains(&id)).collect();
            if picked.is_empty() {
                valid.iter().map(|s| (*s).clone()).collect()
            } else {
                picked
            }
        }
        _ => valid.to_vec(),
    }
}

/// 主持人合并 JSON 容错解析：解析失败时把原始文本整体当作决定（可核对，不自报）。
pub fn parse_moderator_merge(raw: &str) -> ModeratorMerge {
    let fallback = |text: &str| ModeratorMerge {
        facts: vec![],
        disagreements: vec![],
        decision: text.trim().to_string(),
        assignments: vec![],
    };
    let Some(v) = serde_json::from_str::<serde_json::Value>(extract_json(raw)).ok() else {
        return fallback(raw);
    };
    let strings = |key: &str| -> Vec<String> {
        v.get(key)
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };
    let decision = v
        .get("decision")
        .and_then(|x| x.as_str())
        .unwrap_or_default()
        .to_string();
    if decision.trim().is_empty() {
        return fallback(raw);
    }
    ModeratorMerge {
        facts: strings("facts"),
        disagreements: strings("disagreements"),
        decision,
        assignments: v
            .get("assignments")
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|item| {
                        let agent = item.get("agent")?.as_str()?.to_string();
                        let task = item.get("task")?.as_str()?.to_string();
                        Some(Assignment { agent, task })
                    })
                    .collect()
            })
            .unwrap_or_default(),
    }
}

/// 从模型回复中截取首个 JSON 对象（容忍 ```json 围栏与前后缀文本）。
fn extract_json(raw: &str) -> &str {
    let start = match raw.find('{') {
        Some(i) => i,
        None => return raw,
    };
    let bytes = raw.as_bytes();
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (i, &b) in bytes[start..].iter().enumerate() {
        let c = b as char;
        if in_string {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match c {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &raw[start..=start + i];
                }
            }
            _ => {}
        }
    }
    raw
}

/// 发言记录压缩为议事文本（限界上下文，防 Token 失控）。
pub fn format_transcript(messages: &[(String, String, String)], max: usize) -> String {
    let start = messages.len().saturating_sub(max);
    messages[start..]
        .iter()
        .map(|(sender, kind, content)| format!("[{sender}/{kind}] {content}"))
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn moderator_pick_prompt(goal: &str, members: &[(String, String)], transcript: &str) -> String {
    let list = members
        .iter()
        .map(|(id, line)| format!("- {id}: {line}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "你是多智能体群聊的主持人。\n群聊目标：{goal}\n成员（id: 职责）：\n{list}\n最近的讨论：\n{transcript}\n\n判断本轮哪些成员的职责与推进目标相关。只输出 JSON，不要输出其他内容：\n{{\"speakers\":[\"<成员id>\"]}}\n无相关成员时输出 {{\"speakers\":[]}}。"
    )
}

pub fn speaker_prompt(
    name: &str,
    responsibility: &str,
    goal: &str,
    decision_context: &str,
    own_last: Option<&str>,
    materials: &[(usize, String, String)],
) -> String {
    let own = own_last.unwrap_or("（首次发言）");
    let mut prompt = format!(
        "你是群聊中的智能体「{name}」，职责：{responsibility}。\n群聊目标：{goal}\n主持人当前的决定与事实：\n{decision_context}\n你上一次的发言：\n{own}\n"
    );
    if materials.is_empty() {
        prompt.push_str("\n本次没有可引用的本机资料节选。\n");
    } else {
        prompt.push_str(
            "\n可引用的本机资料节选（引用时在句末标注【资料N】，没有相关资料就不引用）：\n",
        );
        for (idx, path, excerpt) in materials {
            prompt.push_str(&format!("【资料{idx}】{path}\n{excerpt}\n"));
        }
    }
    prompt.push_str(
        "\n只在与你职责相关的范围内发言；引用事实时注明来源；直接给出观点或补充证据，不要重复他人结论。用中文回答，不超过 200 字。",
    );
    prompt
}

/// 从语义检索结果构造发言可引用的资料节选（编号从 1 开始，节选限界）。
pub fn build_materials(hits: &[SemanticHit], max: usize) -> Vec<(usize, String, String)> {
    hits.iter()
        .take(max)
        .enumerate()
        .map(|(i, hit)| {
            let excerpt: String = hit.excerpt.chars().take(160).collect();
            (i + 1, hit.path.clone(), excerpt)
        })
        .collect()
}

/// 解析发言里实际引用的资料编号（【资料N】/资料N/[N]/【N】 标记，容错去重限界）。
pub fn parse_cited_materials(content: &str, offered: usize) -> Vec<usize> {
    fn cite(n: usize, offered: usize, cited: &mut Vec<usize>) {
        if (1..=offered).contains(&n) && !cited.contains(&n) {
            cited.push(n);
        }
    }
    if offered == 0 {
        return vec![];
    }
    let mut cited: Vec<usize> = vec![];
    let chars: Vec<char> = content.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '资' && i + 1 < chars.len() && chars[i + 1] == '料' {
            // 「资料N」：跳过空格后读数字
            let mut j = i + 2;
            while j < chars.len() && (chars[j] == ' ' || chars[j] == '　') {
                j += 1;
            }
            let mut digits = String::new();
            while j < chars.len() && chars[j].is_ascii_digit() {
                digits.push(chars[j]);
                j += 1;
            }
            if let Ok(n) = digits.parse::<usize>() {
                cite(n, offered, &mut cited);
            }
            i = j;
            continue;
        }
        if chars[i] == '【' || chars[i] == '[' {
            // 「【N】」/「[N]」：括号内纯数字才算引用
            let close = if chars[i] == '【' { '】' } else { ']' };
            let mut j = i + 1;
            let mut digits = String::new();
            while j < chars.len() && chars[j].is_ascii_digit() {
                digits.push(chars[j]);
                j += 1;
            }
            if !digits.is_empty() && j < chars.len() && chars[j] == close {
                if let Ok(n) = digits.parse::<usize>() {
                    cite(n, offered, &mut cited);
                }
            }
        }
        i += 1;
    }
    cited.sort_unstable();
    cited
}

pub fn moderator_merge_prompt(goal: &str, statements: &[(String, String)]) -> String {
    let body = statements
        .iter()
        .map(|(name, content)| format!("- {name}: {content}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "你是多智能体群聊的主持人。群聊目标：{goal}\n本轮发言：\n{body}\n\n合并本轮结论。只输出 JSON，不要输出其他内容：\n{{\"facts\":[\"经核实的事实\"],\"disagreements\":[\"未解决的分歧\"],\"decision\":\"本轮决定\",\"assignments\":[{{\"agent\":\"<成员id>\",\"task\":\"任务\"}}]}}"
    )
}

pub fn delivery_prompt(goal: &str, transcript: &str) -> String {
    format!(
        "你是多智能体群聊的主持人。群聊目标：{goal}\n全部讨论：\n{transcript}\n\n生成统一交付记录。只输出 JSON，不要输出其他内容：\n{{\"conclusion\":\"最终结论\",\"rationale\":\"采用理由\",\"unresolved\":\"未解决的分歧\",\"artifacts\":\"实际产物与来源\"}}"
    )
}

/// 合并结果渲染为可读决定文本（事实/分歧/决定/分工分节）。
pub fn format_merge(merge: &ModeratorMerge) -> String {
    let mut sections = vec![];
    if !merge.facts.is_empty() {
        sections.push(format!("【事实】{}", merge.facts.join("；")));
    }
    if !merge.disagreements.is_empty() {
        sections.push(format!("【分歧】{}", merge.disagreements.join("；")));
    }
    sections.push(format!("【决定】{}", merge.decision));
    if !merge.assignments.is_empty() {
        let tasks = merge
            .assignments
            .iter()
            .map(|a| format!("{}→{}", a.agent, a.task))
            .collect::<Vec<_>>()
            .join("；");
        sections.push(format!("【分工】{tasks}"));
    }
    sections.join("\n")
}

// ── 数据库操作（&Connection 可内存库测试） ───────────────────────────────────

pub fn list_smart_agents(db: &Connection, space: &str) -> Result<Vec<SmartAgent>, String> {
    let mut stmt = db
        .prepare(
            "SELECT id,name,role_key,responsibility,provider,model,space,permission_tier,budget_calls,budget_used,disabled,created_at FROM smart_agents WHERE space=?1 ORDER BY created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([space], |r| {
            Ok(SmartAgent {
                id: r.get(0)?,
                name: r.get(1)?,
                role_key: r.get(2)?,
                responsibility: r.get(3)?,
                provider: r.get(4)?,
                model: r.get(5)?,
                space: r.get(6)?,
                permission_tier: r.get(7)?,
                budget_calls: r.get(8)?,
                budget_used: r.get(9)?,
                disabled: r.get::<_, i64>(10)? != 0,
                created_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn save_smart_agent(db: &Connection, id: &str, input: &SmartAgentInput) -> Result<(), String> {
    if input.name.trim().is_empty() || input.responsibility.trim().is_empty() {
        return Err("名称与职责不能为空".into());
    }
    db.execute(
        "INSERT INTO smart_agents(id,name,role_key,responsibility,provider,model,space,permission_tier,budget_calls,budget_used,disabled,created_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,0,0,?10)
         ON CONFLICT(id) DO UPDATE SET name=?2,role_key=?3,responsibility=?4,provider=?5,model=?6,space=?7,permission_tier=?8,budget_calls=?9",
        rusqlite::params![
            id,
            input.name.trim(),
            input.role_key,
            input.responsibility.trim(),
            input.provider.trim(),
            input.model.trim(),
            input.space,
            input.permission_tier,
            input.budget_calls,
            chrono::Utc::now().to_rfc3339(),
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_smart_agent(db: &Connection, id: &str) -> Result<(), String> {
    db.execute("DELETE FROM smart_agents WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    db.execute("DELETE FROM group_chat_members WHERE agent_id=?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 建群聊：成员必须来自同空间的已登记智能体；返回 chat_id。
pub fn start_group_chat(
    db: &Connection,
    goal: &str,
    space: &str,
    agent_ids: &[String],
) -> Result<String, String> {
    if goal.trim().is_empty() {
        return Err("群聊目标不能为空".into());
    }
    if agent_ids.len() < 2 {
        return Err("群聊至少邀请两个智能体".into());
    }
    let chat_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    db.execute(
        "INSERT INTO group_chats(id,goal,space,status,round,created_at) VALUES(?1,?2,?3,'active',0,?4)",
        rusqlite::params![chat_id, goal.trim(), space, now],
    )
    .map_err(|e| e.to_string())?;
    for agent_id in agent_ids {
        let exists: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM smart_agents WHERE id=?1 AND space=?2 AND disabled=0",
                rusqlite::params![agent_id, space],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if exists == 0 {
            return Err(format!("智能体不存在或已停用：{agent_id}"));
        }
        db.execute(
            "INSERT OR IGNORE INTO group_chat_members(chat_id,agent_id,status) VALUES(?1,?2,'active')",
            rusqlite::params![chat_id, agent_id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(chat_id)
}

#[allow(clippy::too_many_arguments)]
pub fn append_group_message(
    db: &Connection,
    chat_id: &str,
    round: i64,
    sender: &str,
    kind: &str,
    content: &str,
    provider: &str,
    model: &str,
    sources: &[String],
) -> Result<String, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let sources_json = serde_json::to_string(sources).unwrap_or_else(|_| "[]".to_string());
    db.execute(
        "INSERT INTO group_chat_messages(id,chat_id,round,sender,kind,content,provider,model,sources,created_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        rusqlite::params![
            id,
            chat_id,
            round,
            sender,
            kind,
            content,
            provider,
            model,
            sources_json,
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn set_member_status(
    db: &Connection,
    chat_id: &str,
    agent_id: &str,
    status: &str,
) -> Result<(), String> {
    if !matches!(status, "active" | "paused" | "removed") {
        return Err(format!("非法成员状态：{status}"));
    }
    let n = db
        .execute(
            "UPDATE group_chat_members SET status=?3 WHERE chat_id=?1 AND agent_id=?2",
            rusqlite::params![chat_id, agent_id, status],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("成员不存在".into());
    }
    Ok(())
}

/// 把主持人合并结果结构化存进群聊（供前端派生任务与事实确认）。
pub fn store_merge(db: &Connection, chat_id: &str, merge: &ModeratorMerge) -> Result<(), String> {
    let json = serde_json::to_string(merge).map_err(|e| e.to_string())?;
    db.execute(
        "UPDATE group_chats SET last_merge=?2 WHERE id=?1",
        rusqlite::params![chat_id, json],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 人工接管：用户以本人身份在群聊里发言（进入记录，主持人与成员下一轮可见）。
pub fn post_user_message(db: &Connection, chat_id: &str, content: &str) -> Result<(), String> {
    let content = content.trim();
    if content.is_empty() || content.chars().count() > 2000 {
        return Err("发言需为 1 到 2000 个字符".into());
    }
    let status: String = db
        .query_row(
            "SELECT status FROM group_chats WHERE id=?1",
            [chat_id],
            |r| r.get(0),
        )
        .map_err(|_| "群聊不存在".to_string())?;
    if status != "active" {
        return Err("群聊已结束，不能再发言".into());
    }
    let round: i64 = db
        .query_row(
            "SELECT round FROM group_chats WHERE id=?1",
            [chat_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    append_group_message(
        db,
        chat_id,
        round,
        "user",
        "statement",
        content,
        "user",
        "",
        &[],
    )?;
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'group_chat_user_takeover',?2,'L0',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("chat={chat_id}; len={}", content.chars().count()), chrono::Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 移出成员：发言记录保留；活跃成员不足两个时不能再推进轮次（诚实报错）。
pub fn remove_member(db: &Connection, chat_id: &str, agent_id: &str) -> Result<(), String> {
    let n = db
        .execute(
            "UPDATE group_chat_members SET status='removed' WHERE chat_id=?1 AND agent_id=?2 AND status!='removed'",
            rusqlite::params![chat_id, agent_id],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("成员不存在或已移出".into());
    }
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'group_chat_member_removed',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("chat={chat_id}; agent={agent_id}"), chrono::Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 添加（或重新拉回）成员：智能体必须在同一空间且未停用。
pub fn add_member(
    db: &Connection,
    chat_id: &str,
    agent_id: &str,
    space: &str,
) -> Result<(), String> {
    let status: String = db
        .query_row(
            "SELECT status FROM group_chats WHERE id=?1",
            [chat_id],
            |r| r.get(0),
        )
        .map_err(|_| "群聊不存在".to_string())?;
    if status != "active" {
        return Err("群聊已结束，不能添加成员".into());
    }
    let exists: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM smart_agents WHERE id=?1 AND space=?2 AND disabled=0",
            rusqlite::params![agent_id, space],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists == 0 {
        return Err("智能体不存在或已停用".into());
    }
    db.execute(
        "INSERT INTO group_chat_members(chat_id,agent_id,status) VALUES(?1,?2,'active')
         ON CONFLICT(chat_id,agent_id) DO UPDATE SET status='active'",
        rusqlite::params![chat_id, agent_id],
    )
    .map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'group_chat_member_added',?2,'L1',?3)",
        rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("chat={chat_id}; agent={agent_id}"), chrono::Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 用户确认的事实/决定进入个人本体（kind=fact，来源 group_chat，人工确认态）。
/// 只有用户逐条勾选确认的才写入；未经确认的发言永远不进本体。
pub fn confirm_group_facts(
    db: &Connection,
    chat_id: &str,
    facts: &[String],
) -> Result<usize, String> {
    let space: String = db
        .query_row(
            "SELECT space FROM group_chats WHERE id=?1",
            [chat_id],
            |r| r.get(0),
        )
        .map_err(|_| "群聊不存在".to_string())?;
    let mut confirmed = 0usize;
    for fact in facts {
        let fact = fact.trim();
        if fact.is_empty() || fact.chars().count() > 120 {
            continue; // 越界条目诚实跳过，不静默截断冒充确认
        }
        let props = serde_json::json!({
            "source": "group_chat",
            "chat_id": chat_id,
            "space": space,
            "review_status": "confirmed",
            "confidence": 1.0,
        });
        let node_id = Brain::upsert_node(db, "fact", fact, props).map_err(|e| e.to_string())?;
        db.execute(
            "INSERT INTO audit_logs(id,event,detail,risk,created_at) VALUES(?1,'group_chat_fact_confirmed',?2,'L1',?3)",
            rusqlite::params![uuid::Uuid::new_v4().to_string(), format!("chat={chat_id}; node={node_id}; fact={fact}"), chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
        confirmed += 1;
    }
    Ok(confirmed)
}

pub fn get_group_chat(db: &Connection, chat_id: &str) -> Result<serde_json::Value, String> {
    let (goal, space, status, round): (String, String, String, i64) = db
        .query_row(
            "SELECT goal,space,status,round FROM group_chats WHERE id=?1",
            [chat_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|_| "群聊不存在".to_string())?;
    let mut members = db
        .prepare(
            "SELECT m.agent_id,m.status,a.name,a.role_key,a.responsibility,a.provider,a.model
             FROM group_chat_members m JOIN smart_agents a ON a.id=m.agent_id
             WHERE m.chat_id=?1 ORDER BY a.created_at",
        )
        .map_err(|e| e.to_string())?
        .query_map([chat_id], |r| {
            Ok(serde_json::json!({
                "agent_id": r.get::<_, String>(0)?,
                "status": r.get::<_, String>(1)?,
                "name": r.get::<_, String>(2)?,
                "role_key": r.get::<_, String>(3)?,
                "responsibility": r.get::<_, String>(4)?,
                "provider": r.get::<_, String>(5)?,
                "model": r.get::<_, String>(6)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let mut messages = db
        .prepare(
            "SELECT id,round,sender,kind,content,provider,model,sources,created_at FROM group_chat_messages WHERE chat_id=?1 ORDER BY created_at,rowid",
        )
        .map_err(|e| e.to_string())?
        .query_map([chat_id], |r| {
            let sources_raw: String = r.get(7)?;
            let sources: Vec<String> =
                serde_json::from_str(&sources_raw).unwrap_or_default();
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "round": r.get::<_, i64>(1)?,
                "sender": r.get::<_, String>(2)?,
                "kind": r.get::<_, String>(3)?,
                "content": r.get::<_, String>(4)?,
                "provider": r.get::<_, String>(5)?,
                "model": r.get::<_, String>(6)?,
                "sources": sources,
                "created_at": r.get::<_, String>(8)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let delivery: Option<String> = db
        .query_row(
            "SELECT conclusion||'\n'||rationale FROM group_chat_deliveries WHERE chat_id=?1",
            [chat_id],
            |r| r.get(0),
        )
        .ok();
    let last_merge: Option<serde_json::Value> = db
        .query_row(
            "SELECT last_merge FROM group_chats WHERE id=?1",
            [chat_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok());
    Ok(serde_json::json!({
        "id": chat_id,
        "goal": goal,
        "space": space,
        "status": status,
        "round": round,
        "members": members,
        "messages": messages,
        "delivery": delivery,
        "last_merge": last_merge,
    }))
}

pub fn list_group_chats(db: &Connection, space: &str) -> Result<Vec<serde_json::Value>, String> {
    let mut stmt = db
        .prepare("SELECT id,goal,status,round,created_at FROM group_chats WHERE space=?1 ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([space], |r| {
            Ok(serde_json::json!({
                "id": r.get::<_, String>(0)?,
                "goal": r.get::<_, String>(1)?,
                "status": r.get::<_, String>(2)?,
                "round": r.get::<_, i64>(3)?,
                "created_at": r.get::<_, String>(4)?,
            }))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// 记录一次群聊模型调用的路由记账（model_calls：来源/路由/成败）。
pub fn record_group_call(db: &Connection, route: &str, success: bool) {
    let _ = db.execute(
        "INSERT INTO model_calls(id,source,route,success,created_at) VALUES(?1,'group_chat',?2,?3,?4)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            route,
            success as i64,
            chrono::Utc::now().to_rfc3339()
        ],
    );
}

// ── Tauri 命令 ───────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn cmd_save_smart_agent(
    app: AppHandle,
    agent: SmartAgentInput,
    id: Option<String>,
) -> Result<SmartAgent, String> {
    let agent_id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    let (space, _) = current_action_context(&db);
    let space = if agent.space.is_empty() {
        space
    } else {
        agent.space.clone()
    };
    let input = SmartAgentInput { space, ..agent };
    save_smart_agent(&db, &agent_id, &input)?;
    let space = input.space.clone();
    drop(db);
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    list_smart_agents(&db, &space)?
        .into_iter()
        .find(|a| a.id == agent_id)
        .ok_or_else(|| "保存后未找到智能体".into())
}

#[tauri::command]
pub async fn cmd_delete_smart_agent(app: AppHandle, id: String) -> Result<(), String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    delete_smart_agent(&db, &id)
}

#[tauri::command]
pub async fn cmd_list_smart_agents(
    app: AppHandle,
    space: String,
) -> Result<Vec<SmartAgent>, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    list_smart_agents(&db, &space)
}

#[tauri::command]
pub async fn cmd_start_group_chat(
    app: AppHandle,
    goal: String,
    space: String,
    agent_ids: Vec<String>,
) -> Result<String, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    start_group_chat(&db, &goal, &space, &agent_ids)
}

#[tauri::command]
pub async fn cmd_list_group_chats(
    app: AppHandle,
    space: String,
) -> Result<Vec<serde_json::Value>, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    list_group_chats(&db, &space)
}

#[tauri::command]
pub async fn cmd_get_group_chat(
    app: AppHandle,
    chat_id: String,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    get_group_chat(&db, &chat_id)
}

#[tauri::command]
pub async fn cmd_set_group_member_status(
    app: AppHandle,
    chat_id: String,
    agent_id: String,
    status: String,
) -> Result<(), String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    set_member_status(&db, &chat_id, &agent_id, &status)
}

/// 群聊一轮：主持人选人 → 成员按职责发言 → 主持人合并。
/// 每次模型调用走预算闸门 + model_calls 记账；失败的成员发言如实记录失败原因，不计预算。
/// 结构上分三段：取数（锁内）→ 模型调用（锁外，MutexGuard 不跨 await）→ 写回（锁内）。
#[tauri::command]
pub async fn cmd_group_chat_round(
    app: AppHandle,
    chat_id: String,
) -> Result<serde_json::Value, String> {
    struct Member {
        id: String,
        name: String,
        responsibility: String,
        provider: String,
        model: String,
        budget_used: i64,
        budget_calls: Option<i64>,
    }
    let route_of = |provider: &str| -> &'static str {
        if provider.is_empty() || provider == "local" {
            "local"
        } else {
            "cloud"
        }
    };
    // ── 段一：锁内取数 ──
    let (goal, space, current_round, members, history) = {
        let daemon = app.state::<Daemon>();
        let db = daemon.db.lock().unwrap();
        let (goal, space, current_round, status): (String, String, i64, String) = db
            .query_row(
                "SELECT goal,space,round,status FROM group_chats WHERE id=?1",
                [&chat_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|_| "群聊不存在".to_string())?;
        if status != "active" {
            return Err("群聊已结束，不能再推进轮次".into());
        }
        let members: Vec<Member> = db
            .prepare(
                "SELECT a.id,a.name,a.responsibility,a.provider,a.model,a.budget_used,a.budget_calls
                 FROM group_chat_members m JOIN smart_agents a ON a.id=m.agent_id
                 WHERE m.chat_id=?1 AND m.status='active' AND a.disabled=0 ORDER BY a.created_at",
            )
            .map_err(|e| e.to_string())?
            .query_map([&chat_id], |r| {
                Ok(Member {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    responsibility: r.get(2)?,
                    provider: r.get(3)?,
                    model: r.get(4)?,
                    budget_used: r.get(5)?,
                    budget_calls: r.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        if members.len() < 2 {
            return Err("活跃成员不足两个，请先恢复或补充成员".into());
        }
        let history: Vec<(String, String, String)> = db
            .prepare("SELECT sender,kind,content FROM group_chat_messages WHERE chat_id=?1 ORDER BY created_at,rowid")
            .map_err(|e| e.to_string())?
            .query_map([&chat_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        (goal, space, current_round, members, history)
    };

    // ── 段二：锁外模型调用（主持人选人 → 成员发言 → 主持人合并） ──
    let daemon = app.state::<Daemon>();
    let router = daemon.router.lock().await;
    let local_base = router.local_url.clone();
    let transcript = format_transcript(&history, 12);
    let round = current_round + 1;
    let moderator = &members[0];
    let member_lines: Vec<(String, String)> = members
        .iter()
        .skip(1)
        .map(|m| (m.id.clone(), format!("{}（{}）", m.name, m.responsibility)))
        .collect();

    struct RoundCall {
        route: &'static str,
        success: bool,
    }
    // 1) 主持人选人
    let (pick_text, pick_calls) = {
        let pick_history = vec![(
            "user".to_string(),
            moderator_pick_prompt(&goal, &member_lines, &transcript),
        )];
        match router
            .chat_with_named_provider(Some(&moderator.provider), &pick_history)
            .await
        {
            Ok(text) => (
                text,
                vec![RoundCall {
                    route: route_of(&moderator.provider),
                    success: true,
                }],
            ),
            Err(e) => return Err(format!("主持模型调用失败：{e}")),
        }
    };
    let valid_ids: Vec<String> = members.iter().skip(1).map(|m| m.id.clone()).collect();
    let speaker_ids = parse_moderator_speakers(&pick_text, &valid_ids);
    let speakers: Vec<&Member> = members
        .iter()
        .skip(1)
        .filter(|m| speaker_ids.contains(&m.id))
        .collect();
    if speakers.is_empty() {
        // 主持人判定本轮无人相关：仍记录一轮空转，诚实呈现而不是报错
        let daemon = app.state::<Daemon>();
        let db = daemon.db.lock().unwrap();
        append_group_message(
            &db,
            &chat_id,
            round,
            "moderator",
            "decision",
            "【决定】本轮无成员职责相关，等待目标更新。",
            &moderator.provider,
            &moderator.model,
            &[],
        )?;
        db.execute(
            "UPDATE group_chats SET round=?2 WHERE id=?1",
            rusqlite::params![chat_id, round],
        )
        .map_err(|e| e.to_string())?;
        return Ok(serde_json::json!({"round": round, "advanced": false}));
    }

    // 2) 成员发言（收集结果，写回推迟到段三）
    let last_decision = history
        .iter()
        .rev()
        .find(|(_, kind, _)| kind == "decision")
        .map(|(_, _, c)| c.clone())
        .unwrap_or_else(|| "（首轮，尚无决定）".into());
    struct Statement {
        agent_id: String,
        kind: &'static str,
        content: String,
        provider: String,
        model: String,
        call: Option<RoundCall>,
        budget_hit: bool,
        /// 发言实际引用的资料路径（【资料N】解析结果，如实披露；未引用为空）。
        sources: Vec<String>,
    }
    let mut statements: Vec<Statement> = vec![];
    for member in &speakers {
        if budget_gate(member.budget_used, member.budget_calls).is_err() {
            statements.push(Statement {
                agent_id: member.id.clone(),
                kind: "failed",
                content: "预算已用尽，本轮跳过发言".into(),
                provider: member.provider.clone(),
                model: member.model.clone(),
                call: None,
                budget_hit: false,
                sources: vec![],
            });
            continue;
        }
        // 本机资料检索：按群聊目标与成员职责查语义索引，取前 5 份节选供引用。
        // 本机 AI 不可用 / 无索引时诚实降级为空（发言不引用资料，不冒充有据）。
        let materials: Vec<(usize, String, String)> = match crate::semantic::embed(
            &local_base,
            &format!("{}\n{}", goal, member.responsibility),
        )
        .await
        {
            Ok(vec) if vec.len() >= 8 => {
                let daemon = app.state::<Daemon>();
                let db = daemon.db.lock().unwrap();
                let hits = search_with_vector(&db, &vec, &space).unwrap_or_default();
                build_materials(&hits, 5)
            }
            _ => Vec::new(),
        };
        let offered = materials.len();
        let own_last = history
            .iter()
            .rev()
            .find(|(s, k, _)| s == &member.id && k == "statement")
            .map(|(_, _, c)| c.clone());
        let prompt = vec![(
            "user".to_string(),
            speaker_prompt(
                &member.name,
                &member.responsibility,
                &goal,
                &last_decision,
                own_last.as_deref(),
                &materials,
            ),
        )];
        match router
            .chat_with_named_provider(Some(&member.provider), &prompt)
            .await
        {
            Ok(text) if !text.trim().is_empty() => {
                let cited = parse_cited_materials(text.trim(), offered);
                let sources = cited
                    .iter()
                    .filter_map(|n| {
                        materials
                            .iter()
                            .find(|(idx, _, _)| idx == n)
                            .map(|(_, path, _)| path.clone())
                    })
                    .collect();
                statements.push(Statement {
                    agent_id: member.id.clone(),
                    kind: "statement",
                    content: text.trim().to_string(),
                    provider: member.provider.clone(),
                    model: member.model.clone(),
                    call: Some(RoundCall {
                        route: route_of(&member.provider),
                        success: true,
                    }),
                    budget_hit: true,
                    sources,
                });
            }
            Ok(_) => statements.push(Statement {
                agent_id: member.id.clone(),
                kind: "failed",
                content: "模型返回空内容".into(),
                provider: member.provider.clone(),
                model: member.model.clone(),
                call: Some(RoundCall {
                    route: route_of(&member.provider),
                    success: false,
                }),
                budget_hit: false,
                sources: vec![],
            }),
            Err(e) => statements.push(Statement {
                agent_id: member.id.clone(),
                kind: "failed",
                content: e,
                provider: member.provider.clone(),
                model: member.model.clone(),
                call: Some(RoundCall {
                    route: route_of(&member.provider),
                    success: false,
                }),
                budget_hit: false,
                sources: vec![],
            }),
        }
    }

    // 3) 主持人合并
    let round_statements: Vec<(String, String)> = statements
        .iter()
        .filter(|s| s.kind == "statement")
        .map(|s| {
            let name = members
                .iter()
                .find(|m| m.id == s.agent_id)
                .map(|m| m.name.clone())
                .unwrap_or_else(|| s.agent_id.clone());
            (name, s.content.clone())
        })
        .collect();
    let mut moderator_call: Option<RoundCall> = None;
    let mut parsed_merge: Option<ModeratorMerge> = None;
    let decision_text = if round_statements.is_empty() {
        "【决定】本轮全部成员调用失败或跳过，请检查模型配置与预算。".to_string()
    } else {
        let merge_prompt = vec![(
            "user".to_string(),
            moderator_merge_prompt(&goal, &round_statements),
        )];
        match router
            .chat_with_named_provider(Some(&moderator.provider), &merge_prompt)
            .await
        {
            Ok(text) => {
                moderator_call = Some(RoundCall {
                    route: route_of(&moderator.provider),
                    success: true,
                });
                let merge = parse_moderator_merge(&text);
                let rendered = format_merge(&merge);
                parsed_merge = Some(merge);
                rendered
            }
            Err(e) => {
                moderator_call = Some(RoundCall {
                    route: route_of(&moderator.provider),
                    success: false,
                });
                format!("主持人合并调用失败：{e}；本轮发言保留待重试。")
            }
        }
    };

    // ── 段三：锁内写回 ──
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    for call in pick_calls
        .iter()
        .chain(moderator_call.iter())
        .chain(statements.iter().filter_map(|s| s.call.as_ref()))
    {
        record_group_call(&db, call.route, call.success);
    }
    append_group_message(
        &db,
        &chat_id,
        round,
        "moderator",
        "decision",
        &decision_text,
        &moderator.provider,
        &moderator.model,
        &[],
    )?;
    if let Some(merge) = &parsed_merge {
        store_merge(&db, &chat_id, merge)?;
    }
    for s in &statements {
        append_group_message(
            &db,
            &chat_id,
            round,
            &s.agent_id,
            s.kind,
            &s.content,
            &s.provider,
            &s.model,
            &s.sources,
        )?;
        if s.budget_hit {
            db.execute(
                "UPDATE smart_agents SET budget_used=budget_used+1 WHERE id=?1",
                rusqlite::params![s.agent_id],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    db.execute(
        "UPDATE group_chats SET round=?2 WHERE id=?1",
        rusqlite::params![chat_id, round],
    )
    .map_err(|e| e.to_string())?;
    drop(db);
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    get_group_chat(&db, &chat_id)
}

/// 结束群聊：主持人生成统一交付记录（结论/理由/分歧/产物），状态置 ended。
/// 三段式：取数（锁内）→ 生成（锁外）→ 写回（锁内）。
#[tauri::command]
pub async fn cmd_end_group_chat(
    app: AppHandle,
    chat_id: String,
) -> Result<serde_json::Value, String> {
    // ── 段一：锁内取数 ──
    let (goal, status, provider, transcript) = {
        let daemon = app.state::<Daemon>();
        let db = daemon.db.lock().unwrap();
        let (goal, status): (String, String) = db
            .query_row(
                "SELECT goal,status FROM group_chats WHERE id=?1",
                [&chat_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .map_err(|_| "群聊不存在".to_string())?;
        // 主持人 = 最早登记的活跃成员；无活跃成员时用本机模型
        let provider = db
            .query_row(
                "SELECT a.provider FROM group_chat_members m JOIN smart_agents a ON a.id=m.agent_id
                 WHERE m.chat_id=?1 AND m.status='active' AND a.disabled=0 ORDER BY a.created_at LIMIT 1",
                [&chat_id],
                |r| r.get::<_, String>(0),
            )
            .unwrap_or_default();
        let history: Vec<(String, String, String)> = db
            .prepare("SELECT sender,kind,content FROM group_chat_messages WHERE chat_id=?1 ORDER BY created_at,rowid")
            .map_err(|e| e.to_string())?
            .query_map([&chat_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        (goal, status, provider, format_transcript(&history, 20))
    };
    if status == "ended" {
        return Err("群聊已结束".into());
    }

    // ── 段二：锁外生成交付记录 ──
    let daemon = app.state::<Daemon>();
    let router = daemon.router.lock().await;
    let route = if provider.is_empty() || provider == "local" {
        "local"
    } else {
        "cloud"
    };
    let (conclusion, rationale, unresolved, artifacts, call_success) = match router
        .chat_with_named_provider(
            Some(&provider),
            &[("user".to_string(), delivery_prompt(&goal, &transcript))],
        )
        .await
    {
        Ok(text) => {
            let v = serde_json::from_str::<serde_json::Value>(extract_json(&text)).ok();
            let get = |k: &str| -> String {
                v.as_ref()
                    .and_then(|v| v.get(k))
                    .and_then(|x| x.as_str())
                    .unwrap_or_default()
                    .to_string()
            };
            let conclusion = get("conclusion");
            if conclusion.trim().is_empty() {
                (
                    text.trim().to_string(),
                    String::new(),
                    String::new(),
                    String::new(),
                    true,
                )
            } else {
                (
                    conclusion,
                    get("rationale"),
                    get("unresolved"),
                    get("artifacts"),
                    true,
                )
            }
        }
        Err(e) => (
            String::new(),
            String::new(),
            String::new(),
            format!("交付记录生成失败：{e}"),
            false,
        ),
    };

    // ── 段三：锁内写回 ──
    let db_guard = daemon.db.lock().unwrap();
    record_group_call(&db_guard, route, call_success);
    db_guard
        .execute(
            "INSERT INTO group_chat_deliveries(chat_id,conclusion,rationale,unresolved,artifacts,created_at) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(chat_id) DO UPDATE SET conclusion=?2,rationale=?3,unresolved=?4,artifacts=?5",
            rusqlite::params![chat_id, conclusion, rationale, unresolved, artifacts, chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    db_guard
        .execute(
            "UPDATE group_chats SET status='ended',ended_at=?2 WHERE id=?1",
            rusqlite::params![chat_id, chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    get_group_chat(&db_guard, &chat_id)
}

/// 人工接管发言：用户以本人身份参与群聊（哲学⑧的接管入口，发言如实进记录）。
#[tauri::command]
pub async fn cmd_post_group_user_message(
    app: AppHandle,
    chat_id: String,
    content: String,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    post_user_message(&db, &chat_id, &content)?;
    get_group_chat(&db, &chat_id)
}

/// 移出群聊成员（发言记录保留，活跃成员不足时推进轮次诚实报错）。
#[tauri::command]
pub async fn cmd_remove_group_member(
    app: AppHandle,
    chat_id: String,
    agent_id: String,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    remove_member(&db, &chat_id, &agent_id)?;
    get_group_chat(&db, &chat_id)
}

/// 添加（或重新拉回）群聊成员：同空间、未停用。
#[tauri::command]
pub async fn cmd_add_group_member(
    app: AppHandle,
    chat_id: String,
    agent_id: String,
) -> Result<serde_json::Value, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    let space: String = db
        .query_row(
            "SELECT space FROM group_chats WHERE id=?1",
            [&chat_id],
            |r| r.get(0),
        )
        .map_err(|_| "群聊不存在".to_string())?;
    add_member(&db, &chat_id, &agent_id, &space)?;
    get_group_chat(&db, &chat_id)
}

/// 用户逐条勾选确认的事实/决定进入个人本体；返回确认条数。
#[tauri::command]
pub async fn cmd_confirm_group_facts(
    app: AppHandle,
    chat_id: String,
    facts: Vec<String>,
) -> Result<usize, String> {
    let daemon = app.state::<Daemon>();
    let db = daemon.db.lock().unwrap();
    confirm_group_facts(&db, &chat_id, &facts)
}

// ── 测试 ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn schema(db: &Connection) {
        db.execute_batch(
            "CREATE TABLE smart_agents (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, role_key TEXT NOT NULL,
                responsibility TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '',
                model TEXT NOT NULL DEFAULT '', space TEXT NOT NULL DEFAULT 'work',
                permission_tier TEXT NOT NULL DEFAULT 'read_only',
                budget_calls INTEGER, budget_used INTEGER NOT NULL DEFAULT 0,
                disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
             CREATE TABLE group_chats (id TEXT PRIMARY KEY, goal TEXT NOT NULL,
                space TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
                round INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
                last_merge TEXT);
             CREATE TABLE group_chat_members (chat_id TEXT NOT NULL, agent_id TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active', PRIMARY KEY(chat_id, agent_id));
             CREATE TABLE group_chat_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL,
                round INTEGER NOT NULL, sender TEXT NOT NULL, kind TEXT NOT NULL,
                content TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '',
                model TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
             CREATE TABLE group_chat_deliveries (chat_id TEXT PRIMARY KEY,
                conclusion TEXT NOT NULL, rationale TEXT NOT NULL, unresolved TEXT NOT NULL,
                artifacts TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE model_calls (id TEXT PRIMARY KEY, source TEXT NOT NULL,
                route TEXT NOT NULL, success INTEGER NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE audit_logs (id TEXT PRIMARY KEY, event TEXT NOT NULL,
                detail TEXT NOT NULL, risk TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE ontology_nodes (id TEXT PRIMARY KEY, kind TEXT NOT NULL,
                label TEXT NOT NULL, props TEXT NOT NULL, space TEXT NOT NULL DEFAULT 'work',
                ts TEXT NOT NULL);",
        )
        .unwrap();
    }

    fn agent(db: &Connection, id: &str, name: &str) {
        save_smart_agent(
            db,
            id,
            &SmartAgentInput {
                name: name.into(),
                role_key: "research".into(),
                responsibility: format!("{name}的职责"),
                provider: String::new(),
                model: String::new(),
                space: "work".into(),
                permission_tier: "read_only".into(),
                budget_calls: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn budget_gate_blocks_exhausted_and_allows_unlimited() {
        assert!(budget_gate(3, Some(3)).unwrap_err().contains("预算已用尽"));
        assert!(budget_gate(2, Some(3)).is_ok());
        assert!(budget_gate(999, None).is_ok());
    }

    #[test]
    fn moderator_speaker_parse_tolerates_fences_and_bounds() {
        let valid = vec!["a".to_string(), "b".to_string(), "c".to_string()];
        assert_eq!(
            parse_moderator_speakers("```json\n{\"speakers\":[\"a\",\"c\"]}\n```", &valid),
            vec!["a".to_string(), "c".to_string()]
        );
        // 越界 id 被过滤；过滤后为空回退全体
        assert_eq!(
            parse_moderator_speakers("{\"speakers\":[\"ghost\"]}", &valid),
            valid
        );
        // 非 JSON 回退全体（诚实降级，不丢轮次）
        assert_eq!(
            parse_moderator_speakers("我觉得大家都可以发言", &valid),
            valid
        );
    }

    #[test]
    fn moderator_merge_parse_falls_back_to_raw_decision() {
        let ok = parse_moderator_merge(
            "前缀{\"facts\":[\"已确认 A\"],\"disagreements\":[],\"decision\":\"采用方案一\",\"assignments\":[{\"agent\":\"a\",\"task\":\"整理材料\"}]}",
        );
        assert_eq!(ok.decision, "采用方案一");
        assert_eq!(ok.facts, vec!["已确认 A"]);
        assert_eq!(ok.assignments.len(), 1);
        // 解析失败：原文整体作决定，不自报结构
        let bad = parse_moderator_merge("没有 JSON 的回复");
        assert_eq!(bad.decision, "没有 JSON 的回复");
        assert!(bad.assignments.is_empty());
        let rendered = format_merge(&ok);
        assert!(rendered.contains("【事实】已确认 A"));
        assert!(rendered.contains("【决定】采用方案一"));
        assert!(rendered.contains("【分工】a→整理材料"));
    }

    #[test]
    fn group_chat_lifecycle_records_members_and_messages() {
        let db = Connection::open_in_memory().unwrap();
        schema(&db);
        agent(&db, "a1", "研究");
        agent(&db, "a2", "写作");
        let chat =
            start_group_chat(&db, "整理产品发布材料", "work", &["a1".into(), "a2".into()]).unwrap();
        // 少于两个成员拒绝建群
        assert!(start_group_chat(&db, "x", "work", &["a1".into()]).is_err());
        // 未知成员拒绝
        assert!(start_group_chat(&db, "x", "work", &["a1".into(), "ghost".into()]).is_err());
        // 成员暂停/恢复/移出
        set_member_status(&db, &chat, "a2", "paused").unwrap();
        assert!(set_member_status(&db, &chat, "a2", "bogus").is_err());
        set_member_status(&db, &chat, "a2", "active").unwrap();
        // 发言与查看
        append_group_message(
            &db,
            &chat,
            1,
            "a1",
            "statement",
            "材料在 /docs",
            "",
            "",
            &[],
        )
        .unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        assert_eq!(view["messages"].as_array().unwrap().len(), 1);
        assert_eq!(view["members"].as_array().unwrap().len(), 2);
        // 删除智能体连带移出群聊
        delete_smart_agent(&db, "a2").unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        assert_eq!(view["members"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn transcript_is_bounded() {
        let msgs: Vec<(String, String, String)> = (0..30)
            .map(|i| (format!("s{i}"), "statement".into(), format!("c{i}")))
            .collect();
        let text = format_transcript(&msgs, 12);
        assert!(text.contains("c29"));
        assert!(!text.contains("c17"));
        assert_eq!(text.lines().count(), 12);
    }

    #[test]
    fn build_materials_truncates_and_numbers() {
        let hits = (0..7)
            .map(|i| SemanticHit {
                path: format!("/d/f{i}.txt"),
                score: 0.9,
                excerpt: "x".repeat(300),
            })
            .collect::<Vec<_>>();
        let m = build_materials(&hits, 5);
        assert_eq!(m.len(), 5);
        assert_eq!(m[0].0, 1);
        assert_eq!(m[4].0, 5);
        assert_eq!(m[0].2.chars().count(), 160);
        assert!(build_materials(&[], 5).is_empty());
    }

    #[test]
    fn parse_cited_materials_is_tolerant_and_bounded() {
        assert_eq!(
            parse_cited_materials("引用了【资料2】和[1]。", 5),
            vec![1, 2]
        );
        assert_eq!(parse_cited_materials("见资料3", 5), vec![3]);
        assert!(parse_cited_materials("没有引用", 5).is_empty());
        assert!(parse_cited_materials("【资料9】越界不收录", 5).is_empty());
        assert!(parse_cited_materials("【资料1】", 0).is_empty());
        assert_eq!(parse_cited_materials("重复【资料1】【资料1】", 5), vec![1]);
    }

    #[test]
    fn speaker_prompt_includes_materials_and_boundaries() {
        let with = speaker_prompt("n", "r", "g", "d", None, &[(1, "/p".into(), "摘".into())]);
        assert!(with.contains("【资料1】/p"));
        assert!(with.contains("标注【资料N】"));
        let without = speaker_prompt("n", "r", "g", "d", None, &[]);
        assert!(without.contains("没有可引用的本机资料节选"));
    }

    #[test]
    fn user_takeover_message_is_recorded_and_audited() {
        let db = Connection::open_in_memory().unwrap();
        schema(&db);
        agent(&db, "a1", "研究");
        agent(&db, "a2", "写作");
        let chat = start_group_chat(&db, "目标", "work", &["a1".into(), "a2".into()]).unwrap();
        post_user_message(&db, &chat, "补充背景：deadline 提前到周五。").unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        let last = &view["messages"].as_array().unwrap().last().unwrap();
        assert_eq!(last["sender"], "user");
        assert_eq!(last["kind"], "statement");
        assert!(last["content"].as_str().unwrap().contains("deadline"));
        let audits: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event='group_chat_user_takeover'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(audits, 1);
        assert!(post_user_message(&db, &chat, "   ").is_err());
        assert!(post_user_message(&db, "ghost", "x").is_err());
    }

    #[test]
    fn member_remove_and_readd_are_audited() {
        let db = Connection::open_in_memory().unwrap();
        schema(&db);
        agent(&db, "a1", "研究");
        agent(&db, "a2", "写作");
        agent(&db, "a3", "日程");
        let chat = start_group_chat(&db, "目标", "work", &["a1".into(), "a2".into()]).unwrap();
        remove_member(&db, &chat, "a2").unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        let member = view["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["agent_id"] == "a2")
            .unwrap();
        assert_eq!(member["status"], "removed");
        add_member(&db, &chat, "a2", "work").unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        let member = view["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["agent_id"] == "a2")
            .unwrap();
        assert_eq!(member["status"], "active");
        // 重新拉回回写 active；移出+拉回均有审计
        let audits: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event LIKE 'group_chat_member_%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(audits, 2);
        assert!(add_member(&db, &chat, "ghost", "work").is_err());
        assert!(remove_member(&db, &chat, "a3").is_err());
    }

    #[test]
    fn confirmed_facts_enter_ontology_only_as_confirmed() {
        let db = Connection::open_in_memory().unwrap();
        schema(&db);
        let chat = {
            agent(&db, "a1", "研究");
            agent(&db, "a2", "写作");
            let chat = start_group_chat(&db, "目标", "work", &["a1".into(), "a2".into()]).unwrap();
            // 测试辅助固定 work 空间；直接把群聊搬到 life 验证空间跟随
            db.execute("UPDATE group_chats SET space='life' WHERE id=?1", [&chat])
                .unwrap();
            chat
        };
        let n = confirm_group_facts(
            &db,
            &chat,
            &[
                "发布会定在 12 月 20 日".into(),
                "   ".into(),
                (0..150).map(|_| "长").collect::<String>(),
            ],
        )
        .unwrap();
        assert_eq!(n, 1); // 空白与超长条目诚实跳过
        let (props, space): (String, String) = db
            .query_row(
                "SELECT props,space FROM ontology_nodes WHERE kind='fact'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let props: serde_json::Value = serde_json::from_str(&props).unwrap();
        assert_eq!(props["review_status"], "confirmed");
        assert_eq!(props["source"], "group_chat");
        assert_eq!(space, "life");
        let audits: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM audit_logs WHERE event='group_chat_fact_confirmed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(audits, 1);
    }

    #[test]
    fn stored_merge_is_returned_by_get_group_chat() {
        let db = Connection::open_in_memory().unwrap();
        schema(&db);
        let chat = {
            agent(&db, "a1", "研究");
            agent(&db, "a2", "写作");
            start_group_chat(&db, "目标", "work", &["a1".into(), "a2".into()]).unwrap()
        };
        let merge = ModeratorMerge {
            facts: vec!["事实A".into()],
            disagreements: vec![],
            decision: "采纳方案一".into(),
            assignments: vec![Assignment {
                agent: "a1".into(),
                task: "写初稿".into(),
            }],
        };
        store_merge(&db, &chat, &merge).unwrap();
        let view = get_group_chat(&db, &chat).unwrap();
        assert_eq!(view["last_merge"]["decision"], "采纳方案一");
        assert_eq!(
            view["last_merge"]["assignments"].as_array().unwrap().len(),
            1
        );
    }
}
