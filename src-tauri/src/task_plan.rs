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
         不要声称整个目标已经完成；没有真实依据时如实说明未知。\
         重要：你没有文件或系统执行工具，绝不能声称已创建、已保存、已删除、\
         已发送、已写入或已移动任何东西；这一步只能给出文字产出，\
         需要真实操作时如实说明你做不到、需要用户或系统工具执行。",
        index + 1,
        steps[index]
    )
}

/// 派活虚报核对（第三轮实机 P1-A）：步骤产出只是模型文字，系统没有
/// 文件/发送执行工具。模型声称已产生真实副作用、或目标要求创建/删除
/// 指定路径而磁盘核对不到时，返回未核实原因，调用方绝不能落 done。
pub fn unverified_side_effect_claim(goal: &str, outputs: &[(String, String)]) -> Option<String> {
    const CLAIMS: &[&str] = &[
        "已创建",
        "创建了",
        "已保存",
        "保存了",
        "已删除",
        "删除了",
        "已发送",
        "发送了",
        "已写入",
        "写入了",
        "已移动",
        "移动了",
        "已重命名",
        "已安装",
        "已下载",
        "创建成功",
        "保存成功",
        "删除成功",
        "发送成功",
        "created the file",
        "deleted the file",
        "sent the email",
        "saved the file",
    ];
    for (_, output) in outputs {
        for sentence in output.split(['。', '\n', ';', '；']) {
            let lower = sentence.to_lowercase();
            let negated = [
                "无法",
                "不能",
                "没有",
                "未创建",
                "未删除",
                "未发送",
                "做不到",
                "cannot",
                "did not",
            ]
            .iter()
            .any(|n| lower.contains(n));
            if !negated && CLAIMS.iter().any(|c| lower.contains(c)) {
                return Some(format!(
                    "模型声称「{}」，但派活没有真实执行工具核对",
                    sentence.trim().chars().take(80).collect::<String>()
                ));
            }
        }
    }
    // 第四轮实机 P1-A 复现：模型诚实说「无法确认」、文件也不存在，任务
    // 仍落 done——旧核对只认绝对路径，相对文件名（如桌面建 xxx.txt）
    // 直接漏过。派活没有真实执行工具：目标本身要求真实副作用（建/删/
    // 发/移/装/下载指定文件等）时，不看模型措辞，一律未核实，不得 done。
    // 纯文字产出（写报告、拟邮件草稿、给建议）不受影响，成果文件由
    // 系统真实落盘。绝对路径的创建/删除在下面按磁盘实况核对，通过才放行。
    if extract_absolute_paths(goal).is_empty() {
        if let Some(reason) = unverified_side_effect_goal(goal) {
            return Some(reason);
        }
    }
    // 目标点名路径的创建/删除：以磁盘实况为准，不听模型自述。
    for path in extract_absolute_paths(goal) {
        let exists = std::path::Path::new(&path).exists();
        if (goal.contains("创建") || goal.to_lowercase().contains("create")) && !exists {
            return Some(format!("目标要求创建 {path}，磁盘上不存在"));
        }
        if (goal.contains("删除") || goal.to_lowercase().contains("delete")) && exists {
            return Some(format!("目标要求删除 {path}，磁盘上仍存在"));
        }
    }
    None
}

/// 目标本身是否要求真实副作用。返回 Some 表示派活无执行工具、无法
/// 核实完成，调用方必须落 failed 而不是 done（第四轮 P1-A）。
fn unverified_side_effect_goal(goal: &str) -> Option<String> {
    let lower = goal.to_lowercase();
    // 问建议/问方法不是要真执行，纯文字回答即可完成。
    let advice_only = [
        "建议",
        "怎么",
        "如何",
        "方案",
        "清单",
        "草稿",
        "拟一",
        "写一封",
    ]
    .iter()
    .any(|w| goal.contains(w));
    let named = extract_named_files(goal);
    let create = [
        "创建",
        "新建",
        "生成文件",
        "保存到",
        "写入",
        "create",
        "save to",
    ]
    .iter()
    .any(|w| lower.contains(w));
    // 发送/安装/下载本身就是真实副作用；删除/移动/重命名须指向文件类
    // 目标才算（删一段文字是纯文字产出）。
    let send_install_download = [
        "发送", "发给", "安装", "下载", "send", "install", "download",
    ]
    .iter()
    .any(|w| lower.contains(w));
    let destroy_or_move = ["删除", "删掉", "移动", "重命名", "delete", "move", "rename"]
        .iter()
        .any(|w| lower.contains(w));
    let file_target = !named.is_empty()
        || [
            "文件",
            "桌面",
            "文件夹",
            "目录",
            "邮件",
            "消息",
            "软件",
            "应用",
        ]
        .iter()
        .any(|w| goal.contains(w));
    if advice_only && named.is_empty() {
        return None;
    }
    if send_install_download || ((create || destroy_or_move) && file_target) {
        let target = if named.is_empty() {
            "目标要求的真实操作".to_string()
        } else {
            format!("目标要求处理文件 {}", named.join("、"))
        };
        return Some(format!(
            "{target}，但派活没有真实执行工具，无法核对已真正完成"
        ));
    }
    None
}

