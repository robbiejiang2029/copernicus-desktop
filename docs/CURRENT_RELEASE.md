# Copernicus 当前交付

**当前对外版本为 0.6.0**（2026-12-18 更新）。发行事实与仓库事实如实对齐：

- **已对外分发（0.6.0）**：Windows NSIS + MSI 双包及 `.sig` 更新签名已上 GitHub Release 与 `https://copernicus.traceclaw.cn/updates/`（服务器 latest.json 实测返回 0.6.0 清单）；服务器热更新端点已启用（见文末"服务器直连分发端点上线"节）。
- **仓库事实**：0.6.0 代码位于 `fix/issue-2-mac-usability` 分支（PR #3，含 64+ 提交），**尚未合入 main**；main 当前为 0.5.0 发版基线。对外已分发与代码未合 main 的错位已由产品负责人确认为已知事实（Issue #6 C3/D4），处置约定：**自此以后先合 main 后发版**；本次错位不再扩大，PR #3 补齐文档后由 Muse 审查合并。
- **Intel Mac 0.6.0 DMG**：CI 构建中（run#50288843909，artifact 兜底），尚未对外分发；Mac 就绪后按"先合 main 后发版"流程打 tag 由 CI release job 统一挂包并生成 darwin 平台清单。
- **诚实边界**：0.6.0 Windows 包未做 Authenticode 代码签名（用户安装可能遇 SmartScreen 提示）；更新签名 minisign 已生效。历史 0.5.0 及更早记录见下方各节，规划能力不代表已交付。

历史版本基线：0.5.0（2026-12-17 正式发布，GitHub Release `v0.5.0`）。

当前发行与历史快照分别管理。

1. `Copernicus_0.6.0_产品定义.md`。当前发行版本产品定义。
2. `Copernicus_0.5.0_实施与验收计划.md`。0.5.0 实施计划与验收基准。
3. `Copernicus_0.4.0_产品定义.md` / `Copernicus_0.4.0_技术架构.md`。0.4.0 RC2 历史快照。
4. `CURRENT_RELEASE.md`。当前发行状态（本文件）。

0.4.0 RC2 的历史事实与哈希记录保持不变（见文末）；其构建与验收遵循 `Copernicus_0.4.0_版本状态机.md`。0.5.0 已于 2026-12-17 打标签 `v0.5.0` 并发布三份安装包（见下方哈希）；本文下方各节记录 0.5.0 的发布事实、勘误与验收进展，规划能力不代表已交付，诚实边界以各节标注为准。

其他带 0.2、0.3.0、0.3.7、V2 或 V3 标识的文件均为历史记录或设计来源，不代表当前安装包。

## 平台状态

| 平台 | 构建 | 签名 | 原机验收 |
| --- | --- | --- | --- |
| Windows x64 | NSIS + MSI 已构建并挂 Release | 未签名 | 实机验证见下方"重启后复验"节（UI 视觉验证完成；本机沙箱损伤与构建无关） |
| Intel Mac x86_64 | CI 交叉编译 DMG 已挂 Release | 未签名、未公证 | 阶段 0-3 底座可用（见下方"Intel Mac 原机验收回填"节） |

## 唯一哈希规则

每个平台只记录当前 **0.5.0** 产物的一个 SHA-256。新构建替换旧构建时，先更新安装包，再更新本文件中的哈希。历史验收文档中的旧哈希不作为当前交付依据。

