# Copernicus 0.6.0 产品进度审视（按设计哲学逐条对照）

日期：2026-12-17 首版 · **2026-12-25 随批刷新（本文件此后随功能批次同步更新，不再滞留过时差距）** · 分支：`feature/v1.1-layout-human`（开发线；`fix/issue-2-mac-usability` 已冻结） · 基线：Rust 365/365 · Node 103 文件全绿

准绳：0.6.0 产品定义、AI_Shell_6.3 设计哲学（13 条）、桌面助手产品定义 V3.0。
本审视只记录已核实的现状与差距；模拟数据不得冒充已交付（哲学⑪）。

---

## 一、入口结构收敛（本轮已做）

**问题**：「对话」与「工作台」是同一场对话的两个皮肤——聊天记录同步渲染进 `chat-messages` 与 `fs-chat-messages`，待审批在两边各出现一次。两个口没有各自的独特职责，违反哲学⑩（复杂度留在系统内部）。

**已做**：
- 删除顶栏「工作台」pill，只保留 今天 / 对话 / 我的资料 / ⚙设置 四个入口。
- 工作台独有内容（任务进度、信息&待办/早报、我的资料概览、最近审计）收进对话页侧栏的可折叠分组，点开才展开。
- 「全屏工作台」继续作为"默认打开方式"的窗口形态保留（托盘唤出行为不变），只是不再占用导航位。
- 结果：同一场对话只有一个家，工作台信息不丢失，导航从 5 个减到 4 个。
- **UI 纪律（2026-12-18 用户反馈）**：桌面应用不是网页——普通 UI 文字（标题/按钮/卡片/状态行）不再响应拖选复制；对话消息、证据摘录、任务详情、归档、输入框等真实内容场景恢复可选。test-connection-flow 防回潮。
- **连接流程整理（2026-12-18 用户反馈"连接器 UI 混乱"）**：① 今天页新增连接引导行（无任何连接器时唯一入口，一键跳设置页并自动展开连接分组定位预设卡片）；② 设置页"连接"分组去重——已配置连接器/通道列表从平铺改为数量摘要折叠（error/empty 状态自动展开），「连接总览」成为唯一平铺状态面；③ 编辑入口（来自连接总览）先自动展开对应高级设置再定位，不再滚空。test-connection-flow 29 项、test-today/test-channel-config 断言同步。
- **连接前说明卡+分步引导（2026-12-18 用户给出主流连接中心参考图后对齐）**：预设卡片点「配置」先进说明卡——连接后帮你做什么 / 数据由你掌控（数据只在本机整理、密钥只存系统凭证库、可随时断开撤权）/ 需要保持关注（如实边界）/ 如何获取凭证（飞书/企微/Slack/本机文件夹四类真实步骤），确认「连接」后才进配置表单（哲学⑥⑪）；planned/limited 状态没有执行路径，不画假步骤。预设卡片加状态徽标（可接/可配认证/接入中/受限）。test-connection-flow 54 项。
- **连接状态词汇对齐（2026-12-18 对照主流产品公开行为实证）**：以业界连接器状态机惯例为参照补齐——① 测试/保存成功统一以连接名播报「%s 已连接」（含会话数），断开确认「已断开」；② 断开确认改为范围声明式：连接器=只删配置、该来源停止自动整理、已索引资料保留可在我资料单独撤权；通道=清除本机凭证+如实声明"凭证在第三方失效需去该服务账号设置"（借业界凭证删除的边界口径惯例）。test-connection-flow 64 项。

**遗留**：~~今天页的输入框（day-compose）与对话页输入框仍是两个发消息的口~~ ✅ 已合并为单对话入口（对话/工作台同链路两皮肤合并，3d73919）。

## 二、本体可用性

| 项 | 状态 | 证据 |
|---|---|---|
| 本机资料整理→本体对象（人物/组织/项目/事件/承诺/文档/金额） | ✅ | 我的资料页，`cmd_ontology_stats` |
| 每条结果回到来源文件（证据链） | ✅ | `ontology-evidence` |
| 误识别排除 / 更正 / 合并 / 撤销 | ✅ | 本体审核工具条 |
| 生活/工作空间隔离 + 明确授权共享 | ✅ | 空间切换 + 共享授权 |
| 语义搜索 | ✅ 自动增量：启动 45s 后自动 + 每次扫描完成自动触发（spawn_semantic_autobuild，防并发守卫），手动按钮降级为兜底 | test-library ⑤ |
| 全盘/整卷扫描 | ✅ 需明确勾选授权 | `allow-whole-volume`（哲学⑥：系统负责边界） |

**差距与下一步**：
1. ~~语义索引改为增量自动更新~~ ✅ 已做（见上表）。
2. ~~已连接文件夹无定期自动重扫~~ ✅ 已做（spawn_scheduled_rescan 启动静默增量 + 文件变更监控）。
3. ~~「我的资料」页设置页形态~~ ✅ 已改浏览形态（2026-12-18：类型筛选+对象列表置顶，查找其次，整理动作收进自动展开的折叠区，导出导入收进"备份与导出"；test-library ①-b 防回潮）。

## 三、连接器可用性

