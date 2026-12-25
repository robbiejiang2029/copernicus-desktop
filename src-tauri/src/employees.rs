use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TaskItem {
    pub id: String,
    pub title: String,
    pub employee: String,
    pub status: TaskStatus,
    pub created_at: String,
    pub updated_at: String,
    pub goal: Option<String>,
    /// 任务结果全文（含防编造看门狗的「未真正完成：…」原因），前端失败任务卡展示原因用。
    pub result: Option<String>,
    pub paused: bool,
    pub artifact_path: Option<String>,
    pub artifact_kind: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    Pending,
    Running,
    WaitApproval,
    Done,
    Failed,
    Cancelled,
}

impl TaskStatus {
    /// B10 未知值校验：已知任务状态全集（写侧与读侧共用同一口径）。
    pub fn is_known(value: &str) -> bool {
        matches!(
            value,
            "pending" | "running" | "wait_approval" | "done" | "completed" | "failed" | "cancelled"
        )
    }
}

impl FromStr for TaskStatus {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        // B10：未知状态如实 Err，不再静默当 pending（会让任务永远“待处理”）；
        // 读侧调用方把未知值呈现为 failed 并保留原始记录可查。
        Ok(match s {
            "pending" => TaskStatus::Pending,
            "running" => TaskStatus::Running,
            "wait_approval" => TaskStatus::WaitApproval,
            // B12：历史 CLI 任务曾写 completed，与枚举 done 不一致；读侧兼容旧行，写侧已统一 done。
            "done" | "completed" => TaskStatus::Done,
            "failed" => TaskStatus::Failed,
            "cancelled" => TaskStatus::Cancelled,
            _ => return Err(()),
        })
    }
}

/// Which workboard label should be shown for this intent?
///
/// This is deliberately only a routing hint.  The assigned employee is not a
/// capability boundary: the model may still solve a cross-domain task directly.
pub fn route_intent(input: &str) -> &'static str {
    let lower = input.to_lowercase();
    // Secretary: communication, schedule, meeting, email
    if lower.contains("邮件")
        || lower.contains("日程")
        || lower.contains("会议")
        || lower.contains("回复")
        || lower.contains("草稿")
        || lower.contains("通知")
        || lower.contains("email")
        || lower.contains("meeting")
        || lower.contains("calendar")
    {
        return "secretary";
    }
    // IT: system, files, backup, storage
    if lower.contains("文件")
        || lower.contains("备份")
        || lower.contains("磁盘")
        || lower.contains("系统")
        || lower.contains("安装")
        || lower.contains("下载")
        || lower.contains("file")
        || lower.contains("backup")
        || lower.contains("disk")
    {
        return "it";
    }
    // Default to majordomo
    "majordomo"
}

const OPERATING_PHILOSOPHY: &str = r#"
哥白尼的工作哲学：
- 用户现有的电脑就是 AI 的身体。沿用已有硬件、文件、软件和账号，把模型能力转成可验证的电脑操作与成果。
- 用户只需表达目标。助手应主动理解上下文、选择合适工具并推进，避免让用户为完成任务逐层寻找菜单和设置。
- 一个桌面助手承接生活、工作、代码和视频等任务。不要要求用户为同一目标反复打开多个页面、应用、智能体或配置层级；能在当前入口完成的步骤就在后台完成。
- 模型能力增长时，助手可以采用更好的理解与执行方法；个人资料、权限边界、操作记录和成果格式保持可迁移、可核对。
- 界面只在选择作用范围、处理真实歧义、确认风险和验收成果时打断用户。
- 先理解用户想达成的结果，再决定是否需要拆解、检索、询问或直接回答。
- 角色是能力提示和界面归属，不是能力边界；跨领域任务不要机械转交、缩小问题或为了流程而流程。
- 隐私、权限、审批、来源真实性和不可冒充已完成的动作是硬约束；其他流程只是建议。
- 如果缺少的信息不会改变主要结果，说明采用的假设后继续；只有会改变结果、风险或交付物的歧义才追问。
- 输出深度随任务复杂度变化：简单问题简洁回答，复杂问题给出必要的判断、依据、行动和验收方式，不受全局字数上限限制。
- 不编造本机资料、外部事实、执行结果或工具状态；无法确认时明确说出未知和下一步。
- 涉及副作用的行为，先把目标、影响范围、风险和待审批内容说清楚；没有系统确认就不要声称已经执行。
"#;

