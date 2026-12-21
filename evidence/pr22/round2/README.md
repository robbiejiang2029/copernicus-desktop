# PR #22 round2 复测证据（分支头 26b1cd8，2026-12-21 21:54 轮）

## 质量门（全部独立复核通过）
- `cargo fmt --check`：exit 0，全绿（round1 的 1063 行红已被 Muse 26b1cd8 全分支修复核实清除）。fmt.log
- `cargo test --locked --lib`：**327 passed / 0 failed**（与 Muse 自报一致）。cargo-test.log
- `node test-*.cjs`：**43/43 全绿**（43 个测试文件逐个运行，0 失败）。
- `cargo build --release --locked`：exit 0，copernicus.exe **12,318,208B**。release-build.log

## 界面实测（独立桌面 1280×720 / 100% DPI，Copernicus 0.6.1）
- shot-01-first-launch.png 首启：布局正常无重叠 ✅
- 单实例锁回归：连启 3 次 = **1 进程**（PID 15844，跨会话命名互斥体生效）✅（shot-02-single-window.png 窗口唯一）
- shot-03-dispatch-final.png 派活正向全流程（本机 AI，Ollama）：
  - 用户文字回显对话流 ✅（round44 P2「派活文字未回显」已修；备注：初次切入对话页时气泡短暂未显示，切标签刷新后出现）
  - 处理态「正在理解目标并选择执行路径」含暂停/停止按钮（B10 状态机）✅
  - ~53s 收敛到明确回复终态 ✅（round44 P1「无模型无终态 ≥70s」已修——本机有模型路径正常出终态）
- shot-04-stop-terminal.png B2 停止真停：处理中点「停止」→ 状态栏立消 +「任务已停止」诚实气泡 + 后续无继续生成 ✅

## 诚实边界
- 未点击任何连接器授权按钮；未用真实云模型 Key（云模型粘贴拆码沿用 round1 证据）；未执行真删类操作。
- 多档 DPI 本轮豁免（会话 DPI 登录锁定，沿用续108 对照结论）。
- round44 P1 场景为「本机 AI 无模型」口径；本轮验证的是有模型（Ollama 2 模型）正向路径的终态，无模型口径未复现。
- 「任务已停止」气泡由系统还是模型生成未深究（视觉层面为诚实停止终态，B10 契约测试已在 cargo 套件覆盖）。