| 项 | 状态 | 证据 |
|---|---|---|
| 连接器预设目录（选卡片即接入） | ✅ | `connector-presets.js` 渲染预设卡片 |
| 云端模型通道：直连 / 中转站（OpenAI 兼容） | ✅ | `cmd_list_remote_models` + 一段码自动拆分 URL/Key + 模型列表 datalist |
| 本机 AI 通道 | ✅ | `cmd_wake_local_model` 五态（ready/awake/not_installed/not_running/unreachable） |
| 连接总览 / 连接器成果 / 延后更新 | ✅ | 对话页侧栏 |
| CLI Agent 接入管理 | ✅ | 设置页"连接 Agent" |
| AI 桌面客户端检测 | ✅ 诚实标注"没有程序执行路径，不支持派活" | `detect_client_agents_in_bases`，哲学⑪范例 |
| 多智能体管理（成熟）/ 成熟客户端 群聊 | ✅ 已实现（五表编排+管理页+群聊面板，c24e36f 起含发言资料披露与来源标注） | 产品定义第七章 |
| 通道凭证拒绝独立态（成熟范式 reauthorization_required） | ✅ 凭证被第三方拒绝落 auth_failed（统一态=授权过期，恢复动作=重新填写凭证），网络/限流维持 error 可重试；connection.rs channel_failure_kind 分类纯函数 | daemon.rs 四态落库 + test-channel-config ⑪节 |
| 断开范围声明（成熟断开确认范式） | ✅ 通道断开确认框三段式如实声明：只删什么（真实数量：索引条目/同步进度 COUNT）/保留什么/第三方口径；cmd_get_channel_disconnect_scope 与删除同源可核对，channel_revoked 审计带 scope 明细 | daemon.rs cmd_get_channel_disconnect_scope + test-channel-config ⑫节 |
| 通道真实数据同步（三通道全部接线） | ✅ 2026-12-18：cmd_sync_channel_data——**Slack**：conversations.list 全量分页（上限 20 频道）+ 每频道最近 50 条 conversations.history 入 source_items（remote_id=频道:ts，source_uri=官方归档链接，游标=最新 ts）；**飞书**：tenant_access_token → im/v1/chats 分页（上限 20 群）+ 每群最近 50 条 im/v1/messages（remote_id=chat:message，无稳定公开 permalink 时 source_uri 如实留空，游标=最新 create_time）；**企微**：gettoken → department/simplelist（上限 20 部门）+ 每部门 user/simplelist 通讯录成员入 source_items（remote_id=wecom_user:{userid}，离职状态如实标 deleted；群消息会话存档是企业付费接口，如实不做不冒充哲学⑪）；三通道共用 persist_channel_source_items 落库；同步按钮按通道渲染「同步消息/同步通讯录」；channel_synced 审计过脱敏 | daemon.rs sync_slack_messages/sync_feishu_messages/sync_wecom_contacts（拉取锁外/persist 锁内两段）+ test-channel-config ⑬节 |
| 国产生态预设目录扩展（国内主流生态公开目录调研） | ✅ 2026-12-18：按国内主流办公协作生态公开目录补齐钉钉、腾讯文档、金山文档（WPS）、腾讯会议、滴答清单、网易邮箱、QQ邮箱 七个预设，八语言文案齐全；本版均无执行路径，统一 planned「正在接入」不冒充可接（哲学⑪），前端 planned 卡不渲染配置按钮、说明卡不画伪造步骤；网易/QQ 邮箱按真实 IMAP 授权码路径标 app_credentials | connector-presets.js + test-connector-presets 防回潮（保持 planned/按钮守卫） |
| 全球生态预设目录扩展第二批（主流生态公开目录调研） | ✅ 2026-12-18：按 全球主流生态公开目录清单补齐 Figma、Todoist、Linear、Dropbox 四个预设（目录 21→25 个），八语言文案齐全；与国产批次同口径——无执行路径统一 planned「正在接入」（哲学⑪），分类归属防漂移断言入防回潮；至此全球实证清单（Slack/Figma/Notion/Microsoft 365/Todoist/Linear/Dropbox）全部进目录 | connector-presets.js + test-connector-presets 防回潮（全球第二批 planned + 分类归属） |
| 云端预设目录（0.7 提前落地，成熟范式：服务端发布+客户端白名单） | ✅ 2026-12-18：cmd_fetch_cloud_presets——双源拉取 presets.json（copernicus.traceclaw.cn 服务器直连优先 + GitHub releases 兜底，no_proxy 直连 + 10 秒超时，目录零密钥）→ 客户端白名单逐条校验（id 格式白名单 ^[a-z0-9_]{1,64}$、status/category/configMode 枚举白名单、八语言文案结构必校验，垃圾条目整条拒绝记机器标签不猜不修）→ **哲学⑪白名单上限：客户端没有执行路径的预设，云端声称 available/authentication_ready 也一律降级 planned**（本机可执行白名单 local_ics/local_eml/feishu/wecom/slack/notion/todoist/linear，只有它们可声明可接）；前端合并渲染本地基线为准（同 id 不覆盖、执行能力由客户端说了算），planned 卡不渲染配置按钮天然不画假入口；不可达/整体格式异常 fail-open 返回空目录+机器标签，本地静态目录兜底零打扰；目录不落库不持久化（撤销=重启回本地）；cloud_presets_refreshed 审计 L0 只记来源与计数 | cloud_presets.rs（校验纯函数+loopback 真实 HTTP 测试 17 项）+ index.html 合并渲染 + test-cloud-presets 38 项防回潮 |
| Notion 真实只读同步（全球预设首个接线，官方 Search API） | ✅ 2026-12-18：预设 planned→authentication_ready（internal integration token 直连，免费无付费门槛）——认证测试=官方 /v1/users/me 自检（object=user 判定）；同步=官方 /v1/search 分页（Notion-Version 头，上限 100 条）入 source_items（remote_id=notion_{type}:{id}，source_uri=官方 url，游标=最新 last_edited_time）；**诚实口径**：集成未共享页面时官方返回空集如实为 0 不冒充（Notion 无权限不报错返回空）、已归档/回收站条目如实跳过、无标题/未知对象类型不猜；凭证无效官方 401 如实报错（rate_limited=暂时失败可重试，其余拒绝=需重新填写凭证）；保存校验/同步入口/控制台 URL/失败分类四处白名单同步收口；前端 provider 下拉+标签+「同步页面」按钮+说明卡真实三步（创建内部集成→页面「连接」共享→粘贴 ntn_ 密钥）；云端白名单同步加入 notion（gmail 等无执行路径 id 仍降级 planned） | daemon.rs sync_notion_pages + notion_result_to_item 纯函数 5 项单测 + connection.rs 分类分支 + cloud_presets.rs 白名单 + test-notion-sync.cjs 33 项防回潮 |
| Todoist/Linear 真实只读同步（全球预设扩面，官方 REST/GraphQL） | ✅ 2026-12-21（main 1.0 block4 0a29c8a 落地，随分支并入布局线）：预设 planned→authentication_ready（个人 API 令牌/一段码粘贴，免费无付费门槛）——认证测试=Todoist REST /projects 返回数组判定、Linear GraphQL viewer.id 字符串判定，失败分类走 channel_failure_kind（Linear extensions.code=RATELIMITED=暂时失败可重试，其余拒绝=凭证问题；Todoist JSON 错误体无机器码字段不冒充限流结论）；错误体不保证 JSON（Todoist REST v2 官方 401/429 常为纯文本）——认证测试与同步路径先取原文再解析，非 JSON 按 HTTP 状态诚实分类（401/403=凭证问题请核对令牌、429=限流稍后重试、其余透出状态与截断片段），不冒充「返回无法解析」；同步=Todoist REST v2 /tasks（Bearer，上限 100 条，截断如实标注不静默丢弃）+ Linear 官方 GraphQL viewer.assignedIssues（上限 100）入 source_items（remote_id=todoist_task:{id}/linear_issue:{id}，source_uri=官方 url，游标=最新 updated_at 增量过滤）；**诚实口径**：空 content/无 id 条目如实跳过不猜、认证失败如实报错（「请核对令牌」「请核对 API Key 权限」）、截止日期/议题状态如实附加进内容不另造字段；云端白名单同步收录 todoist/linear（LOCAL_EXECUTABLE_PRESETS，云端声称可接如实保留；仍 planned 的 gmail/M365 降级样本不变）；前端「同步任务/同步议题」按钮+凭证步骤+控制台 URL 白名单四处收口 | daemon.rs sync_todoist_tasks/sync_linear_issues + todoist_task_to_item/linear_issue_to_item 纯函数 + cloud_presets.rs 白名单（2026-12-25 补收口） + test-cloud-presets 白名单断言扩面；防回潮测试 test-todoist-linear-sync.cjs 55 项（2026-12-25 第三批：预设状态/同步与认证端点/上限与截断如实/失败分类/四处白名单/前端按钮与步骤/控制台直达/i18n 七列全链防回潮） |

**差距与下一步**：~~成果一键建任务~~ ✅ 已做（createTaskFromInsight，走既有闸门）。

## 四、易用性