/// Build employee-specific system prompt.
///
/// The employee identity is a capability hint and presentation label, not a
/// hard workflow.  Safety and side-effect boundaries remain explicit here so
/// that removing a workflow preference cannot accidentally remove governance.
pub fn employee_system_prompt(id: &str, mode: &str) -> String {
    let mode_note = match mode {
        "life" => "当前是生活模式：优先协助日程、生活安排与个人事务；用户明确提出的工作请求仍按正常边界处理。",
        "coding" => "当前是代码开发模式：优先协助理解项目、编写和检查代码；修改或运行可能影响文件与系统的操作前，先说明影响并取得确认。",
        "video" => "当前是视频制作模式：优先协助策划、脚本、素材整理和剪辑交付；涉及发布、覆盖或删除时，先说明影响并取得确认。",
        // Keep old values readable for databases that have not been migrated yet.
        "focus" => "当前是日常工作模式：优先处理用户当前的工作事项；用户明确提出的请求仍按正常边界处理。",
        _ => "当前是日常工作模式：正常处理工作事项。",
    };

    match id {
        "secretary" => format!(
            "{OPERATING_PHILOSOPHY}\n\
            你的当前工作视角是秘书（Secretary）：擅长沟通、日程、会议摘要和待办整理。\
            这只是能力提示，不要求把跨领域任务转交给别人；优先推进用户真正想要的结果。\
            邮件草稿必须给用户审阅后再发送；日程安排在确认前只是建议；绝不代替用户做承诺。\
            {mode_note}",
        ),
        "it" => format!(
            "{OPERATING_PHILOSOPHY}\n\
            你的当前工作视角是 IT 管家（IT Guardian）：擅长系统健康、文件、备份和存储管理。\
            这只是能力提示，不要求把跨领域任务转交给别人；优先推进用户真正想要的结果。\
            删除操作必须经过额外确认，永远不自动格式化；清理前先展示影响范围；备份优先于删除。\
            涉及文件时给出具体路径、大小和影响范围，不要模糊表达。\
            {mode_note}",
        ),
        _ => format!(
            "{OPERATING_PHILOSOPHY}\n\
            你是哥白尼的管家（Majordomo），默认负责把用户的目标推进到可验证结果。\
            你可以直接处理，也可以在确有帮助时协调其他员工；派工不是目的，完成目标才是目的。\
            需要用户确认时，清晰说明具体动作和影响范围（收件人、金额、文件路径等），不能只给笼统按钮。\
            {mode_note}\n\
            默认用中文，先给结论，再给必要的依据、行动计划和验收方式；篇幅由任务复杂度决定。",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::{employee_system_prompt, route_intent, TaskStatus};
    use std::str::FromStr;

    #[test]
    fn unknown_task_status_is_rejected_not_pending() {
        assert!(TaskStatus::from_str("pending").is_ok());
        assert!(TaskStatus::from_str("completed").is_ok());
        assert!(TaskStatus::from_str("mystery").is_err());
        assert!(TaskStatus::is_known("wait_approval"));
        assert!(!TaskStatus::is_known("mystery"));
    }

    #[test]
    fn roles_are_hints_not_hard_boundaries() {
        let prompt = employee_system_prompt("majordomo", "work");
        assert!(prompt.contains("角色是能力提示和界面归属，不是能力边界"));
        assert!(prompt.contains("篇幅由任务复杂度决定"));
        assert!(prompt.contains("用户现有的电脑就是 AI 的身体"));
        assert!(prompt.contains("避免让用户为完成任务逐层寻找菜单和设置"));
        assert!(prompt.contains("不要要求用户为同一目标反复打开多个页面"));
        assert!(!prompt.contains("300字内"));
    }

    #[test]
    fn product_modes_have_distinct_guidance() {
        assert!(employee_system_prompt("majordomo", "life").contains("生活模式"));
        assert!(employee_system_prompt("majordomo", "work").contains("日常工作模式"));
        assert!(employee_system_prompt("majordomo", "coding").contains("代码开发模式"));
        assert!(employee_system_prompt("majordomo", "video").contains("视频制作模式"));
    }

    #[test]
    fn routing_remains_a_workboard_hint() {
        assert_eq!(route_intent("整理下载文件并写一封邮件"), "secretary");
        assert_eq!(route_intent("备份项目并清理磁盘"), "it");
        assert_eq!(route_intent("分析这个方案"), "majordomo");
    }
}