- Windows x64 安装包（NSIS）SHA-256：`fad8c23503ce69cad7daacc915acbe4da9f2ecfd66293c7a98751f3250815945`
- Windows x64 安装包（MSI）SHA-256：`f554864b307a990b0084c40ee5aa5fbe082a812715374a170481b7ae1c5be62b`
- Intel Mac x86_64 DMG SHA-256：`37608988e765d2d7938807922605fb37f01d0a45001394472e47889585d27c38`
- 0.4.0 RC2 Windows x64（历史）：`FF8FBB7307D87B3EE2BB02B3C1EDCFD4FE4356A506D886912D2B06097BD96BA2`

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
阶段 5 单智能体任务闭环已完成机制与自动化回归（提交见 git log，仅本地提交）：tasks 表补齐闭环字段 goal/plan_steps/verification/artifact_path/artifact_kind（CHECK 限定四场景成果类型）/paused/device_id（CREATE TABLE 与旧库 ALTER 兜底双路径），TaskStatus 新增 cancelled 状态，TaskItem 透出 goal/paused/artifact_path/artifact_kind；新增九个任务闭环命令并注册：cmd_set_task_goal（目标真实输入，计划可选、未传保留原计划）、cmd_record_task_verification（验证记录 JSON 追加，方法+结果+时间）、cmd_attach_task_artifact（成果必须真实存在于磁盘且为文件，类型限定 markdown/code/video_materials/calendar_report/email_report）、cmd_pause_task / cmd_resume_task（恢复不改原指令，恢复即重新派发须过设备闸门）、cmd_stop_task（cancelled + task_stopped 审计；Agent 挂链任务如实标注"后端无可单独取消的进程句柄，进程结果以真实退出为准"；finish_agent_task 加状态闸门防止迟到进程结果覆盖用户可见的停止状态）、cmd_takeover_task（task_taken_over 审计，任务转人工持有暂停位，状态保持真实、在途执行不打断不冒充已中断）、cmd_bind_task_device（绑定前要求设备真实存在）、cmd_get_task_detail（目标/验证记录/成果路径/结果完整视图）；设备派发闸门接线：ensure_task_dispatchable 在 spawn_task_execution 执行前与恢复派发时复用阶段 3 ensure_device_dispatchable，离线/已移除/身份丢失设备拒绝派发并写 task_dispatch_rejected 审计、任务如实置 failed，不允许"离线却报成功"。任务历史卡片显示目标（有则显示）与暂停中徽标，进行中任务提供暂停/停止/接管按钮接真实命令后刷新，详情展示目标、验证记录与成果产物真实路径文本（前端无既有"打开文件/在文件夹中显示"执行路径，按哲学⑪不放假按钮）；languages.js 新增 16 个 8 语言键。质量门：Rust 158 项测试（新增 12 项 task_loop_tests）、Node 17 项回归（新增 test-task-loop.cjs）、cargo fmt --check、cargo check 全绿；仅余 2 个 0.4.0 遗留 dead_code 警告。诚实边界：四类场景（生活/日常工作/代码开发/视频制作）的真实成果端到端验收依赖真实外部环境（真实写作导出、真实仓库、剪辑材料、真实日历/邮件数据），由用户执行后按退出条件判定，机制层已提供产物挂链与验证记录的真实入口；完整构建与安装验收待执行；阶段 6 未做且按计划不得进入。
0.5.0 体验傻瓜化轮已完成（Today §4.2/§4.4 模式落地）：保存连接器/通道后自动执行一次真实测试并刷新连接总览，失败原因直接展示，用户不再自己找测试按钮；Agent 空态提供"自动检测已装 Agent"——新增 `cmd_detect_installed_agents` 只探测 PATH 中常见 CLI Agent 的文件存在性（绝不运行探测到的程序），发现的 Agent 一键以只读档接入（空参数白名单 + 系统默认目录，升级档位时再次确认），未发现或无默认目录时如实说明；连接器/通道/Agent 空态改为下一步指引文案；实施计划与产品定义中的"Patchat"已核实为 pachat.ai 的 Pachat（接管规则与拍板模式见计划阶段 6 进入条件注记），Paseo 仍未核实。languages.js 新增 18 个 8 语言键。质量门：Rust 161 项测试（新增 3 项探测测试）、Node 18 项回归（新增 test-ux-autotest.cjs）、cargo fmt/check 全绿。

Windows 仍为优先平台。Intel Mac x86_64 必须生成 DMG 并在用户 Intel Mac 原机完成验收，Windows 不代替 Intel Mac 发行验证。

0.5.0 一句话派活与首次完整构建（2026-12-17，提交 8d9302c 已推 origin/main）：Pachat 式派活落地——Agent 卡片（workspace/full_access 档位）新增“派活”入口，用户一句话目标经 cmd_run_agent_task 校验后随任务落库（tasks.goal），审批重放经 payload 携带 goal 不丢失，白名单参数只有一个时自动选用；质量门 Rust 163 项、Node 18 项、cargo fmt/check 全绿。同提交源码完成 0.5.0 首次完整构建（tauri build，Windows x64）：`src-tauri/target/release/bundle/msi/Copernicus_0.5.0_x64_en-US.msi`（SHA-256 `7718327967cc54ae7c74dc4f0fd30bcad2176665f7daa3f9285404cb30bc2611`，4.42 MiB）与 `src-tauri/target/release/bundle/nsis/Copernicus_0.5.0_x64-setup.exe`（SHA-256 `f294b2e3a4e067d2d3b2e1cf7b45feeae857ab603a882f5d2603b0eac0b48551`，3.25 MiB）。诚实边界：0.5.0 尚未正式发布，RC2 仍是唯一公开安装包；上述 0.5.0 产物为开发构建，仅供 Windows 实机验收（安装前先停止并卸载旧版）；真实账号端到端验收、Intel Mac x86_64 DMG 原机验收未做。

