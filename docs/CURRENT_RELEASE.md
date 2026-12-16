# Copernicus 当前交付

当前统一版本为 **0.4.0 RC2**。

当前发行与下一产品规划分别管理。

1. `Copernicus_0.4.0_产品定义.md`。0.4.0 RC2 发行快照。
2. `Copernicus_0.4.0_技术架构.md`。0.4.0 RC2 技术快照。
3. `Copernicus_0.5.0_产品定义.md`。下一产品版本定义，尚未发布。
4. `CURRENT_RELEASE.md`。当前发行状态。

0.4.0 的构建与验收继续遵循 `Copernicus_0.4.0_版本状态机.md`。2026-12-16 用户授权解除该状态机在进入 S6 前的开发冻结，0.5.0 从产品定义转入实施计划与功能开发。0.5.0 尚未发布，安装包版本与发行状态仍未启动；规划能力不代表已交付。

其他带 0.2、0.3.0、0.3.7、V2 或 V3 标识的文件均为历史记录或设计来源，不代表当前安装包。

## 平台状态

| 平台 | 构建 | 签名 | 原机验收 |
| --- | --- | --- | --- |
| Windows x64 | 本机 NSIS 已构建 | 未签名 | 已完成替换安装与核心流程验收 |
| Intel Mac x86_64 | 托管 Runner 阻塞，自托管流程已准备 | 未签名、未公证 | 待 DMG 与用户 Intel Mac 验收 |

## 唯一哈希规则

每个平台只记录当前 0.4.0 RC2 产物的一个 SHA-256。新构建替换旧构建时，先更新安装包，再更新本文件中的哈希。历史验收文档中的旧哈希不作为当前交付依据。

- Windows x64 SHA-256：`FF8FBB7307D87B3EE2BB02B3C1EDCFD4FE4356A506D886912D2B06097BD96BA2`
- Intel Mac x86_64 SHA-256：DMG 构建完成后填写

## 本机 AI 分发

Copernicus 0.4.0 不内置 Ollama 或模型。用户只需安装一次 Ollama，后续启动自动复用。没有 Ollama 时可以继续使用文件、本体和连接器功能，也可以配置云模型。

## 当前提交

Windows 与 Intel Mac 必须从同一个 Git 提交构建。发布标签为 `v0.4.0-rc.2`。只有两个平台产物、架构校验和哈希均完成后，才创建统一预发布。

RC2 标签指向功能提交 `5b5029c4d1efbd9cfdb395d3c8ad18460cf8116e`。Windows 安装包由该功能提交对应源码构建。后续仅修改发布文档，不改变 RC2 二进制源码。Intel Mac 必须检出同一 RC2 标签构建。

## 0.5.0 实施决策（2026-12-16）

用户授权解除 `Copernicus_0.4.0_版本状态机.md` 在进入 S6 前对 0.5.0 的冻结限制，0.5.0 进入实施阶段。实施顺序、能力闸门与验收门槛见 `Copernicus_0.5.0_实施与验收计划.md`。

该决策不改变 0.4.0 的任何发行事实：0.4.0 RC2 仍是当前唯一公开版本，版本状态机仍停在 S4 · Intel Mac 构建，Windows 唯一哈希与 RC2 标签均保持不变。

仓库版本号已升为 0.5.0（`package.json`、`Cargo.toml`、`tauri.conf.json` 及前端缓存参数），用于 0.5.0 开发。此版本号变更不影响已发布的 0.4.0 RC2 安装包：RC2 的哈希与标签对应历史提交 `5b5029c4d1efbd9cfdb395d3c8ad18460cf8116e`， Intel Mac 仍必须检出该标签构建。