/// 提取目标里点名的文件名（带常见扩展名），相对路径也算——
/// 第四轮 P1-A 正是相对文件名漏过了只认绝对路径的旧核对。
pub fn extract_named_files(text: &str) -> Vec<String> {
    const EXTS: &[&str] = &[
        "txt", "md", "doc", "docx", "pdf", "xls", "xlsx", "ppt", "pptx", "csv", "json", "png",
        "jpg", "jpeg", "gif", "mp3", "mp4", "zip", "exe", "msi", "dmg", "html", "log", "ini",
        "yaml", "yml", "toml",
    ];
    let mut files = Vec::new();
    for token in
        text.split(|c: char| c.is_whitespace() || "，。；：、\"'「」《》()（）【】".contains(c))
    {
        let t = token.trim_matches(|c| c == '`' || c == '*' || c == ',');
        if let Some((stem, ext)) = t.rsplit_once('.') {
            if !stem.is_empty()
                && EXTS.contains(&ext.to_lowercase().as_str())
                && !files.contains(&t.to_string())
            {
                files.push(t.to_string());
            }
        }
    }
    files
}

/// 提取目标里的绝对路径（Windows 盘符与 Unix），供磁盘核对。
pub fn extract_absolute_paths(text: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for token in
        text.split(|c: char| c.is_whitespace() || "，。；：、\"'「」《》()（）".contains(c))
    {
        let t = token.trim_matches(|c| c == '`' || c == '*' || c == ',');
        let bytes = t.as_bytes();
        let windows =
            bytes.len() > 3 && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/');
        if windows || (t.starts_with('/') && t.len() > 2) {
            if !paths.contains(&t.to_string()) {
                paths.push(t.to_string());
            }
        }
    }
    paths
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
    fn claimed_file_creation_without_evidence_is_unverified() {
        // 第三轮实机 P1-A：派活声称创建文件、磁盘无此文件，不得报完成。
        let outputs = vec![(
            "创建".to_string(),
            "已在 D:\\copernicus 目录下创建了 copernicus-gui-r3-test.txt。".to_string(),
        )];
        assert!(unverified_side_effect_claim("创建文件", &outputs).is_some());
        // 模型诚实说做不到，同样不能落 done：目标没真正完成。
        let honest = vec![(
            "说明".to_string(),
            "我没有文件工具，无法创建该文件。".to_string(),
        )];
        assert!(unverified_side_effect_claim("创建文件", &honest).is_some());
        let plain = vec![("成文".to_string(), "报告正文如下。".to_string())];
        assert!(unverified_side_effect_claim("写报告", &plain).is_none());
        assert_eq!(
            extract_absolute_paths("在 D:\\copernicus\\a.txt 创建"),
            vec!["D:\\copernicus\\a.txt"]
        );
    }

    #[test]
    fn relative_named_file_goal_is_unverified_regardless_of_wording() {
        // 第四轮实机 P1-A：相对文件名 + 模型诚实说无法确认，旧核对漏过落 done。
        let honest = vec![("说明".to_string(), "我无法确认文件是否已创建。".to_string())];
        assert!(unverified_side_effect_claim(
            "在桌面创建 copernicus-r4-test.txt，内容写你好",
            &honest
        )
        .is_some());
        assert_eq!(
            extract_named_files("在桌面创建 copernicus-r4-test.txt"),
            vec!["copernicus-r4-test.txt"]
        );
        // 发送/删除/安装类真实副作用同样不看措辞。
        assert!(unverified_side_effect_claim("把报告发送给张三", &honest).is_some());
        assert!(unverified_side_effect_claim("删除旧文件", &honest).is_some());
        // 纯文字产出与问建议不受影响。
        let plain = vec![("成文".to_string(), "报告正文如下。".to_string())];
        assert!(unverified_side_effect_claim("写一份季度报告", &plain).is_none());
        assert!(unverified_side_effect_claim("给我删除旧文件的建议", &plain).is_none());
        assert!(unverified_side_effect_claim("帮我写一封邮件草稿", &plain).is_none());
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