- 语言：8 种语言完整翻译；语言下拉样式修复 + 未配置时自动跟随系统语言（含繁体判定）。
- 外观：双主题（暖瓷薄荷/雾银冰蓝），顶栏一键翻转。
- 默认打开方式三卡片（意图条/侧边面板/全屏工作台）保留在设置页。
- 审批流：批准/拒绝/二次确认/输入"确认执行"，全部走审计日志。
- 设置页已按"AI 服务 / 连接 / 资料与隐私"折叠分组（+开发工具高级区）。
- **热更新（0.6.0 新增）**：应用内检查/下载/安装两段式；双源端点 `copernicus.traceclaw.cn`（服务器直连优先）+ GitHub releases 兜底。
- **本机 AI 安装引导升级（0.6.0 新增）**：一键命令行版安装——Windows zip 直下解压自动拉起、macOS brew install ollama，免 GUI 客户端，确认框如实告知来源/体积/目录。
- **成片核对（0.6.0 新增，产品定义第五章承诺）**：任务详情中视频产物出现「核对成片」，ffprobe/ffmpeg 本机核对时长、分辨率、帧率、音轨、字幕轨、首尾帧可解码与输出路径；核对未通过逐项如实列出；结论写入任务验证记录（哲学⑫闭环）。ffprobe 缺失时如实报错并给真实安装路径（winget/brew/环境变量）。**实机数据验证 ✅（2026-12-18）**：ffmpeg lavfi 生成真实样片（画面+音轨）全项通过、无声样片「无音轨」如实列问题、垃圾字节损坏样本不冒充通过——全链路真实解码证据入库（video_verify 端到端测试，无 ffmpeg 机器自动跳过）。cargo 204/204、test-video-verify 58 项。
- **跨天续做（0.6.0 新增，V3.0 路线图承诺）**：今天页「接着做」区置顶「之前没做完的事」——今天开始前仍未完成的任务（暂停中或昨天创建，active 状态机口径，按当前空间过滤），一次确认后按原指令恢复（恢复走既有 L1 审计命令，失败如实展示）。时间戳解析兼容 Z/+00:00，解析失败按跨天处理不丢工作。
- **夜间整理（0.6.0 新增，V3.0 路线图·夜间调度承诺）**：安静时段（默认 23:00-07:00，可配）+ 系统空闲（Windows GetLastInputInfo，默认 30 分钟）自动触发：增量重扫 + 语义索引（复用既有设施）+ 本体重复对象检测（归一化标签分组，建议制入库）+ **失效证据检测（2026-12-18 新增）**：证据文件被移动/删除后，夜间自动比对 mentions 证据边的文件存在性，生成「清理失效证据」建议——应用=删除该对象指向失效文件的证据边（快照留存可撤销，对象本身与其余证据保留），撤销命令与审计齐全。**诚实边界：机器休眠/关机时无法工作，唤醒后 2 小时内补跑一次**；非 Windows 无空闲检测仅按时段运行（如实标注）。修改本体只生成建议，全部动作写审计。设置页配置 + 资料页「夜间发现」列表 + 今天页入口。

**差距与下一步**：Ollama 一键安装全流程待无 Ollama 实机验证（Windows zip 链路 + mac brew 链路；本机已装 Ollama，需另寻干净环境）；~~成片核对的实机数据验证~~ ✅ 已做（2026-12-18，真实样片+无声+损坏三类样本全链路通过）；~~夜间整理的失效证据检测~~ ✅ 已做（2026-12-18，stale_file 建议制+快照撤销+审计，test-nightly 65 项）。

## 五、少让用户动手（哲学⑧ 现状盘点）

已经不用动手的：
- 本机 AI 检测+自动拉起（中间态明示，不冒充可用）
- 语言跟随系统（本轮）、主题记忆
- 客户端/CLI Agent 自动检测
- 连接文件夹后自动整理并回赠真实读盘计数
- 敏感请求自动路由本机、云端发送前自动脱敏
- URL+Key 混贴自动拆分（中转站友好）

仍然要动手的（按优先级）：
1. ~~语义索引手动更新 → 改自动~~ ✅ 已做。
2. ~~Ollama 未安装缺安装引导~~ ✅ 已做：一键命令行版安装（Windows/macOS 免客户端）。
3. ~~新文件夹扫描需手动触发 → 收纳后静默增量~~ ✅ 已做。

## 六、能配置好都配置好

默认值清单（现状）：主题=mint；语言=系统；本机 AI 地址=127.0.0.1:11434；打开方式=记忆上次；工作/生活空间=记忆。
需要用户确认的（合理的确认，哲学⑥⑧）：文件夹授权、云服务 Key（授权类）、整卷扫描、不可逆操作、**Ollama 安装（副作用，一次确认后全自动）**。
**结论**：默认值面已齐；资料线已零操作（自动扫描+自动语义索引）；下一个杠杆在**发版链路**（热更新已闭环待 Mac 包补全）与 **Intel Mac 实机证据**。

## 七、验收与风险

- Intel Mac 实机：启动✅ Keychain✅ TCC⚠️ 扫描⏭️ 连接器⏭️（端点 3/3 可达）——扫描与连接器两段仍缺原机证据（哲学⑫：以证据建立信任）。
- v0.6.0 发版：Windows ✅（CI 构建，服务器+GitHub 双端可下载，sha256 实测一致）；Mac 包待 intel-mac runner（容量取消 10/20，重派中；本机构建直传预案已备 docs/Copernicus_Mac本机构建直传预案.md）。
- 本机 Windows：AppContainer 基础设施缺失（GPU/renderer 子进程 spawn 被拒）为系统级损伤，已建议管理员 `sfc /scannow`；与构建无关，但影响本机视觉回归。

## 八、0.6.0 批次改动清单（c24e36f…0a1bc24）

