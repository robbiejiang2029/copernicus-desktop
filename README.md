# PR #21 实机验收 · 第二轮证据（分支头 1d8d3e3，2026-12-21 08:0x +8）

Muse 攒批修复（仅 Cargo.toml + Cargo.lock，7895379749）后，WorkBuddy 拉新头 1d8d3e3 复测。全程零产品代码提交。

## 质量门（logs/）

| 项 | 结果 | 文件 |
|---|---|---|
| cargo test --locked --lib | **316/316 全绿**（2.27s；main 312 + 本 PR 新增 4） | cargo-test.log |
| node 全部 test-*.cjs | **42/42 全绿**（含本 PR 新增 connector-autoscan / disk-cleaner-plus / trust-line） | node-summary.txt |
| cargo build --release --locked | **成功**，copernicus.exe 12,289,024 字节 | cargo-build-release.log |
| cargo fmt --check | 红，829 行 diff，分布与 Muse 清单完全一致 | fmt-check-diff.patch |

fmt 差异分布：disk_cleaner.rs 48 处（main 既有，rustfmt 1.11.0-stable 口径）+ daemon.rs:8489 + brain.rs:3216 + autoscan.rs 6 处（本 PR 新文件）。无其他文件。

## 冒烟（shots/，100% DPI，独立桌面会话，1280×720）

1. **r2-01-first-launch.png** 首启渲染正常，无框重叠、无截断。
2. **单实例锁回归**：连启 2 次 → 全机 1 进程（PID 28968）、窗口 "Copernicus" 正常（命令行核验，独立桌面内执行）。
3. **r2-02-connectors-panel.png** 连接器预设卡片渲染正常，诚实状态标签（现在可用/可配置认证/正在接入/受服务方限制）。
4. **r2-03-autoscan.png** 自动扫描（进页自动执行，无独立按钮）：文案「已自动扫描本机：能拿到的已一次扫完，下面点一次授权即可，不用输入任何东西」，扫出 WorkBuddy / Codex / Copernicus 三项（已自动检测到，清理与本体扫描会自动覆盖，无需授权）。
5. **r2-04-cleaner-waterline.png** AI 磁盘清理面板：水位行「隔离区占用 8.7 MB · 隔离不释放空间，到期回收真删才释放」，「扫描垃圾文件」「回收隔离区到期文件」按钮齐全。
6. **r2-05-channels.png** 通道区块：连接飞书/企业微信/Slack 按钮、「已配置的通道（0）」、个人微信等待方开放能力稳定的诚实文案。
7. **r2-06-devices.png** 设备区块：Copernicus windows-x86_64 本机·已连接，可用能力 chat/file_index/cli_execution/connector_sync。

## 信任线 B1/B3/B12

- B12/B3/B1 均为 Rust 契约测试（test-trust-line.cjs 防回潮 + cargo 侧实现），已随 cargo 316/316 + node 42/42 全绿覆盖。
- UI 侧可见部分：通道状态词汇诚实（仅认证通过不冒充已连接，B9 文案对齐），截图 r2-05。

## 诚实边界（未做）

- 未点击「一次授权连接」（不改动连接器配置）；未执行立即真删（purge）与回收到期文件（避免动真实数据）。
- 多档 DPI（125%/150%/200%）未测（会话 DPI 登录锁定，无人值守无法注销；与 PR #20 轮 2 结论一致，待产品负责人人工走查）。
- 连接器点选授权全流程已在 PR #20 轮 2 附全流程截图（ffb5942），本轮 1d8d3e3 未重复走查该交互（Cargo.toml 单文件修复，不触碰连接器逻辑）。
- fmt 红未修（disk_cleaner.rs 属 main 既有，Muse 认领；autoscan.rs 等 3 处属本 PR 文件，供 Muse 合并前一并处理）。