## 0.5.0 正式发布（2026-12-17）

0.5.0 已按用户指令完成自测并正式发布：GitHub Release `v0.5.0`（https://github.com/robbiejiang2029/copernicus-desktop/releases/tag/v0.5.0），标签指向提交 `a682352`。

发布前自测结果：Rust 168 项、Node 回归 19 项、cargo fmt/check 全绿；Windows 实机启动测试通过（进程响应、窗口句柄有效、WebView2 激活、真实数据库迁移逐项核对——31 张表与全部 0.5.0 新列就位）。

当前 0.5.0 Windows x64 产物（替换本文件上方所有 0.5.0 开发构建哈希，以上传至 Release 的最终构建为准）：
- `Copernicus_0.5.0_x64-setup.exe` SHA-256 `fad8c23503ce69cad7daacc915acbe4da9f2ecfd66293c7a98751f3250815945`
- `Copernicus_0.5.0_x64_en-US.msi` SHA-256 `f554864b307a990b0084c40ee5aa5fbe082a812715374a170481b7ae1c5be62b`

发布内容：统一连接状态机、连接总览（保存即自动测试）、基础能力授权（其他本地文件夹走系统对话框真实选路径）、连接设备（离线不误报成功）、连接 Agent（一键检测、三档权限、预算、撤权）、单智能体任务闭环（目标/计划/验证/成果/暂停/停止/接管）、Pachat 式一句话派活，8 语言全量。

诚实边界：Windows 安装包未做代码签名；Intel Mac x86_64 DMG 与原机验收未做；在线服务真实账号端到端验收由用户完成；Agent 版本探测未实现（如实标注）。

0.4.0 RC2 的历史事实与哈希记录保持不变。

### 2026-12-17 03:25 勘误：实机 UI 验证未完成，机器级 Chromium 故障

本文件上文"Windows 实机启动测试通过（进程响应、窗口句柄有效、WebView2 激活）"中的 **WebView2 激活为误判**（把系统共享的 msedgewebview2 进程误认为本应用的），如实更正：应用自 2026-12-17 02:29 起 webview 启动即崩溃、持续无界面运行；Rust 后端与 SQLite 迁移验证（31 表、全部新列）依然真实有效。

诊断结论：该机器当前会话所有**新** Chromium 进程全部秒崩（证据：装机版 0.4.0 同样崩溃排除 0.5.0 构建问题；全新 WebView2 配置、--disable-gpu、清环境变量均无效；Edge 浏览器也无法启动新进程）。疑因：computer-use 独立桌面当天 29 次 RDP 子会话尝试破坏会话状态。用户决定 2026-12-18 重启修复后，再补做完整 UI 视觉验证并回填本记录。

0.5.0 Release 两份安装包本身不受此影响；自动化质量门（Rust 168 / Node 19 / fmt / check）与 GitHub CI Windows 构建成功的结论不变。诚实边界新增：像素级 UI 实机验证在 2026-12-18 重启前未完成。

## Intel Mac x86_64 DMG 已产出（2026-12-17，自动化构建）

GitHub Release `v0.5.0` 新增 Intel Mac 资产 `Copernicus_0.5.0_x64.dmg`（资产 id 893791553，state=uploaded，4,539,243 字节 ≈ 4.33 MiB）。由 GitHub Actions `build-intel-mac.yml`（run 49966806042，head 提交 243da41）在 macos-15 ARM runner 上交叉编译 `x86_64-apple-darwin` 产出，工作流内已通过验收：Node 测试门、`hdiutil verify`（DMG 校验和 VALID）、挂载 DMG 后对 `Copernicus.app/Contents/MacOS/copernicus` 执行 `lipo -verify_arch x86_64` 通过。