- 版本号 0.6.0 号实对齐（tauri.conf/Cargo/package/关于页）。
- 热更新全链路：updater.rs 两段式 + minisign 签名 + CI 三工作流签名注入 + 双源端点 + 服务器直连分发（copernicus.traceclaw.cn，nginx+证书由协同线配置）。
- 群聊深化：发言资料语义检索披露 + 【资料N】引用解析 + sources 入库 + 前端来源行。
- Ollama 命令行版一键安装（Windows/macOS）+ wake 候选托管优先。
- 「我的资料」浏览形态重排（本体列表置顶、整理折叠、备份折叠）。
- Storage Manager 卷剩余容量：daemon.rs volume_free_space（Windows GetDiskFreeSpaceExW / Unix statvfs）真实探测数据目录所在卷，fail-open——探测失败整行不渲染，不编造数字；test-storage-volume.cjs 12 项 + cargo 2 项单测。
- 文档纪律修正：本审视随功能批次同步更新（2026-12-18 起）。
- 外链授权四段式（2026-12-18 新增，成熟范式落地，见第九章 成熟客户端 ②）：聊天受控外链渲染 + 逐协议授权 + generation guard + 设置页外链授权管理。
- 深链回调偏执校验（2026-12-18 新增，成熟客户端 范式校验层前置落地，见第九章 成熟客户端 ①）：deep_links.rs + cmd_handle_deep_link，通道 OAuth 交换接入前先把回调校验与静默忽略口径立住。
- 通道 OAuth 授权码交换链路接入（2026-12-18 新增，深链校验层后续，见第九章 成熟客户端 ①）：cmd_start_channel_oauth 登记 pending + 本方 state（64 位，10 分钟 TTL，旧请求自动作废可取消）→ 回调经 cmd_handle_deep_link 唯一入口复用偏执校验 → state 匹配本方 pending（防 CSRF + 一次性消费防重放）→ 标准 OAuth2 form 交换（no_proxy 直连）→ access_token 只入系统凭证库，通道回「未测试」由用户走既有「测试认证」确认。
- 最小版本门控（2026-12-18 新增，成熟范式提前落地，见第九章 成熟客户端 ②）：version_gate.rs + cmd_get_version_gate，latest.json 可选 min_client_version，低于即前端钉住强制更新层；不可判定 fail-open 放行如实落标签。
- 通道凭证拒绝独立态（2026-12-18 新增，成熟范式 reauthorization_required 落地，见第九章连接器范式段）：channel_failure_kind 分类纯函数——token 端点是纯凭证校验，限流/系统繁忙白名单（飞书 99991400、企微 -1/45009、Slack ratelimited）之外的一律判凭证被拒；四态落库 auth_failed/error/permission_limited/ready；auth_failed 映射统一态 AuthorizationExpired（恢复动作=重新填写凭证，保存后自动重测清态，重试无效不画假按钮）；TemporarilyFailed→AuthorizationExpired 跳转合法化（重试可揭示凭证问题）；审计带 auth_rejected 标记；设置页异常自动展开+总览编辑入口；i18n 新键×7。cargo 261/261、Node 31 文件全绿。
- 断开范围声明（2026-12-18 新增，成熟范式断开确认落地，见第九章）：通道断开确认框改为三段式如实声明——只删什么（cmd_get_channel_disconnect_scope 返回真实数量：该通道索引条目 COUNT、同步进度 COUNT、凭证存在性）/保留什么（已导入「我的资料」的本体对象与证据、任务、聊天记录、审计日志）/第三方口径（断开只影响本机）；范围查询与删除同源可核对（channel_disconnect_scope 纯函数），channel_revoked 审计带 scope_source_items/scope_sync_state/scope_credential 明细；断开失败如实 toast 不吞错；i18n 新键×7（8 语言列齐全）。cargo 262/262（断开范围声明单测：空库如实为 0/真实计数/不存在通道如实报错/删除规模与声明一致/审计明细）、Node 31 文件全绿。
- 更新放量策略（2026-12-18 新增，成熟范式提前落地，原挂账 0.7，见第九章 成熟客户端 ④）：新文件 update_rollout.rs——latest.json 顶层可选 `rollout_percent`（0–100 整数，非整数/负数/越界视为未声明不猜）→ 稳定桶位 = 安装 ID 的 FNV-1a 64 位哈希 mod 100（安装 ID = app_data_dir/install_id 首次生成 32 位十六进制持久化，跨重启跨版本恒定；格式校验防垃圾内容，垃圾触发重新生成）→ 桶位 < 放量比例才主动提供更新；未轮到的机器 cmd_check_update 如实返回 rollout_deferred 态（available=false 但不落入「已是最新」，前端独立展示「已发布、分批放量中（本机桶位 x/100、放量 y%）、尚未轮到本机」），写审计 update_rollout_deferred（L0，只记桶位与比例）；口径：fail-open（未声明/非法/清单不可达一律放行，与门控一致，不因网络抖动让用户错过更新）；放量只影响「是否主动提供」，cmd_install_update 不做放量拦截（门控修复路径不受放量影响）；上调比例先期用户始终包含（桶 0–9 ⊂ 桶 0–49）。cmd_check_update/cmd_install_update 复用既有注册，无新命令。cargo 274/274（放量纯函数 12 项：FNV-1a 标准向量/桶位恒定与分布/判定边界/字段提取非法值 fail-open/安装 ID 真实文件系统创建-稳定-垃圾重生-既有不覆盖/端到端自洽），test-updater 50 项（⑧ 节放量防回潮：分桶纯函数/0–100 限定/语义 bucket<percent/不冒充已最新/install 路径不拦截/fail-open 注明/前端放量分支/语言键×7）、Node 31 文件全绿。
- 通道真实数据同步（2026-12-18 新增，三通道全部接线）：cmd_sync_channel_data——Slack（conversations.list/官方 permalink/ts 游标）+ 飞书（im/v1/chats+im/v1/messages/create_time 游标）+ 企微（department/simplelist+user/simplelist 通讯录成员，wecom_user:{userid}，离职如实标 deleted；群消息存档=企业付费接口如实不做）入 source_items；同步按钮按通道渲染；channel_synced 审计过脱敏（详见 §三）。
- **发布节奏策略（2026-12-18 定，用户拍板）**：开发节奏 Windows 优先、两边同时推进；Mac 打包**降频**——每两三天批量推一次 tag 发版，不因 intel-mac 托管 runner 容量取消逐次硬扛重派（2026-12-17~18 连续 20 次容量取消的教训）。开发提交照常 push，CI 只在 tag 触发，故不影响日常质量基线。
- 国产生态预设目录扩展（2026-12-18 新增，国内主流生态公开目录清单落地，见第九章对哥白尼映射段）：connector-presets.js 补齐钉钉、腾讯文档、金山文档（WPS）、腾讯会议、滴答清单、网易邮箱、QQ邮箱 七个国产生态预设（14→21 个），预设名与一句话价值文案八语言齐全；本版均无执行路径，统一 planned「正在接入」不冒充可接（哲学⑪），planned 卡不渲染配置按钮、说明卡对未登记凭证路径的预设隐藏步骤区；网易/QQ 邮箱按真实 IMAP 授权码路径标 app_credentials。无 Rust 改动（cargo 274/274 复核），test-connector-presets 防回潮升级（国产七预设保持 planned + 前端配置按钮仅对 available/authentication_ready 渲染守卫），Node 31 文件全绿。
- 全球生态预设目录扩展第二批（2026-12-18 新增，全球主流生态公开目录清单落地）：connector-presets.js 补齐 Figma、Todoist、Linear、Dropbox 四个全球预设（21→25 个），与国产批次同口径——无执行路径统一 planned「正在接入」（哲学⑪），八语言文案齐全，分类归属 Figma/Linear→global_collaboration、Todoist→global_productivity、Dropbox→global_documents。至此 主流生态公开目录调研清单中的全球连接器全部进目录。无 Rust 改动（cargo 274/274 复核），无前端改动（planned 卡守卫为既有逻辑），test-connector-presets 防回潮新增全球第二批断言（保持 planned + 分类归属防漂移），Node 31 文件全绿。
- **云端预设目录（2026-12-18 新增，0.7 项提前落地，成熟范式「目录服务端发布+客户端白名单校验」，详见 §三）**：新文件 cloud_presets.rs——cmd_fetch_cloud_presets 双源拉取 presets.json（服务器直连优先 + GitHub 兜底）→ 白名单逐条校验（id/枚举/八语言文案，垃圾条目整条拒绝记机器标签）→ 哲学⑪上限（无本机执行路径的预设降级 planned，前端 planned 卡无配置按钮不画假入口）→ 前端合并渲染本地基线为准；fail-open 空目录+机器标签本地兜底；cloud_presets_refreshed 审计。cargo 291/291（cloud_presets 17 项：id 格式白名单/枚举校验/八语言结构校验/降级上限/重复 id/loopback 真实 HTTP 双源兜底/not_json/bad_format/unreachable/有效条目与拒绝条目共存）、test-cloud-presets 38 项（模块注册/双源端点对齐 updater/白名单纯函数/降级口径/审计/前端合并与静默 catch/planned 卡守卫/语言键×7/本地基线不变）、Node 32 文件全绿。新增语言键×2（8 语言列齐全）。
- **早报条目化（2026-12-18 新增，V3.0 §五「夜间早报完整交互」半做项第一步：逐条查看证据）**：loadMorningReport 从单行摘要升级为条目化早报——① 真实计数行：待审批/运行中数量来自 cmd_get_morning_report 真实返回，为 0 时不渲染行（不冒充）；② 最近任务逐条渲染（标题+状态标签+时间），点击走既有 showTaskResult 证据路径（结果/产物/验证记录），与任务列表同一套 taskLabel/taskTagClass 状态词汇；③ 空列表如实「暂无任务」；④ 不新增任何没有数据支撑的按钮（无打开文件/外链/执行路径占位，哲学⑪）。纯前端接线（后端数据结构不变，cargo 291/291 复核），文案走八语言键、新增「最近任务」键（8 语言列齐全），test-morning-report 14 项防回潮（数据来源/逐条证据路径/0 值不渲染/空态诚实/假入口禁入/挂载点/语言键齐全），Node 33 文件全绿。推迟/纠错/关闭同类随后续批次 0ecb9d5 完成（见下条与 §②）。
- **早报交互闭环（0ecb9d5，2026-12-18 落地；2026-12-25 台账补账——此前批次从未入账，§② 挂账行与上文「仍待后续批次」注记一并收口）**：早报三动作全链真实接线——① 推迟：cmd_snooze_morning_report 落库 morning_report_snooze，当天早报折叠为一条（「今日早报已推迟」），展开入口常在（数据都在库里不丢）；② 纠错：cmd_submit_morning_correction 落库 morning_report_corrections，空/超长输入拒绝，如实告知不自动改动生成逻辑（不画假承诺，哲学⑪），设置页可查纠错记录；③ 关闭同类：cmd_dismiss_nightly_kind 把本类夜间建议写入 nightly_kind_dismissals 过滤后续 list，cmd_restore_nightly_kind 可恢复，关闭与恢复均写审计；三动作全部走真实命令+审计（morning_report_snoozed/morning_report_corrected/nightly_kind_dismissed），无假按钮。防回潮并入 test-morning-report.cjs（落库表/审计标签/命令注册/前端真实接线/设置页可查断言）。
- **Notion 真实只读同步（2026-12-18 新增，全球预设首个接线上线，详见 §三）**：预设 planned→authentication_ready——认证=官方 /users/me 自检；同步=官方 /v1/search 分页入 source_items（notion_{type}:{id}、官方 url、last_edited_time 游标）；诚实口径=未共享页面如实 0、归档/回收站跳过、无标题不猜、401 如实报错、rate_limited 暂时失败；四处白名单（保存校验/同步入口/控制台 URL/失败分类）+ cloud_presets 本机可执行白名单同步收口；前端下拉/标签/同步按钮/说明卡真实步骤；i18n 新键×2（8 语言列齐全）。cargo 303/303（notion 解析 5 项单测）、test-notion-sync.cjs 33 项防回潮、Node 38 文件全绿。
- **Todoist/Linear 云端白名单收口（2026-12-25 新增，全球预设扩面的台账补账+一致性修复）**：Todoist/Linear 真实只读同步已于 2026-12-21 随 main 1.0 block4（0a29c8a）落地（官方 REST/GraphQL、上限 100、游标增量、诚实报错，详见 §三），但台账未记账、且 cloud_presets.rs 本机可执行白名单漏收 todoist/linear——客户端有真实执行路径却被云端目录降级 planned，属白名单语义反向失真。本轮：白名单补录 todoist/linear（Rust 常量+测试 EXEC 常量+保留状态断言 2 项+test-cloud-presets 白名单断言扩面并补 notion 缺项）、台账 §三 补 Todoist/Linear 行、§进度表 滴答清单划掉、§八 补记。cargo 360/360、Node 100 文件全绿。
- **Todoist/Linear 失败分类与错误文案诚实化（2026-12-25 第二批，范式库「凭证拒绝独立态」的 token 通道补课）**：白名单收口时复核发现两处分类失真——① channel_failure_kind 缺 todoist/linear 分支（Linear 限流 extensions.code=RATELIMITED 被归凭证拒绝，应属暂时失败可重试）；② 认证测试与同步路径直接 `.json()` 解析，而 Todoist REST v2 官方错误体不保证 JSON（401/429 常为纯文本），凭证错误被误报「通道返回无法解析」且错归暂时失败。本轮修复：channel_failure_kind 增 linear 分支（RATELIMITED=Transient，其余=AuthRejected）+ todoist 分支（JSON 错误体无机器码字段，不冒充限流结论）；测试认证路径改先取原文再解析，非 JSON 错误体按 HTTP 状态分类纯函数 channel_text_test_error（401/403=凭证问题、429/5xx=暂时失败、其余透出状态与截断片段不下错误结论）；失败文案链补 Linear errors[0].message 提取；sync_todoist_tasks 增状态检查（todoist_status_error 按状态诚实报错）+ sync_linear_issues 增限流分支（「Linear 限流，请稍后重试」）。新增 3 个 Rust 单测 + test-channel-failure-classification.cjs 19 项（fmt 宽容正则断言）。cargo 363/363、Node 101 文件全绿。
- **Todoist/Linear 防回潮测试收口（2026-12-25 第三批）**：Todoist/Linear 接线散见 test-channel-config/test-connector-presets/test-cloud-presets 等五个测试文件但无专属防回潮（对照 Notion 有 test-notion-sync.cjs）。本轮新增 test-todoist-linear-sync.cjs 55 项，六段全链断言：①预设状态与分类归属（不得回退 planned 假入口）；②同步端点/纯函数/分发/上限常量/remote_id 形态/截断如实标注/解析单测；③认证自检端点/channel_text_test_error 分类单测/linear 限流=Transient/todoist 不冒充限流；④保存与同步 provider 白名单+建表迁移守护+前后端控制台 URL 白名单+云端本机可执行白名单；⑤前端下拉/标签/同步按钮/计数单位/凭证步骤/控制台直达；⑥i18n 四键各 7 列。纯测试无代码改动（cargo 363/363 复核），Node 102 文件全绿。
- **失败任务卡展示未核实原因（2026-12-25 第四批，P1-A 实机验收遗留收口）**：7129735 实机验收 P1-A 复测遗留「虚报建文件任务落未完成但卡片无规格要求的原因文字」——原因埋在详情页 result 全文里，卡片只有标题/状态。本轮收口数据通道与展示：TaskItem 增 `result: Option<String>` 字段，tasks_in_space/早报 recent/跨天续做三处 SELECT 全部带出 result 列（NULL 如实落 None 不编造，2 项新单测）；loadTasks 任务卡对 failed 且 result 含防编造看门狗「未真正完成：」前缀的任务渲染原因行（取首句经 taskUnverifiedReason 提取，esc 包裹，前缀走新键「未真正完成：{reason}」×8 语言；取不到原因句时如实退回「未完成」状态词）；既有库中历史虚报卡同样补显原因。防回潮 test-task-reason-card.cjs 18 项（结构/三 SELECT/单测在位/条件渲染只对 failed/esc 包裹/提取器/i18n 占位符）。cargo 365/365、Node 103 文件全绿。
- **B11 密钥真清除（2026-12-18 修复，任务包 2/4 信任线第一项，Issue #6/#8）**：断开通道清除钥匙串此前误清 provider 名键（如 provider:feishu——通道从不使用该键），真实密钥存于 credential_ref 键（provider:channel:{id}）断开后残留，与断开范围声明不符。修复：ChannelDisconnectScope 新增 credential_ref 字段（与保存写入键同源可核对），断开按此键真清除；测试断言清除键≠provider 名键（test-channel-config 反向断言旧病代码不得回潮）。cargo 304/304（+1 回归单测）、Node 37 文件全绿。
- **B8/B9 同步状态说真话（2026-12-18 修复，任务包 2/4 信任线第二项，Issue #6/#8）**：B8——本机连接器「同步」此前 indexDirectory 吞错后无条件 mark synced（失败也标已同步=状态撒谎）；修复：indexDirectory 返回真实成败（成功 true，空路径/扫描占用/用户取消/整理失败/中止 false），「同步」按钮只在成功后标记，失败如实 toast 不冒充；B9——通道保存与「测试认证」toast 此前报「已连接」，与状态词汇「仅认证通过」脱节；修复：播报对齐「认证通过」（缺权限独立态保留），且保存后对有真实同步路径的四通道（slack/feishu/wecom/notion）自动执行一次同步并如实汇报条数，同步失败不否定认证通过、结果行如实展示原因——用户保存即看得见数据，不用再找同步按钮。i18n 新键×2（认证通过/首次自动同步失败：，8 语言列齐全）。cargo 304/304（无 Rust 改动复核）、test-sync-honesty.cjs 22 项防回潮、Node 38 文件全绿。