0.5.0 实施进度：阶段 0（统一连接状态机 `src-tauri/src/connection.rs`，14 状态 + 唯一恢复动作 + 合法转换表 + 配置信号推导）已完成。阶段 1 连接应用映射已完成前后端：`cmd_list_connection_objects` 把既有 ICS/EML 连接器与飞书/企业微信/Slack 通道映射为统一连接应用对象，`preset_id` 对齐前端预设目录，状态由配置、系统凭证与最近测试结果推导；设置页新增"连接总览"，按状态机渲染连接应用，恢复按钮只接真实执行路径（连接器测试/编辑、通道认证测试/编辑），已连接与无路径状态不渲染按钮，`detail` 透传真实 `last_error` 与空文件夹说明。阶段 2 本机权限引导的后端契约已落地：新增 `src-tauri/src/permissions.rs` 基础能力目录（桌面/文档/下载/其他文件夹 + 命令行与自动化 + 屏幕捕获）与 `permission_grants` 授权位表；`cmd_list_permission_capabilities` / `cmd_set_permission_grant` 已注册；状态由授权位与真实信号（默认文件夹存在性）推导；屏幕捕获当前没有执行路径，标记为 `unsupported_platform` 并拒绝授权，不提供假授权入口；文件夹授权只记录授权位、不自动扫描，已索引数据的撤权仍走"我的资料"既有路径。质量门：Rust 127 项测试、14 项 Node 回归全绿。阶段 2 的基础能力清单界面已落地：设置页新增"基础能力授权"，按项渲染能力、读写范围与统一状态徽标（8 语言），授权/跳过/撤销写授权位后即时刷新；命令行授权位已接入真实执行闸门——`run_cli_adapter` 未授权时拒绝执行，授权之外每次执行仍受既有 L2/L3 审批控制。阶段 2 的 Windows 实机逐项授权/跳过/撤销验收尚未完成。阶段 3 设备对象已完成前后端：`init_schema` 新增 `devices` 表，本机设备身份持久化在 settings（键 `local_device_id`，缺失即"身份丢失"），`register_local_device` 在启动/刷新时 upsert 本机行（真实平台、架构、能力快照 `["chat","file_index","cli_execution","connector_sync"]`——只登记已交付的真实执行路径）并重置 removed；`cmd_list_devices` 先刷新本机心跳再返回设备视图，本机应用正在运行即在线，远端设备按最近在线时间（15 分钟窗口）推导；`cmd_remove_device` 拒绝移除本机、远端标记 removed 并写 `device_removed` 审计，重新登录可恢复；`ensure_device_dispatchable` 派发闸门拒绝未知、已移除、身份丢失与离线设备，避免"离线却报成功"；身份丢失与普通离线分开提示。设置页新增"设备"区块渲染设备卡片（名称、平台·架构、统一状态徽标、能力、最后在线），本机不提供移除按钮，远端移除接真实命令并刷新。顺手修复：连接器"空文件夹"detail 改为稳定键 `detail_connector_empty_folder`，前端翻译显示。质量门：Rust 135 项测试、15 项 Node 回归全绿（含新增 8 项设备测试与 test-devices.cjs）。未来设备（Intel Mac/移动端/浏览器扩展/受控云电脑）尚未有真实客户端接入，不在设备表伪造记录；远程任务的停止/接管与回执属于阶段 4/5，尚未实现。阶段 4 连接 Agent 已完成前后端（提交 4d6ca83，仅本地提交）：cli_adapters 表新增 work_dir/permission_tier/budget_calls/budget_used/disabled 列（CREATE TABLE 与旧库 ALTER 兜底双路径），tasks 表新增 agent_id 列；三档权限真实执行路径——read_only 在 run_cli_adapter 入口拒绝执行、workspace 档位对参数中真实存在的目标路径做组件级目录包含校验（目录外拒绝并报"目标在授权目录之外"）、full_access 不限路径但每次执行强制升 L3（needs_double_confirm 强化确认，复用既有审批闸门）并写 agent_full_access 审计；预算按真实可核对的执行次数计（model_calls 无 token 计量，不冒充 token 单位），预算用尽拒绝执行、进程真实运行过才累加；每次执行登记 running 任务（agent_id 挂链）并在结束写回 completed/cancelled 结果，任务记录保留可核对；新增 cmd_set_cli_adapter_tier（切换档位、workspace 必须绑定真实目录）与 cmd_revoke_cli_adapter（置 disabled、清授权目录、停止未完成任务为 cancelled、写 agent_revoked/agent_task_stopped 审计），切换档位/撤权即停止受影响任务（哲学⑥）；新增 cmd_list_agent_objects 把 CLI 适配器映射为统一连接 Agent 对象（复用 connection.rs 状态机：撤权→disconnected、只读未绑定目录→awaiting_authorization/finish_authorization、健康→connected、程序或目录失效→temporarily_failed/retry，健康说明如实标注"版本探测未实现"）。设置页"设备"后新增"Agent"区块：卡片显示状态徽标、档位与授权目录、预算 used/limit、最近任务、撤权按钮（connected）与三档切换按钮（走 cmd_set_cli_adapter_tier 后刷新），full_access 卡片显示诚实警示"本地进程没有操作系统级沙箱隔离，不提供任意磁盘与网络隔离；安全边界依赖审批闸门与参数白名单"，未接入时显示空态；languages.js 新增 20 个 8 语言键。质量门：Rust 146 项测试（新增 11 项 agent_tier_tests）、Node 16 项回归（新增 test-agent-objects.cjs）、cargo fmt --check、cargo check 全绿；仅余 2 个 0.4.0 遗留 dead_code 警告。诚实边界：健康检测仅校验程序与工作区存在性，未实现安装/登录/版本探测（失败状态映射为 temporarily_failed 并如实说明）；Agent 目前仅覆盖本机 CLI 适配器，远程 Agent 接入未做；Windows 实机界面验收未做。0.5.0 功能尚未全部交付，新构建安装包不应描述为 0.5.0 正式版。

Windows 仍为优先平台。Intel Mac x86_64 必须生成 DMG 并在用户 Intel Mac 原机完成验收，Windows 不代替 Intel Mac 发行验证。