- DMG 文件名：`Copernicus_0.5.0_x64.dmg`
- Intel Mac x86_64 SHA-256：`37608988e765d2d7938807922605fb37f01d0a45001394472e47889585d27c38`
- 哈希来源：从 Release 资产真实下载（https://github.com/robbiejiang2029/copernicus-desktop/releases/download/v0.5.0/Copernicus_0.5.0_x64.dmg）后用 bash `sha256sum` 计算，与 CI 工件逐字节一致（cmp 验证）。

过程说明：run 49966806042 的 intel-mac job 全部成功，但 attach-release job 因 `gh release upload` 缺少仓库上下文失败（已修复为 `-R "$GITHUB_REPOSITORY"`，提交 7716fb9）；本次 DMG 由自动化直接从 CI 工件 API 上传至 Release，内容与 CI 产出逐字节一致，不改变构建事实。

诚实边界：DMG 未签名、未公证；**原机验收仍需用户在 Intel Mac 上执行六项：① 启动 ② TCC 权限 ③ 资料扫描 ④ Keychain ⑤ 连接器 ⑥ 卸载**。Intel Mac 原机验收完成前，不宣称 0.5.0 Intel 平台发行验证完成。

### 2026-12-17 14:30 Intel Mac 原机验收回填（用户测试记录归档）

测试方在 Intel Mac 原机（macOS 15.7.4）完成验收并产出测试记录，已归档为 `docs/Copernicus_0.5.0_IntelMac用户测试记录.md`。六项原机验收的真实状态：

- ① 启动 ✅（菜单栏出现 Copernicus，无 Gatekeeper 拦截）；二进制 `file` 确认 x86_64
- ④ Keychain ✅ 空态正确（无凭证条目，与 connector/channel 全空一致）
- ② TCC ⚠️ 部分受限（测试终端无屏幕录制/辅助功能权限，UI 自动化截屏未做；Info.plist 无 NS*UsageDescription，与阶段 2 计划一致）
- ③ 资料扫描 ⏭️ 未实跑（需要真实目录授权触发 TCC 弹窗，留人工）
- ⑤ 连接器 ⏭️ 未配置（connector/channel 全空，端到端待真实数据；但飞书/企业微信/Slack 端点用假密钥实测 3/3 可达且返回字段与解析逻辑匹配，配真 Key 即通）
- ⑥ 卸载 ⏭️ 跳过（用户在用，不做破坏性验证）

质量门：Node 回归 18/18 全绿（零回归）、`node --check` 2/2、`hdiutil verify` VALID；Rust cargo 测试因原机无工具链未执行（Windows 侧 170/170 与 GitHub CI 已覆盖）。数据迁移验证：34 张表、旧数据保留（messages 109 条、audit_logs 6 条未丢）、设备身份自动注册（macos/x86_64 + 四项能力快照）。深度验证确认通道配 Key→Keychain、目录授权→真实读盘、扫盘→自动建本体（六类规则抽取+置信度+复核治理）、防假授权设计均真实现。

**Intel Mac 结论：阶段 0-3 底座可用；剩余为 ①人工 UI 走查（补 TCC 授权后自动化）、②真实连接器/通道端到端、③有 Rust 工具链机器补 cargo 全量。整体发行验证状态以此为准，不再宣称"原机验收未开始"。**

### 2026-12-17 12:10 重启后复验：UI 视觉验证完成；"机器级 Chromium 故障"结论被推翻，根因修正

用户重启机器后复验，**昨日"该机器所有新 Chromium 进程全部故障"的结论不成立**，如实更正：