## 九、连接与本地授权范式库（2026-12-18，业界调研）方法：调研业界成熟连接器产品的公开行为与通用实现惯例，提炼可验证的结构与口径，映射到哥白尼。已梳理：连接器状态机、本地授权与 CLI 安装纪律（欧美市场基准）两大类。

### 欧美市场基准模式

1. **会话权限 deny-by-default + 受信 origin fail-closed**：设备权限（USB/蓝牙/摄像头等）默认全拒；按 session 类型分允许清单（浏览器 webview 仅 fullscreen+剪贴板写，主应用另有通知/剪贴板读/纯音频）；只有受信主框架能获得权限，webview 子框架一律拒绝；origin 解析失败即拒绝（fail-closed）。→ 映射：Tauri capabilities 体系已等价覆盖当前形态；将来若嵌入浏览器视图（如打开网页预览），按此模式实现。
2. **外链授权四段式**（protocol/external-protocol-policy.js）：先分类（web 链接自动放行、内部 paseo: 协议应用内路由、仅 OS 外部协议需授权）→ 协议级持久化允许清单 + "Always allow X links" 复选框（默认 Cancel）→ 提示排队 + 同 URL 去重防风暴 → **generation guard**：重置清单时递增世代号，过期写入被丢弃；设置可查看/重置已允许协议。→ ~~挂账~~ ✅ 已落地（2026-12-18）：聊天消息渲染受控外链（http/https 点开直进系统浏览器；其他协议先授权，可"始终允许该协议"默认不勾选记住）；javascript/data/vbscript/file/blob/about 一律拒绝，http(s) 内嵌凭证一律拒绝；全应用只有 `cmd_open_external_link` 一条打开路径，不直接 shell open；确认框同 URL 去重；设置 › 资料与隐私 › 外链授权 可查看/逐项撤回/重置（重置世代号 +1，过期写入丢弃）；全部动作写审计，URL 过敏感键值脱敏。cargo 218/218（external_links 11 项单测）、test-external-links 54 项。
3. **CLI 安装纪律**（integrations/cli-install）：安装前状态查询（getCliInstallStatus）——已有可用 CLI 就不重复装；**绝不覆盖用户自装**（"Left a paseo CLI this app did not install"）；多 shell rc 分别处理（bash/zsh/fish）。→ 已核对：哥白尼 Ollama 安装走独立托管目录+候选优先级，安装入口仅在 wake=not_installed 时展示，等价满足；用户自装的 Ollama 永不被触碰。
4. **更新节奏**（features/app-update-pacing/rollout）：分批放量与节奏控制。→ ~~挂账~~ ✅ 已提前落地（2026-12-18，见下方第四批）：update_rollout.rs 稳定桶位分批放量，latest.json 可选 `rollout_percent`，未轮到如实展示放量态并写审计，fail-open 口径与门控一致，安装修复路径不被放量拦截。

