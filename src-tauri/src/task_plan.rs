//! 派活多步最小版（Issue #10 / A10）：计划拆解、多步执行、产物文件、验证回链。
//!
//! 本模块只放纯函数：把模型给出的计划文本解析成可执行步骤（解析失败用
//! 确定性兜底拆解，绝不因计划格式问题让任务无声失败）、组装产物 Markdown、
//! 生成产物文件名。真实执行（逐步骤模型调用、暂停/停止闸门、落文件、
//! attach/verification 回链）在 daemon.rs 的 spawn_task_execution。

/// 计划步骤数上下限：太少不算拆解，太多傻瓜用户看不懂也烧调用。
pub const MIN_PLAN_STEPS: usize = 2;
pub const MAX_PLAN_STEPS: usize = 6;
/// 单步标题长度上限（字符），超长截断而不是整步丢弃。
const MAX_STEP_CHARS: usize = 120;

/// 让模型拆计划的提示词。要求只输出编号列表，便于确定性解析；
/// 解析器同时兼容 JSON 数组与普通逐行文本，不把格式当硬门槛。
pub fn plan_prompt(goal: &str) -> String {
    format!(
        "把下面这个目标拆成 {MIN_PLAN_STEPS} 到 {MAX_PLAN_STEPS} 个可依次执行的步骤。\
         只输出编号列表，每行一步，不要解释、不要标题。\n目标：{goal}"
    )
}

/// 解析模型计划文本：兼容 JSON 字符串数组、编号/项目符号逐行列表。
/// 返回 None 表示不可用（步骤太少或为空），调用方走兜底拆解。
pub fn parse_plan(raw: &str) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    // JSON 数组形式：["步骤一","步骤二"]
    if let Some(start) = trimmed.find('[') {
        if let Some(end) = trimmed.rfind(']') {
            if end > start {
                if let Ok(values) = serde_json::from_str::<Vec<String>>(&trimmed[start..=end]) {
                    let steps = clean_steps(values);
                    if steps.len() >= MIN_PLAN_STEPS {
                        return Some(steps);
                    }
                }
            }
        }
    }
    let steps = clean_steps(
        trimmed
            .lines()
            .map(|line| strip_list_marker(line).to_string())
            .collect(),
    );
    if steps.len() >= MIN_PLAN_STEPS {
        Some(steps)
    } else {
        None
    }
}

fn strip_list_marker(line: &str) -> &str {
    let line = line.trim();
    let line = line
        .strip_prefix("- ")
        .or_else(|| line.strip_prefix("* "))
        .or_else(|| line.strip_prefix("• "))
        .unwrap_or(line);
    // 编号前缀：1. / 1、 / 1) / （1）
    let digits: usize = line.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 {
        let rest = &line[digits..];
        for sep in [".", "、", ")", "）", ":"] {
            if let Some(after) = rest.strip_prefix(sep) {
                return after.trim();
            }
        }
    }
    line.trim()
}

fn clean_steps(values: Vec<String>) -> Vec<String> {
    let mut steps: Vec<String> = Vec::new();
    for value in values {
        let step: String = value
            .trim()
            .trim_matches('"')
            .chars()
            .take(MAX_STEP_CHARS)
            .collect();
        let step = step.trim().to_string();
        if step.is_empty() || steps.contains(&step) {
            continue;
        }
        steps.push(step);
        if steps.len() >= MAX_PLAN_STEPS {
            break;
        }
    }
    steps
}

/// 确定性兜底拆解：模型不可用或计划解析失败时仍能多步执行，
/// 步骤如实标注是系统拆的，不冒充模型计划。
pub fn fallback_steps(goal: &str) -> Vec<String> {
    let goal = goal.trim();
    vec![
        format!("理清目标与已有资料：{goal}"),
        "逐项完成目标要求的主要内容".to_string(),
        "检查结果是否完整、可用，并整理成最终成果".to_string(),
    ]
}