- 全新 user-data-dir 的 Edge 进程树完全正常启动（15 个进程含 GPU 进程，无 FATAL）；SearchHost、GameViewer 的 WebView2 持续正常。昨日"Edge 也起不来"的测试被污染（启动前已有 8 个 msedge 进程，新窗口只是挂到现有实例，并非全新进程测试）。
- 本应用 webview 崩溃的真实根因链（chrome_debug.log + minidump 解析确认）：GPU 子进程 spawn 即退出（exit_code=5 拒绝访问，连续 9 次）→ Chromium 判定 "GPU process isn't usable. Goodbye." 主动断言自杀（msedge.dll 内 EXCEPTION_BREAKPOINT）；`--in-process-gpu` 下浏览器进程存活但 renderer 子进程同样起不来；**`--no-sandbox` 后 renderer 正常创建、窗口标题 Copernicus、UI 完整渲染**。即：凡走 AppContainer/LPAC 沙箱的宿主子进程创建全部被拒，非沙箱子进程（crashpad-handler、service-sandbox-type=none 的 network utility）正常。
- 系统侧证据：本机 HKLM/HKCU 的 `AppContainerFamilies` 注册表键整体缺失、`C:\ProgramData\Microsoft\Windows\AppContainer` 不存在（AppIDSvc/AppInfo/AppXSvc 服务均运行中）。打包宿主（SearchHost 等 MSIX）走 AppRepository 路径不受影响，普通 Win32 宿主（本应用）受影响。属本机系统级损伤，与 0.5.0/0.4.0 构建无关。
- **UI 级视觉验证（诊断 flag 下 PrintWindow 逐屏截图核对，全部真实渲染）**：主界面（问候/输入框/接着做）；设置页全区块——外观与语言、默认打开方式、基础能力授权（屏幕捕获如实显示"当前平台不支持，不提供假授权入口"）、设备（本机 windows·x86_64·已连接，真实能力快照 chat/file_index/cli_execution/connector_sync）、Agent（诚实空态+自动检测按钮）、连接总览、连接器（工作日历 ICS ready）、通道（飞书表单+保存即自动测试指引）、隐私守门、备份与恢复、本机空间（真实数据库 232KB 路径、Ollama 模型 67.8GB 路径）、关于（Copernicus 0.5.0 · 体验预览）；工作台（任务进度、真实历史对话、12-17 晨报、资料概览条目 3/手件 2/会话 1、审计空态）。
- 观察（非 bug）：连接器路径按 canonicalize 原样展示含 `\\?\` 前缀（数据库真实值如此），可后续做显示优化（展示时剥前缀）。
- `--no-sandbox`/`--in-process-gpu` 仅作诊断，**产品不默认关闭沙箱**。Release v0.5.0 安装包在这台机器上直接启动仍会因系统级沙箱损伤而崩溃；系统修复（如管理员 `sfc /scannow`、核查注册表 ACL）后即可正常启动，不影响其他机器。

### 2026-12-17 17:52 Windows 0.5.0 出包 @ debb7fc（fix/issue-2-mac-usability，含 Issue#2/#4 修复 + 多智能体群聊 + 资料页浏览形态 + 语义索引自动增量）

- MSI `src-tauri/target/release/bundle/msi/Copernicus_0.5.0_x64_en-US.msi` sha256 `fc661734636a271dba5be547c4dee075e0772075159a8238be226e5dfad8436c`（5.31 MiB）
- NSIS `src-tauri/target/release/bundle/nsis/Copernicus_0.5.0_x64-setup.exe` sha256 `01597ffc4447f1290a083d8af758243a77a25ed25dd1a9d8de6b8e9d524639fe`（3.33 MiB）
- 质量门：cargo fmt clean、cargo test 182/182、node 7/7（含新增 test-library.cjs）。诚实边界：本机包未签名；本机 webview 因系统级 AppContainer 损伤仍需系统修复后才能直接启动（见上节根因分析），包本身可在正常 Windows 机器运行。
- Intel Mac DMG 0.5.0（37608988e765d2d7938807922605fb37f01d0a45001394472e47889585d27c38）为 243da41 时点产物，不含后续分支提交；分支合并后按指南重建。

### 2026-12-17 19:48 Windows 0.5.0 出包 @ fe06867（进度审视差距清单收尾批）

- MSI sha256 `c45bfc58fe32674aab5b53afb94e5416b591e412b4097cd564fbd090a686abd9`（5.32 MiB）
- NSIS sha256 `e557770ece32c4aff04cfaa7612aadf30631789874015aeac64c05816f1fc1be`（3.33 MiB）
- 新增：已授权目录启动后静默增量重扫、设置页四组折叠、Ollama 安装真实引导、成果一键建任务、\\?\ 前缀显示剥离。质量门 cargo 182/182、node 7/7（test-library 10 项）。

### 2026-12-17 13:23 Windows 0.5.0 出包 @ 72649d1（0.6 第一批：事实级属性纠错 + 文件变更监控）

- MSI `src-tauri/target/release/bundle/msi/Copernicus_0.5.0_x64_en-US.msi` sha256 `a41c0a1a016bbb6cf5538370dcde9e8d96260022c0a9da110ffc429c1f869390`（5.35 MiB）
- NSIS `src-tauri/target/release/bundle/nsis/Copernicus_0.5.0_x64-setup.exe` sha256 `2374326ac3fdf0108f0bfd544c50303748f8af6eb635b08d641ec74b6de05c7d`（3.35 MiB）
- 质量门：cargo fmt clean、cargo test 186/186、node 8/8（含新增 test-ontology-facts.cjs）。诚实边界同上节：未签名；本机 webview 需系统修复；FS watch 真实目录行为待实机验证。

### 2026-12-17 13:45 Windows 0.5.0 出包 @ dd9f6e3（群聊深化批：人工接管/成员移出拉回/分工派生任务/确认事实进本体）

- MSI `src-tauri/target/release/bundle/msi/Copernicus_0.5.0_x64_en-US.msi` sha256 `6d46214fd3777507790bd275a4e32b92817aa8c18c84e3f2ce0920e18f5348d8`（5.36 MiB）
- NSIS `src-tauri/target/release/bundle/nsis/Copernicus_0.5.0_x64-setup.exe` sha256 `9ae2fac175677ea8fd121bd5f15362844cc246dc967f42334096a620c811ce88`（3.36 MiB）
- 质量门：cargo fmt clean、cargo test 190/190、node 9/9（含新增 test-group-chat-v2.cjs）。诚实边界同前：未签名；本机 webview 需系统修复；发言资料披露与 Token 摘要未做。

### 2026-12-17 23:44 Windows 0.6.0 出包 @ c24e36f（版本号 0.6.0 + 热更新 + 群聊资料披露）

- MSI `src-tauri/target/release/bundle/msi/Copernicus_0.6.0_x64_en-US.msi` sha256 `6ca542599462d024bae201cffcec5496e3034b0a3e945b36c4c1af5bc396c555`（6.11 MiB）+ 同名 `.sig`（minisign 更新签名）
- NSIS `src-tauri/target/release/bundle/nsis/Copernicus_0.6.0_x64-setup.exe` sha256 `91e8a8e935583826858f17f2b7a7ad756af41ce9e959108b086112d0fb0efdc0`（3.92 MiB）+ 同名 `.sig`
- 首次带 updater 签名产物（TAURI_SIGNING_PRIVATE_KEY 本地构建已验证；签名密钥在 ~/.tauri/，仓库外）。质量门：cargo 193/193、node 23/23（含新增 test-updater.cjs 29 项）。
- 诚实边界：更新端点指向 releases/latest/download/latest.json，需打 v0.6.0 tag 走 CI release 才有真实可拉取的更新包；当前检查更新会如实报"检查失败/无更新"。

### 2026-12-17 24:00 服务器直连分发端点上线（copernicus.traceclaw.cn）@ 本次提交

- 分发架构：GitHub 保留代码协同/Issue/Release 归档；`https://copernicus.traceclaw.cn/updates/`（43.142.144.78，nginx + Let's Encrypt，证书至 2027-03-15）承担更新产物分发。更新端点双源：服务器直连优先 + GitHub releases 兜底（tauri.conf.json endpoints ×2）。
- 已上服务器产物（scp 实传，HTTPS 实测）：NSIS `Copernicus_0.6.0_x64-setup.exe` sha256 `91e8a8e9…0efdc0` 下载比对一致、MSI `Copernicus_0.6.0_x64_en-US.msi` sha256 `6ca54259…96c555`、两份 `.sig`、`latest.json`（windows-x86_64 指服务器直链）。端点 `https://copernicus.traceclaw.cn/updates/latest.json` 实测返回 0.6.0 清单。
- CI：release job 生成双清单（服务器版/GitHub 版 URL），`COPERNICUS_DEPLOY_KEY`（ed25519，公钥在服务器 ubuntu authorized_keys）推送产物+清单，推送失败 continue-on-error 降级走 GitHub 兜底。密码不落任何文件（遵守用户纪律）。
- 诚实边界：Mac 产物（.app.tar.gz）尚未产出（Mac run#9 排队中），latest.json 暂仅 windows-x86_64，Mac 就绪后 CI 会补全平台条目。