### 连接器成熟范式已落地（f6886da + 7fa76aa）

说明卡+分步引导+状态徽标；成功/断开以连接名播报；断开确认范围声明；凭证边界如实（第三方失效去服务设置）。**断开范围声明（2026-12-18 落地）**：通道断开确认框三段式如实声明——只删什么（真实数量：索引条目/同步进度/凭证状态，cmd_get_channel_disconnect_scope 与删除同源可核对）、保留什么（本体对象与证据/任务/聊天记录/审计日志）、第三方口径（断开只影响本机）；删除审计带 scope 明细。**凭证拒绝独立态（2026-12-18 落地）**：成熟连接器账号状态机 active / reauthorization_required / disconnected 中的 reauthorization_required 已映射进哥白尼统一状态机——通道凭证被第三方拒绝落 auth_failed（统一态=授权过期），唯一恢复动作=重新填写凭证（既有"保存即重测"自动清态），网络/限流维持暂时失败可重试；「已连接但第三方账号缺权限」（permission_limited）已在此前批次落地。未搬：账号级 reauthorize 动作（数据同步开通时启用，当前凭证直连型通道重新保存凭证即等价）。

### 深链与本地授权成熟模式（2026-12-18 补）

1. **深链登录的偏执校验**：token 格式白名单 `^[A-Za-z0-9_-]{43,128}$`（base64url 43+ 位），不合格式直接拒；结构严格——不允许 username/password/port、host 恰为 auth、无 path、code/state 各恰好一个、总长上限 2048；三分类 auth/ignored/website，**格式不对的登录链接静默忽略只记 reason**（不弹窗不打扰，攻击面零感知）。→ ✅ 校验层前置落地（2026-12-18）：deep_links.rs 实现 `copernicus-connector://auth?code=…&state=…` 回调偏执校验——state 过严格白名单（base64url 43–128，本方生成格式可控）、code 过保守白名单（16–1024，第三方格式不统一只拒注入向量，与业界自有 token 口径差异已如实注明）、结构逐项拒绝（credentials/port/host/path/fragment/duplicate/missing/empty）、总长 ≤2048；三分类 auth/website/ignored，ignored 全部静默（reason 为机器标签，零用户可见文案，模块不弹窗不 spawn）；website 交 cmd_open_external_link 唯一打开路径，token 值不出模块（审计只记长度）。cargo 229/229（deep_links 11 项单测）、test-deep-links 45 项。
   → ✅ **OAuth 授权码交换链路接入（2026-12-18 第二批）**：发起 `cmd_start_channel_oauth` 登记并发 pending（同通道旧 waiting 自动作废，`cmd_cancel_channel_oauth` 可随时撤销）+ 本方 state 生成（64 位，过严格白名单，TTL 600 秒）；回调 `cmd_handle_deep_link` 唯一入口复用校验判定，state 必须匹配本方 pending（防 CSRF：state_unknown 拒绝；一次性消费：state_consumed 拒绝重放；过期：state_expired，TTL 10 分钟）；通过后向通道配置的 token endpoint 发起标准 OAuth2 授权码 form 交换（grant_type=authorization_code），交换客户端 no_proxy 直连（凭证请求不经代理，缩小 secret 暴露面）；token endpoint 白名单 fail-closed（https 任意主机，http 仅限本机回环 127.0.0.1/localhost——本地联测口径，如实注明）；access_token 只存系统凭证库 `channel:{id}:access_token`，交换成功通道回「未测试」由用户走既有「测试认证」确认，不冒充已验证；失败全部机器标签如实落审计（state_unknown/state_consumed/state_expired/channel_missing/secret_missing/http_<n>/not_json/no_access_token/store_failed），token/code/state 本体只记长度。**诚实边界：交换逻辑已用本地真实 HTTP 端点（loopback mock）验证请求 form 编码、状态码处理与响应解析，尚未与真实第三方 OAuth 服务联测**（需用户配置真实通道后实测）；授权页由前端经外链唯一路径进系统浏览器（密码不进客户端窗口），UI 发起入口随通道 OAuth 型预设开通时接入（当前 feishu/wecom/slack 为凭证直连型，无 OAuth 入口不画假按钮）。cargo 243/243（deep_links 25 项单测）、test-deep-links 76 项。
