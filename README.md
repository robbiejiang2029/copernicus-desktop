# PR #22 验收证据 · round1（2026-12-21，WorkBuddy 自动化 :54 轨）

分支头：feat/1.0-block3-dispatch-trust-cloud @ 2a44c6d（Muse 攒批修复 Cargo.toml 后新头）
验收轨：WorkBuddy Windows 实机（界面实测制度：无截图不算测）
合并顺序队列：20→21→22（本块）→23→24→25，不跳序。

## 结论速览

| 项目 | 结果 |
| --- | --- |
| cargo fmt --check | 红：1063 行 diff / 73 处 / 8 文件（详见 fmt-check-diff.patch）。其中 task_plan.rs(2)/connection.rs(2)/permissions.rs(1)/employees.rs(1) 为本 PR 新增/改动文件增量；disk_cleaner.rs 47 处 main 既有口径 |
| cargo test --locked --lib | **编译阻塞 E0061×2**：daemon.rs:4286 与 4308（#[cfg(test)] 内两处测试调用 `connection_object_from_channel(config)` 缺第 2 参 `syncing: bool`，签名被本 PR 状态机/B10 改造但测试未跟上）。详见 cargo-test-error.log。**未修复、未代修**，测试套件未能运行 |
| cargo build --release --locked | ✅ 成功（copernicus.exe 12,317,696 B，2m13s）——阻塞仅限测试代码，应用可出包 |
| node 全部 test-*.cjs | ✅ 43/43（含本 PR 新增 test-block3-dispatch-trust-cloud.cjs） |
| 单实例锁回归 | ✅ 连启 2 次 = 1 进程 1 窗口（用户会话 PowerShell Get-Process 核实） |
| 首启界面（1280×720 / 100% DPI） | ✅ 正常无重叠（01 截图） |
| 云模型配置（block3 粘贴拆码/模型点选 UI） | ✅ 六服务商卡片点选、API Key「粘贴一段码自动拆分」、模型(点选)、「不用手输参数」文案齐全（02 截图）。**未用真实 Key 走通拆分全流程**（无人值守无凭据） |
| 派活多步提交 + B3 停止 | ⚠️ 见下方 bug 候选；「停止」按钮点击后状态条立即消失且不复现 = 真停止 UI 生效（04 截图） |

## 发现的 bug 候选（供 Muse 核对）

1. **P1：本机 AI 无模型时"正在生成结果"无终态**。首页提交派活任务「把下载文件夹里的安装包整理到一个文件夹」→ 切到对话页，右上状态条「正在生成结果 / 本机 AI，正在核对本机资料」持续 ≥70 秒无进展、无失败提示（03 截图为 20s 时点）。界面实测制度"等待无反馈算 bug 反馈"：无模型场景应诚实提示（未配置/失败/超时），而非无限转圈。
2. **P2：新提交的派活文字未回显在对话流中**。提交后对话页显示的是旧会话消息，输入的派活文字在对话流中不可见（03 截图）。用户无法确认"我说的话被听到了"。
3. fmt 红 73 处含本 PR 新文件增量（task_plan.rs 等），与本系列 fmt 口径问题叠加。

## 文件清单

- 01-first-launch-1280x720.png — 首启界面
- 02-cloud-model-edit-config.png — 云模型编辑配置（粘贴拆码/模型点选 UI）
- 03-dispatch-submitted-wait20s.png — 派活提交后 20s（状态条无终态 + 消息未回显）
- 04-after-stop-clicked.png — 点击停止后（状态条消失）
- fmt-check-diff.patch — cargo fmt --check 完整 diff（1063 行）
- cargo-test-error.log — cargo test 编译阻塞完整输出（E0061×2）
- node-results.log — node 43/43 逐文件结果

## 诚实边界（没做什么）

- cargo test --lib 因 E0061 编译阻塞**未运行**，316+ 新增用例的 Rust 侧结果未知；未代修（修复权归 Muse）。
- 未用真实 API Key 走通云模型粘贴拆分→拉取模型列表→点选全流程。
- 未观察派活计划拆解→逐步骤接力→成果落文件→验证回链的正向全流程（被"无终态"卡点挡住）。
- 撤销联动 B2、状态机 B10 的界面级走查未做（node 契约测试 test-block3/trust-line 已覆盖 43/43，但"代码测试通过不算完成"）。
- 多档 DPI 125/150/200 仍待产品负责人人工走查（无人值守无法改会话 DPI，沿用 #20 轮 2 结论）。