/// 单步执行提示词：带目标、计划全貌与已完成步骤产出，保证多步是接力
/// 而不是每步从零开始；明确本步只做本步、不冒充整体完成。
pub fn step_prompt(
    goal: &str,
    steps: &[String],
    index: usize,
    previous: &[(String, String)],
) -> String {
    let plan = steps
        .iter()
        .enumerate()
        .map(|(i, step)| format!("{}. {}", i + 1, step))
        .collect::<Vec<_>>()
        .join("\n");
    let done = if previous.is_empty() {
        "（暂无）".to_string()
    } else {
        previous
            .iter()
            .enumerate()
            .map(|(i, (step, output))| format!("第{}步「{step}」产出：\n{output}", i + 1))
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    format!(
        "目标：{goal}\n计划：\n{plan}\n\n已完成步骤产出：\n{done}\n\n\
         现在只执行第 {} 步「{}」。直接给出这一步的实际产出，不要复述计划，\
         不要声称整个目标已经完成；没有真实依据时如实说明未知。",
        index + 1,
        steps[index]
    )
}

/// 组装产物 Markdown：目标、计划、每步产出、验证说明一处可核对。
/// 产物是真实文件，用户可打开、可修改；内容来自真实步骤产出，不编造。
pub fn compose_artifact(
    goal: &str,
    steps: &[String],
    outputs: &[(String, String)],
    created_at: &str,
) -> String {
    let mut text = format!("# 任务成果\n\n- 目标：{goal}\n- 生成时间：{created_at}\n\n## 计划\n");
    for (i, step) in steps.iter().enumerate() {
        text.push_str(&format!("{}. {step}\n", i + 1));
    }
    text.push_str("\n## 执行产出\n");
    for (i, (step, output)) in outputs.iter().enumerate() {
        text.push_str(&format!(
            "\n### 第{}步：{step}\n\n{}\n",
            i + 1,
            output.trim()
        ));
    }
    text
}

/// 产物文件名：任务 id 保证唯一，目标摘要便于用户在文件夹里认出。
/// 只保留安全字符，避免路径注入与 Windows 非法文件名字符。
pub fn artifact_filename(task_id: &str, goal: &str) -> String {
    let slug: String = goal
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    let short_id: String = task_id.chars().take(8).collect();
    if slug.is_empty() {
        format!("任务成果-{short_id}.md")
    } else {
        format!("{slug}-{short_id}.md")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_numbered_and_bulleted_plans() {
        let steps = parse_plan("1. 收集资料\n2、整理要点\n3) 写成报告").unwrap();
        assert_eq!(steps, vec!["收集资料", "整理要点", "写成报告"]);
        let steps = parse_plan("- 甲\n* 乙").unwrap();
        assert_eq!(steps.len(), 2);
    }

    #[test]
    fn parses_json_array_plan_with_prose_around_it() {
        let steps = parse_plan("计划如下：[\"先查资料\", \"再写结论\"] 完毕").unwrap();
        assert_eq!(steps, vec!["先查资料", "再写结论"]);
    }

    #[test]
    fn rejects_too_few_or_empty_steps_and_caps_count() {
        assert!(parse_plan("只有一步").is_none());
        assert!(parse_plan("").is_none());
        let many = (1..=10)
            .map(|i| format!("{i}. 步骤{i}"))
            .collect::<Vec<_>>()
            .join("\n");
        assert_eq!(parse_plan(&many).unwrap().len(), MAX_PLAN_STEPS);
    }

    #[test]
    fn fallback_steps_are_always_executable() {
        let steps = fallback_steps("整理发票");
        assert!(steps.len() >= MIN_PLAN_STEPS);
        assert!(steps[0].contains("整理发票"));
    }

    #[test]
    fn artifact_contains_goal_plan_and_outputs() {
        let steps = vec!["收集".to_string(), "成文".to_string()];
        let outputs = vec![
            ("收集".to_string(), "找到 3 份资料".to_string()),
            ("成文".to_string(), "报告正文".to_string()),
        ];
        let text = compose_artifact("写报告", &steps, &outputs, "2026-12-21T00:00:00Z");
        assert!(text.contains("目标：写报告"));
        assert!(text.contains("1. 收集"));
        assert!(text.contains("找到 3 份资料"));
        assert!(text.contains("报告正文"));
    }

    #[test]
    fn artifact_filename_is_safe_and_unique() {
        let name = artifact_filename("abcdef12-3456", "整理 ../发票:2026?");
        assert!(!name.contains('/'));
        assert!(!name.contains(':'));
        assert!(name.ends_with("-abcdef12.md"));
        assert_eq!(artifact_filename("abcdef12", "!!!"), "任务成果-abcdef12.md");
    }

    #[test]
    fn step_prompt_carries_previous_outputs() {
        let steps = vec!["收集".to_string(), "成文".to_string()];
        let previous = vec![("收集".to_string(), "资料 A".to_string())];
        let prompt = step_prompt("写报告", &steps, 1, &previous);
        assert!(prompt.contains("资料 A"));
        assert!(prompt.contains("第 2 步"));
    }
}