2. **最小版本门控**：getMinimumVersion() + 强制更新页，窗口钉住直到版本达标（"This version is too old to connect"）——连接协议失配宁可不让用，不出诡异行为。→ ~~挂账~~ ✅ 已提前落地（2026-12-18，见下方第三批）：version_gate.rs + cmd_get_version_gate，服务器 latest.json 可选声明 min_client_version，低于即前端钉住强制更新层。
   → ✅ **最小版本门控落地（2026-12-18 第三批）**：version_gate.rs 新增 `cmd_get_version_gate`——双源拉取 latest.json（与 updater 端点同源：服务器直连优先 + GitHub 兜底，no_proxy 直连 + 10 秒超时）→ 解析顶层可选 `min_client_version` 与 `version` → 本地语义版本比较（纯函数逐段比较缺段补 0，预发布标记截断，如 "0.7.0-beta.1"→[0,7,0]）→ 低于声明值即 gated=true，前端 boot 时异步检查（不阻塞启动），钉住全屏强制更新层（aria-modal、无关闭/稍后按钮，「宁可不让用」），层内直接可装走既有 cmd_install_update（修复路径不被门控拦截），更新完成自动重启。**口径差异如实注明**：门控生效仅在服务器明确声明且可解析时；不可达/字段缺失/格式异常一律 fail-open 放行并如实落机器标签（network/http_<n>/not_json）——与业界服务端协议失配 fail-closed 场景不同，桌面应用不因网络抖动绑架用户；门控是可用性闸门而非安全边界，不校验该字段签名，安装完整性仍由 tauri updater 的 minisign 签名保证。触发写审计（version_gate_triggered，只记版本号）。检查失败/未声明前端静默放行（零打扰）。cargo 259/259（version_gate 16 项单测，含 loopback 真实 HTTP 验证门控触发/达标/未声明/非 JSON/不可达/兜底端点/不可解析字段七类）、test-version-gate 27 项。
