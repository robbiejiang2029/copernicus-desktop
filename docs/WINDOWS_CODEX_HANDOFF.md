# Copernicus 桌面端 Windows Codex 接手说明

更新日期：2026-12-14

## 双平台开发要求

当前交付目标是同时维护两个可交付桌面版本：Windows x64 和 Intel Mac（x86_64）。两端共享产品功能、数据模型和用户体验；允许使用平台原生实现系统凭证保护、文件权限提示、启动/托盘和安装升级，但不能因为在一端通过就推断另一端也可交付。

每个里程碑都要分别记录两套证据：

- Windows：Windows 设备上的编译、测试、安装/启动、升级/卸载和所需系统权限验证。
- Intel Mac：Intel Mac 上的 x86_64 编译、测试、DMG/App 安装启动、系统权限和本机模型验证。

Windows 上的 Codex 可以开发共用代码、Windows 原生实现及测试，但 Windows 本机不能作为 Intel Mac 安装包和 GUI 验收的证据。Mac 产物需回到 Intel Mac 原生构建/验收，或由确实运行 Intel macOS 的受控构建机完成。不要通过交叉编译配置、构建成功或另一架构的 macOS 结果冒称 Intel Mac 发行版已通过。

## 只迁移本项目

接手包只包含 Copernicus 项目源码、项目内产品/技术文档、测试和本说明。没有打包其他项目、Codex 全局配置或记忆、聊天记录、用户数据库、模型文件、API Key、签名证书、macOS 编译缓存及旧安装包。原始产品方案也放在本项目 `docs/源产品方案与技术立项说明_V2.0.docx`，便于新设备在同一项目目录内对照。

在 Windows 上把 ZIP 解压到一个专用目录，例如 `D:\Projects\Copernicus`，然后在 Codex 中只打开这个目录。不要把整个 `~/AI-Output/codex`、用户主目录或其他项目一起迁移。

## 新设备首次接手

1. 先读本说明、`HANDOFF.md`、`README.md`、`docs/桌面端产品路线与验收.md` 和 `docs/桌面端技术架构路线.md`。
2. 在 Windows Codex 中打开本项目根目录，确认 Rust 源码、产品文档和回归测试都来自这个项目包。
3. 安装 Node.js（建议当前 LTS）、Rust MSVC 工具链、Visual Studio Build Tools 的“使用 C++ 的桌面开发”组件，以及 WebView2 Runtime。
4. 在 PowerShell 项目根目录执行：

```powershell
npm ci
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml
node test-chat-space.cjs
node test-source-scan.cjs
node test-relation-evidence.cjs
node test-task-history.cjs
npm run build
```

若 Tauri CLI 尚未安装，可先执行 `cargo install tauri-cli --locked`。前端 `package.json` 的构建脚本目前只有 `dev/build/tauri`，而 `tauri.conf.json` 中 `beforeDevCommand` 仍指向 `npm run dev:web`；如该脚本导致 `npm run dev` 失败，应先修复真实的启动配置并补一个 Windows 开发启动回归，不要把普通 `npm run build` 误当作完整桌面包验收。

构建 Windows 安装包：

```powershell
npm run tauri build
```

预期位置在 `src-tauri\target\release\bundle\` 下，具体为 MSI 或 NSIS，取决于 Tauri bundler 配置和安装的工具。

不要运行项目根目录的 `setup.sh`：它专为 macOS 编写，会安装/选择 macOS 工具并查找 DMG。

## 交接时的项目状态

- 桌面产品目标是四种模式：生活、日常工作、代码开发、视频制作；界面采用普通用户语言。
- 0.2 个人资料版已包含本地文件整理、资料来源证据、人物/项目等关联、工作/生活空间隔离、纠错与撤销、备份恢复、四种模式，以及本机模型与云模型路由。
- 本轮最新源码在 Mac 上通过了 88 项 Rust 测试和四项 Node 回归测试；新增审批/任务空间归属回归后，需要在 Windows 上重新完整验证。
- Mac Intel 测试构建不代表 Windows 可运行。Windows 构建、安装、升级、卸载、Windows 凭证保护、文件权限和真实 Ollama 使用都必须在 Windows 设备上独立验收。
- 0.3 线上连接版尚未完成：Apple、Google、腾讯、WPS 的连接器仍需分别落实授权、最小权限、增量同步、撤权、来源证据与错误恢复。不得把可启动外部应用称为数据连接器。
- 不承诺“完整理解用户”或绕过系统保护读取整盘。扫描范围由用户选择，受操作系统权限约束。
- 本地和云模型配置由新设备所有者自行完成。本包不携带 API Key、OAuth 凭证、私人数据库或 Ollama 模型。
- 独立 `p3-server` 代码随项目目录保留，但桌面端 0.2/0.3 是当前优先交付范围。

## 建议给 Windows Codex 的首条任务

> 这是 Copernicus 桌面端项目。请只在当前项目目录工作，并同时以 Windows x64 与 Intel Mac（x86_64）为交付目标，保持共用功能一致、对平台差异分别实现和验收。先读取 `docs/WINDOWS_CODEX_HANDOFF.md`、`HANDOFF.md`、`README.md` 和桌面端产品/技术路线。先运行列出的质量门并报告具体失败，再按产品路线推进尚未完成的端到端用户功能。四种模式和用户可读文案是既定要求；保护已有文件和本机数据。Windows 构建/安装必须在 Windows 验收，Intel Mac 构建/安装必须回到 Intel Mac 原生验收；不要用一端或交叉编译结果替代另一端的证据。不要声称已接入任何未真正验证的日历、邮件、网盘或 WPS 数据。
