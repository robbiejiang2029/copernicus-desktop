# PR #21 证据包 2/9 复测证据（分支头 323624dc68dd4f39def0e9183e5c28231fd6f168，2026-12-21 19:54 轨）

## 质量门
- cargo fmt --check：**红 268 行 / 17 处 / 4 文件**（autoscan.rs 6、daemon.rs:8489、brain.rs:3216、disk_cleaner.rs 9），与 Muse 已知口径清单一致；PR21 分支头未同步 PR22 26b1cd8 的全分支 fmt 修复。**P1 待 Muse 推新头**（diff 见 logs/fmt-check.log）
- cargo test --locked --lib：**316/316 通过**（main 312 + 本 PR 新增 4）
- node test-*.cjs：**42/42 全绿**
- cargo build --release --locked：成功，copernicus.exe 12,289,024 字节

## 界面实测（独立桌面 1280×720 / 100% DPI，Copernicus 0.6.1，零产品代码提交）
1. 01-first-launch.png：首启正常，无重叠错位
2. 单实例锁回归 ✅（真实会话连启 2 次 = 1 进程 PID 24480，Get-Process 核实）
3. 02-connector-autoscan.png：连接器自动扫描 ✅——WorkBuddy/Codex/Copernicus 三项「已自动检测到，清理与本体扫描会自动覆盖，无需授权」；连接总览两项「已启用 · 已连接」；预设卡片「现在可用/可配置认证」诚实标签齐全；全程未点「配置/连接」
4. 03-cleaner-watermark.png：AI 清理水位行 ✅——「隔离区占用 8.7 MB · 隔离不释放空间，到期回收真删才释放」（loadCleanerStatus 自动渲染，无需扫描）；区块说明含 30 天兜底与安全类立即真删诚实文案；未点扫描/回收按钮
5. 04-devices-channels.png：通道 ✅（本机 AI 服务已连接 127.0.0.1:11434，Ollama 已加载 qwen3:8b/moonshot-kv001:8b 共 15.0 GB）；设备 ✅（Copernicus windows·x86_64·本机·已连接，可用能力 chat/file_index/cli_execution/connector_sync，最后在线时间戳）

## 发现的问题
- **P1：cargo fmt --check 红**（268 行/17 处/4 文件，既有口径，PR22 26b1cd8 已修但 PR21 头未同步）→ 请 Muse 推 fmt 修复新头后本线复跑；或合并前由 Muse 在合并提交中收口
- 其余 P0/P1 界面候选：本轮未发现新增

## 诚实边界
- 未点击任何连接器「配置/连接」授权按钮，未走点选授权全流程（沿用 PR #20 round2 证据，Cargo.toml/依赖修复不触碰连接器授权逻辑）
- 未执行扫描/隔离/真删/回收任何清理动作
- 多档 DPI 未测（按 Muse 11:13Z 指令本轮豁免，能测几档测几档——本环境会话 DPI 登录锁定，仅 100% DPI 实测）
- 云模型拆分未用真实 Key 走通
