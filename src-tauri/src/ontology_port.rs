// 本体导出导入傻瓜化 + 职业模板最小版（1.0）。
// 导出/导入本体逻辑在 brain::cmd_export_ontology / cmd_import_ontology（format
// copernicus-ontology v3（导入兼容 v1/v2），只含节点/关系/正文，不含密钥与通道配置）。
// 本模块补齐：系统文件点选器（不让用户手输路径）、职业模板清单与一键应用。
// 模板应用幂等：确定性 ID，重复应用不重复建、不覆盖用户已改节点。
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 导出目的地：系统保存对话框点选，默认名带日期 copernicus-brain-YYYY-MM-DD.json。
#[tauri::command]
pub async fn cmd_pick_ontology_export_destination(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("导出我的本体")
            .set_file_name(format!(
                "copernicus-brain-{}.json",
                chrono::Local::now().format("%Y-%m-%d")
            ))
            .add_filter("Copernicus 本体", &["json"])
            .blocking_save_file()
            .and_then(|path| path.into_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

/// 导入来源：系统打开对话框点选，只认 .json。
#[tauri::command]
pub async fn cmd_pick_ontology_import_source(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择要导入的本体文件")
            .add_filter("Copernicus 本体", &["json"])
            .blocking_pick_file()
            .and_then(|path| path.into_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

#[derive(Serialize, Clone)]
pub struct ProfessionTemplate {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    /// (slug, kind, label, hint) —— kind 用现有本体种类，界面标签可直接显示。
    pub starter_nodes: Vec<(&'static str, &'static str, &'static str, &'static str)>,
    /// (source slug, relation, target slug)
    pub starter_edges: Vec<(&'static str, &'static str, &'static str)>,
    pub suggested_questions: Vec<&'static str>,
}

pub fn profession_templates() -> Vec<ProfessionTemplate> {
    vec![
        ProfessionTemplate {
            id: "lawyer",
            name: "律师（Lex）",
            description: "案件、客户、证据与期限先立骨架，扫完磁盘后自动往里填。",
            starter_nodes: vec![
                (
                    "cases",
                    "project",
                    "我的案件",
                    "每个案件一个项目节点，关联客户与证据",
                ),
                ("clients", "person", "我的客户", "客户与委托关系"),
                (
                    "evidence",
                    "document",
                    "证据材料",
                    "合同、笔录、判决书等正文",
                ),
                ("deadlines", "event", "期限与开庭", "举证期限、开庭日期不漏"),
                ("promises", "promise", "对客户的承诺", "答应客户的事逐条记"),
            ],
            starter_edges: vec![
                ("cases", "涉及", "clients"),
                ("cases", "依据", "evidence"),
                ("cases", "有期限", "deadlines"),
                ("promises", "属于", "cases"),
            ],
            suggested_questions: vec!["我最近的案件有哪些期限要到？", "这个客户的全部材料在哪？"],
        },
        ProfessionTemplate {
            id: "doctor",
            name: "医生（Vita）",
            description: "患者、诊疗、文献与随访先立骨架，注意只存你有权保存的资料。",
            starter_nodes: vec![
                ("patients", "person", "我的患者", "只记录你有权保存的信息"),
                ("visits", "event", "诊疗与随访", "复诊、随访时间点"),
                (
                    "literature",
                    "document",
                    "文献与指南",
                    "指南、论文、病例讨论",
                ),
                ("plans", "project", "诊疗计划", "每个患者的计划与进展"),
            ],
            starter_edges: vec![
                ("plans", "针对", "patients"),
                ("visits", "属于", "plans"),
                ("plans", "依据", "literature"),
            ],
            suggested_questions: vec!["这周有哪些随访？", "这个患者上次的计划进展如何？"],
        },
        ProfessionTemplate {
            id: "product_manager",
            name: "产品经理",
            description: "产品、用户、需求与决策先立骨架，竞品吸收有地方落。",
            starter_nodes: vec![
                ("products", "project", "我的产品", "版本、路线图、发布记录"),
                ("users", "person", "我的用户", "访谈对象与反馈来源"),
                ("decisions", "promise", "产品决策", "拍板了什么、为什么"),
                ("competitors", "org", "竞品", "竞品动向与可吸收点"),
            ],
            starter_edges: vec![
                ("decisions", "属于", "products"),
                ("users", "反馈给", "products"),
                ("competitors", "对比", "products"),
            ],
            suggested_questions: vec!["最近拍了哪些产品决策？", "竞品这周有什么新动向？"],
        },
        ProfessionTemplate {
            id: "engineer",
            name: "工程师",
            description: "项目、仓库、故障与技术决策先立骨架，Agent 垃圾清理更准。",
            starter_nodes: vec![
                ("projects", "project", "我的项目", "仓库、分支、发布"),
                ("incidents", "event", "故障与复盘", "出过什么事、怎么修的"),
                ("decisions", "promise", "技术决策", "选型与取舍记录"),
                ("docs", "document", "技术文档", "设计文档与接口说明"),
            ],
            starter_edges: vec![
                ("incidents", "发生在", "projects"),
                ("decisions", "属于", "projects"),
                ("docs", "说明", "projects"),
            ],
            suggested_questions: vec!["这个项目上次故障怎么处理的？", "哪些 Agent 垃圾可以清？"],
        },
        ProfessionTemplate {
            id: "designer",
            name: "设计师",
            description: "作品、客户、素材与规范先立骨架，大文件去向一目了然。",
            starter_nodes: vec![
                ("works", "project", "我的作品", "每个作品一个项目节点"),
                ("clients", "person", "我的客户", "需求与反馈"),
                ("assets", "folder", "素材库", "图片、字体、源文件位置"),
                ("guidelines", "document", "设计规范", "品牌与界面规范"),
            ],
            starter_edges: vec![
                ("works", "交付给", "clients"),
                ("works", "使用", "assets"),
                ("works", "遵循", "guidelines"),
            ],
            suggested_questions: vec!["这个客户的源文件在哪？", "哪些大素材长期没用？"],
        },
        ProfessionTemplate {
            id: "founder",
            name: "创业者",
            description: "公司、投资人、客户与承诺先立骨架，融资材料随手能拼。",
            starter_nodes: vec![
                ("company", "org", "我的公司", "主体、股权、关键文件"),
                ("investors", "person", "投资人", "聊过谁、进展如何"),
                ("customers", "person", "客户", "试点与付费客户"),
                ("promises", "promise", "对外承诺", "答应投资人/客户的事"),
            ],
            starter_edges: vec![
                ("investors", "关注", "company"),
                ("customers", "使用", "company"),
                ("promises", "属于", "company"),
            ],
            suggested_questions: vec!["融资材料还缺什么？", "我对外答应了哪些事没兑现？"],
        },
    ]
}

#[tauri::command]
pub async fn cmd_list_profession_templates() -> Vec<ProfessionTemplate> {
    profession_templates()
}

#[derive(Serialize)]
pub struct ApplyTemplateResult {
    pub template_id: String,
    pub created_nodes: usize,
    pub existing_nodes: usize,
    pub created_edges: usize,
}

/// 应用职业模板：只建骨架节点/关系（props 标注 starter 与 hint），
/// 已存在的不覆盖、不重复建；写审计。扫磁盘建本体时真实内容往骨架上挂。
pub fn apply_profession_template(
    db: &rusqlite::Connection,
    template_id: &str,
) -> Result<ApplyTemplateResult, String> {
    let tpl = profession_templates()
        .into_iter()
        .find(|t| t.id == template_id)
        .ok_or_else(|| format!("没有这个职业模板：{template_id}"))?;
    let now = chrono::Utc::now().to_rfc3339();
    let (mut created_nodes, mut existing_nodes, mut created_edges) = (0, 0, 0);
    for (slug, kind, label, hint) in &tpl.starter_nodes {
        let id = format!("tpl:{}:{}", tpl.id, slug);
        let props = serde_json::json!({
            "starter": true, "template": tpl.id, "hint": hint,
        })
        .to_string();
        let changed = db
            .execute(
                "INSERT OR IGNORE INTO ontology_nodes(id,kind,label,props,space,ts) \
                 VALUES(?1,?2,?3,?4,'work',?5)",
                rusqlite::params![id, kind, label, props, now],
            )
            .map_err(|e| e.to_string())?;
        if changed > 0 {
            created_nodes += 1;
        } else {
            existing_nodes += 1;
        }
    }
    for (source, relation, target) in &tpl.starter_edges {
        let id = format!("tpl:{}:{}-{}-{}", tpl.id, source, relation, target);
        let changed = db
            .execute(
                "INSERT OR IGNORE INTO ontology_edges(id,source,relation,target,ts,confirmed) \
                 VALUES(?1,?2,?3,?4,?5,0)",
                rusqlite::params![
                    id,
                    format!("tpl:{}:{}", tpl.id, source),
                    relation,
                    format!("tpl:{}:{}", tpl.id, target),
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
        created_edges += changed;
    }
    crate::daemon::write_audit(
        db,
        "profession_template_applied",
        &format!(
            "template={} created_nodes={created_nodes} existing={existing_nodes} created_edges={created_edges}",
            tpl.id
        ),
        &crate::daemon::RiskLevel::L1,
    );
    Ok(ApplyTemplateResult {
        template_id: tpl.id.to_string(),
        created_nodes,
        existing_nodes,
        created_edges,
    })
}

#[tauri::command]
pub async fn cmd_apply_profession_template(
    app: AppHandle,
    template_id: String,
) -> Result<ApplyTemplateResult, String> {
    let daemon = app.state::<crate::daemon::Daemon>();
    let db = daemon.db.lock().unwrap();
    apply_profession_template(&db, &template_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> rusqlite::Connection {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE ontology_nodes(id TEXT PRIMARY KEY,kind TEXT NOT NULL,label TEXT NOT NULL,\
             props TEXT NOT NULL DEFAULT '{}',space TEXT NOT NULL DEFAULT 'work',ts TEXT NOT NULL);
             CREATE TABLE ontology_edges(id TEXT PRIMARY KEY,source TEXT NOT NULL,relation TEXT NOT NULL,\
             target TEXT NOT NULL,ts TEXT NOT NULL,confirmed INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE audit_logs(id TEXT PRIMARY KEY,event TEXT NOT NULL,detail TEXT NOT NULL,\
             risk TEXT NOT NULL,created_at TEXT NOT NULL);",
        )
        .unwrap();
        db
    }

    #[test]
    fn apply_template_is_idempotent_and_never_overwrites() {
        let db = test_db();
        let first = apply_profession_template(&db, "lawyer").unwrap();
        assert_eq!(first.created_nodes, 5);
        assert_eq!(first.created_edges, 4);
        // 用户改了骨架节点名称，重复应用不得覆盖
        db.execute(
            "UPDATE ontology_nodes SET label='我的大案子' WHERE id='tpl:lawyer:cases'",
            [],
        )
        .unwrap();
        let second = apply_profession_template(&db, "lawyer").unwrap();
        assert_eq!(second.created_nodes, 0);
        assert_eq!(second.existing_nodes, 5);
        assert_eq!(second.created_edges, 0);
        let label: String = db
            .query_row(
                "SELECT label FROM ontology_nodes WHERE id='tpl:lawyer:cases'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(label, "我的大案子");
    }

    #[test]
    fn unknown_template_is_rejected() {
        let db = test_db();
        assert!(apply_profession_template(&db, "astronaut").is_err());
    }

    #[test]
    fn every_template_edge_points_at_its_own_nodes() {
        for tpl in profession_templates() {
            let slugs: Vec<&str> = tpl.starter_nodes.iter().map(|n| n.0).collect();
            for (source, _, target) in &tpl.starter_edges {
                assert!(slugs.contains(source), "{}: {source}", tpl.id);
                assert!(slugs.contains(target), "{}: {target}", tpl.id);
            }
        }
    }
}