3. **敏感信息防泄漏**（网络层）：重定向剥 SENSITIVE_REDIRECT_HEADERS（authorization/cookie/x-api-key/...）；SENSITIVE_FIELD_PATTERNS（token/password/secret/apikey/credential/passphrase/*key）用于日志与序列化脱敏。→ ✅ 已落地（2026-12-18）：connection.rs 增 redact_key_value_pairs（键值对+Bearer/Basic 方案头，键名含 secret/token/password/authorization/credential/apikey/passphrase/cookie 或 *key 结尾）+ redact_secret_values（已知密钥值替换，<8 字符保守跳过）+ redact_for_storage 统一入口；通道 last_error 持久化与 channel_saved/channel_tested 审计全部过脱敏（此前保存/测试无审计记录，一并补齐）。cargo 207/207。
4. **登录走系统浏览器**：app 只经深链收 code/state 做交换，密码不进客户端窗口。→ 通道 OAuth 落地时遵循。

### 业界连接器能力清单（调研实录，2026-12-18 补）

业界服务端下发目录、客户端只留白名单的 schema 枚举：

**连接对象全集**（连接器目录枚举，9 个）：google_workspace、google_calendar、apple_calendar、android_calendar、apple_reminders、apple_health、notion、slack、file_system_macos。

**分层口径**：
- 账号型（OAuth）：google_workspace（聚合）、microsoft（记忆构建枚举）；OAuth provider 全集 google/apple/github/microsoft，系统授权实际只启用 google+microsoft，回调 scheme=`today-connector`（自定义深链）。
- Google 账号细粒度绑定：一次账号授权展开 4 个能力 bundle——gmail / google_calendar / google_drive / google_contacts；授权模式 multi_select + accountPolicy=same_account；账号目录带 maxGoogleAccounts 上限 + paging + accountSummary（totalCount/activeCount/attentionRequiredCount）。
- 设备型（本机 sync，无 OAuth）：apple_calendar、apple_reminders（CalendarEvents/Reminders capability）、apple_health、android_calendar、file_system_macos。

**账号/绑定状态机**：账号 active / reauthorization_required / disconnected；操作集 connect_capability / reauthorize / remove_account / add_account（账号级），disconnect_binding / replace_binding（绑定级）。

**设备/桌面能力连接器（desktopMock 枚举，19 个）**：accessibility（辅助功能）、battery（电池）、calendar（日历）、contacts（通讯录）、device（设备）、ghost（电脑控制）、location（位置）、macosScreen（屏幕）、macosClipboard/linuxClipboard/windowsClipboard（剪贴板）、mail（邮件）、messages（信息）、music（Apple Music）、notes（备忘录）、outlook（Microsoft Outlook）、reminders（提醒事项）、shell（终端与自动化）、system（系统）。

**国内生态通道（CN 版实证）**：
- 微信扫码授权：打开微信授权页 → 扫二维码 → 「等待授权中…」轮询完成连接（channels.wechatAuthorization 三态：open/waiting/完成）。
- 钉钉组织审批流（dingtalk.cliPermission 全流程）：连接时若组织管理员未开「允许成员通过 CLI 存取个人资料」，用户选择一位主管理员发送开通申请（sent/unknown/expired 三态回执），管理员开通后**返回应用重新连接即完成**——企业级连接器「组织授权先行」范式，个人 OAuth 覆盖不了的组织数据走这条路。
- Telegram 通道：授权链接生成 + requestNewLink。
- 设备面：安卓/鸿蒙设备计数与下载引导（downloadHarmonyosApp 等），鸿蒙是一等公民。
- 授权同意卡：connectors.authorization.consentBody「授权过程中可能使用你已验证的手机号码完成账号关联」——国内手机号实名体系下的账号关联口径。
- WPS/腾讯文档/ima 在本机该版本 bundle 中无痕（wps:0、腾讯文档:0）——**但用户实机截图证实线上目录已有**：办公协作分类下有金山文档|WPS文档、腾讯会议、企业微信、飞书、钉钉、腾讯文档、滴答清单、网易邮箱、QQ邮箱，加上全球的 Slack、Figma、Notion、Microsoft 365、Todoist、Linear、Dropbox（连接态卡片：图标+名称+一句话价值+右侧 ✓已连接/+可连接）。客户端 bundle 枚举只圈「客户端要参与」的连接对象（任务推荐等），纯服务端连接器不进客户端枚举——目录全靠服务端下发，新增零客户端改动。目录顶部分类：精选/办公协作/金融理财/学习资讯/生活出行/健康运动/智能硬件，「系统能力」独立分区。

**对哥白尼的映射**：一段码通道≈账号型（凭证一次粘贴，能力后续展开）；本机文件夹/日历文件≈设备型（local_folder 已有）；「已连接但第三方账号缺权限」独立态≈ reauthorization_required（数据同步开通时启用）；钉钉组织审批流≈ 企微通道将来遇到「管理员未授权」时的可借鉴交互；卡片一句话价值文案（"查找文档，整理和更新内容"式）与 ✓/+ 状态徽标已对齐（preset-badge）；~~连接目录由服务端发布 + 客户端白名单校验的形态值得 0.7 云端预设目录沿用~~ ✅ 已落地（2026-12-18，cloud_presets.rs + 前端合并渲染，详见 §三 与 §八）。~~国产预设扩展候选（按截图实证）~~ ✅ 已落地（2026-12-18）：腾讯文档、金山文档 WPS、腾讯会议、滴答清单、网易邮箱、QQ邮箱、钉钉 七个预设已入目录（全 planned 如实「正在接入」，详见 §三 与 §八）。~~全球预设扩展候选（按截图实证）~~ ✅ 已落地（2026-12-18 第二批）：Figma、Todoist、Linear、Dropbox 四个预设已入目录（全 planned 如实「正在接入」，详见 §三 与 §八），全球实证清单至此全部进目录。

### 三应用范式速查

| 场景 | 业界惯例 | 哥白尼落地 |
|---|---|---|
| 连接前告知 | 说明卡+真实步骤 | ✅ 说明卡+分步引导 |
| 状态播报 | 以连接名播报已连接/已断开 | ✅ 2026-12-18 落地 |
| 凭证失效独立态 | reauthorization_required | ✅ 落地为 auth_failed（2026-12-18） |
| 断开范围声明 | 只删什么/保留什么/第三方失效口径 | ✅ 通道断开三段式声明+真实数量（2026-12-18） |
| 会话权限 | deny-by-default+受信 origin fail-closed | Tauri capabilities 等价覆盖 |
| 外链授权 | 四段式+generation guard | ✅ 已落地 |
| 深链/OAuth 校验 | token 白名单+结构严格+静默忽略 | ✅ 已落地 |
| 版本门控 | min version 强制更新页 | ✅ 落地（2026-12-18） |
| 更新节奏 | 分批放量 rollout | ✅ 落地（2026-12-18） |
| 敏感信息 | 重定向剥敏感头+字段脱敏 | ✅ 已落地 |
| CLI 安装 | 状态查询先行+不覆盖自装 | ✅ 已落地 |

## 十、全量盘点（2026-12-18，用户要求细致检查）：没做 / 半做 / 做了没测 / 越界

> 依据：全量测试矩阵（cargo 291/291、Node 32 文件全绿）+ 三份产品文档（0.6.0 产品定义 / V3.0 / 路线与验收）逐章对照 + 自动化巡检 HANDOFF 续15–48 留档。按用户拍板：V1=桌面 AI 助手（Windows+Mac），操作系统能力出范围。

### ① 没做（V1 范围内、已承诺未交付）
| 项 | 依据 | 状态 |
|---|---|---|
| Ollama 一键安装全流程实机验证 | 产品定义·发行与收费 | Windows zip / mac brew 链路需无 Ollama 干净机实测（本机已装） |
| 通道 OAuth 真实第三方联测 | 产品定义·深链与 OAuth 注记 | 交换链路已用本地 HTTP 端点验证；真实飞书/企微/Slack OAuth 服务联测需用户配真实通道 |
| Mac 包 + Mac 实机验收 | 产品定义·当前边界 | intel-mac run 50144033111 已成功出 DMG（ref=0f0c170）；按新分支头重建+原机五项验收（启动/TCC/扫描/连接器/卸载）待执行 |
| 热更新「拉取→安装」全链路 | 产品定义·发行与收费 | 0.6.0 只能验证「检查更新」路径；真实安装待下一版本号 |
| 双平台签名 | 产品定义·发行与收费 | Windows 未代码签名；Mac 未 Developer ID 签名+公证——正式发行前置 |
| 夜间整理三态 | V3.0 §五 0.6.0 注记 | ~~检查点断点恢复、渲染/编译时让出资源、移动盘离线/网络中断/磁盘不足如实降级~~ ✅ 2026-12-18 落地：检查点=扫描层 index_scan_progress 既有断点（夜间增量重扫同链路）；让出资源=spawn_scheduled_rescan 新增 yield_when_active——夜间窗口内每个来源重扫前探测系统空闲，用户回来（空闲<3 分钟）即停剩余来源并写 nightly_rescan_yielded 审计；离线源=run_maintenance 重扫前逐个探测授权目录，不可达的如实记入夜间报告（「来源暂不可达，本轮跳过」）+ nightly_sources_offline 审计，上次有效记录保留，恢复在线由断点续扫继续。test-nightly 74 项（+9 三态断言）、Node 32 文件全绿、cargo 291/291 |

### ② 半做（已有底座、缺完整闭环）
| 项 | 已有 | 缺 |
|---|---|---|
| 在线连接器执行路径 | 目录 25 个预设 + ICS/EML/本机文件夹/Slack/飞书消息/企微通讯录/Notion 页面/Todoist 任务/Linear 议题真实路径 | ~~Notion 全 planned~~ ✅ 2026-12-18 接线官方 Search API（详见 §三）；~~Todoist/Linear planned~~ ✅ 2026-12-21 接线官方 REST/GraphQL（详见 §三）；钉钉/腾讯会议/腾讯文档/WPS/网易/QQ 邮箱/Google/M365/Zoom/Figma/Dropbox 全 planned |
| 通道数据进本体 | source_items 统一来源项+游标+撤权清理 | ~~通道数据→本体证据/冲突/待确认界面~~ ✅ 2026-12-18 落地：channel_ontology.rs——待确认条目来自 source_items 真实同步数据，用户逐条勾选确认才写入个人本体（人工确认态 confidence=1.0+metadata 回填+审计）；同名事实跨来源撞名落显式冲突表（不自动合并），裁决二选一（保留本体版本/采用通道版本+previous_source 留痕）全程审计；前端面板入口在通道卡，15 语言键×7。cargo 298/298、node 36 文件全绿 |
| 在线写操作 | 审批闸门+审计底座 | 只读闭环未完成前不开放（发消息/建会议/改文档） |
| Storage Manager | 库/向量/模型占用查看+失效向量清理 | ~~模型卸载、库压缩~~ ~~卷剩余容量~~ ~~大型缓存清理预览~~ ✅ 全部落地（卷容量 8951acc；模型卸载=Ollama 官方 keep_alive=0 口径、不可达/失败如实报原因；库压缩=VACUUM 独立连接 spawn_blocking+前后字节数如实返回；失效缓存清理预览此前已有）。**库迁移如实保持未做**：换数据目录涉及文件搬移与运行中连接重开，V1 不承诺不画假入口 |
| 夜间早报 | 晨报生成+延后通知 | ~~逐条查看证据~~ 第一步已做（2026-12-18：早报条目化——待审批/运行中真实计数（为 0 不渲染行）+ 最近任务逐条点击走既有任务详情证据路径（结果/产物/验证记录），数据全部来自 cmd_get_morning_report 真实返回，不画假按钮）；~~推迟/纠错/关闭同类建议的完整交互~~ ✅ 已做（0ecb9d5，2026-12-18 落地，2026-12-25 台账补账：推迟=当天折叠为一条且展开入口常在（数据在库）、纠错=空/超长拒绝且如实告知不自动改动生成逻辑（不画假承诺）、关闭同类=list 建议过滤被关闭类别且设置页可查可恢复；三动作全走真实命令+审计，test-morning-report 防回潮） |

### ③ 做了没测（已交付、缺人工/实机证据）
| 项 | 自动回归 | 缺的证据 |
|---|---|---|
| GUI 人工点击验收 | 全部功能有 Node/业务旅程自动回归 | 多项文档明确「未代替 GUI 验收」——需实机逐屏点验（本机待 sfc /scannow 修复后做） |
| 用户试用测试 | — | 规划的 5 人×3 跨天任务、≥12 个无需重新交代背景——未组织 |
| 真实账号端到端 | 契约测试+脱敏单测 | 三通道真实 Key 的同步/权限探针实跑 |
| 视觉像素级审查 | — | 0.5.0 起一直未做（独立桌面环境限制） |

### ④ 越界（超出当前版本计划但已交付——如实入档，不回撤）
| 项 | 原计划 | 实际 |
|---|---|---|
| 最小版本门控 version_gate | 挂账 0.7 | 2026-12-18 提前落地 ✅ |
| 更新放量 rollout | 挂账 0.7 | 2026-12-18 提前落地 ✅ |
| 外链授权四段式 | 挂账待可点击外链 | 2026-12-18 提前落地 ✅ |
| 云端预设目录 cloud_presets | 挂账 0.7（服务端目录发布范式） | 2026-12-18 提前落地 ✅ |
| 深链校验+OAuth 交换 | 挂账待 OAuth 上线 | 2026-12-18 提前落地（真实联测未做，见①） |
| 通道 permission_limited / auth_failed 独立态 | 挂账待真实数据同步 | 2026-12-18 随三通道同步一并落地 ✅ |

> 越界处置原则（用户拍板）：不回撤代码，产品定义文档补记；提前交付项在对应版本号发版时随包验证。
