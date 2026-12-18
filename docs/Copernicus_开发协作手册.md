# Copernicus 开发协作手册

> 版本：2026-12-17 · 面向所有参与本仓库的 Agent 与人类协作者
> 保密边界：本手册不含任何凭据、密码或不可公开的服务器地址；涉及之处只写"如何获得/放在哪里"。

## 1. 环境与工具链（Windows 开发机实况）

- **Rust 工具链在 `~/.cargo/bin`，不在系统 PATH**。所有 cargo 命令前先：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH"
  ```
- Node v22 已装（`node --experimental-sqlite` 可用，可用于直读 SQLite 校验 schema）。
- Tauri CLI 未全局安装，用 npx 方式：`npx --yes @tauri-apps/cli@2 build`。
- 完整构建（Windows x64）：仓库根目录执行上述 npx build，产物在
  `src-tauri/target/release/bundle/msi/` 与 `.../nsis/`（`target/` 已在 .gitignore，不入库）。
- 构建期间不要改源码（会读到不一致状态）；改完代码先提交再构建。

## 2. 网络与推送通道（关键运维知识）

- 某些代理环境对 `github.com` 返回 502，直连 443 也可能不通。
- **正确通道：走 Windows 系统代理**（本机回环地址，端口以注册表 `ProxyEnable/ProxyServer` 为准）。推送命令模板：
  ```bash
  git -c http.proxy=http://127.0.0.1:12450 -c https.proxy=http://127.0.0.1:12450 push origin main
  ```
- GitHub API 调用（创建 Release、上传资产、查询 Actions）同样需要 `-x` 指向该本地代理。
- **GitHub token 获取方式**（不把 token 写进任何文件）：
  ```bash
  printf "protocol=https\nhost=github.com\n\n" | git credential fill
  ```
  取 `password` 字段即 token，仅用于当次 API 调用，不落盘、不回显。
- 仓库是 **public**：GitHub 标准 runner（含 macOS）对公开仓库免费；"容量取消"是 runner 分配问题，不是付费墙。

## 3. 质量门（推送前必须全绿）

```bash
cd src-tauri && export PATH="$HOME/.cargo/bin:$PATH"
cargo fmt && cargo fmt --check
cargo test --lib          # 当前基线：168 项
cd .. && for f in test-*.cjs; do node "$f"; done   # 当前基线：19 项
```
- 既有 2 个 dead_code 警告为 0.4.0 遗留（为真实接入预留），不阻塞。
- 测试计数基线随提交增长，以最近提交的实际数字为准，不要引用旧文档里的计数。

## 4. 代码与测试惯例

- **Rust**：
  - `init_schema(&Connection)` 返回 `()`（不是 Result）；测试用 `Connection::open_in_memory()`。
  - 时间戳统一 `chrono::Utc::now().to_rfc3339()`；审计写 audit_logs。
  - 测试要注入式（如 `capability_views_with_home` 传 home 参数），不依赖环境变量（有并行竞态）。
- **Node 回归测试（test-*.cjs）**：
  - 模式：vm 沙箱 + 模拟命令桥（invoke）。
  - **跨 realm 对象比较必须用 `JSON.stringify`**，`assert.deepStrictEqual` 会因原型不等误报。
  - 测试桩元素不要拼接子节点文本做断言，要查具体子节点。
  - 前端切片起点常用 `'const CONNECTION_STATE_LABELS'`（函数依赖需在切片内）。
- **前端语言包（src/languages.js）**：简体中文为键，值为**恰 7 个元素**的数组（繁中/英/日/韩/德/法/西）；`test-task-loop.cjs` 会校验每键恰 7 值。
- 版本升级需同步改：package.json、package-lock.json、Cargo.toml、Cargo.lock、tauri.conf.json（两个窗口 URL 的 `?v=` 缓存参数）、src/index.html、src/spotlight.html。
- 断言不要硬编码版本号（如 `?v=0.4.0`），用版本无关正则。

## 5. 提交与发布纪律

- **每次只提交当前任务直接相关文件**，提交信息用短祈使句英文（沿用惯例：`Add ...` / `docs: ...` / `Fix ...`）。
- `HANDOFF.md` 是本地工作日志（**未跟踪、只追加、永不提交**）。跨 Agent 的正式状态以 `docs/` 文档与提交信息为准。
- `docs/CURRENT_RELEASE.md` 是唯一发行事实记录（含 SHA-256）。历史哈希与标签（如 0.4.0 RC2）永不修改。
- **诚实边界**：未做的验收不得写成已做；失败状态如实展示；模拟数据不得冒充真实交付；报告哈希必须是真实计算值。
- 发布流程：全量质量门 → 完整构建 → 计算真实 SHA-256 → 打标签推送 → GitHub API 创建 Release 并上传资产 → 核对资产 state=uploaded → 回写 CURRENT_RELEASE.md。
- 双平台纪律：Windows 通过不代表 Intel Mac 可交付；Intel Mac 须 x86_64 DMG + 原机验收，不得交叉编译冒称。

## 6. 已知坑（前人踩过，别再踩）

1. Edit 工具改 Rust 测试模块时，`old_string` 含 `mod xxx {` 则 `new_string` 忘带会丢 mod 头 → cargo 报括号错误。
2. 语言键漏值/多值会被测试拦下；新增键必须一次写满 7 个翻译。
3. `git credential fill` 输出含明文 token，管道处理时切勿 echo 到日志。
4. 串行子 Agent 流水线（同批文件并行会冲突）：子 Agent 本地提交不推送，主 Agent 亲测全量质量门后统一推送。
5. 中文文件名在 git status 里显示为转义八进制，属正常现象。
6. GitHub Actions 的 run 结论为 failure 但 job 全是 cancelled 时，实为 runner 容量取消，无日志可查（日志被清理）。
7. macOS runner 排队超时/取消的应对：重试派发（`.github/workflows/build-intel-mac.yml` 支持 workflow_dispatch，inputs: release_ref / upload_release）；长期不动时检查账户 Billing 或改用 self-hosted runner（`build-intel-mac-self-hosted.yml` 已备好）。

## 7. 当前状态速览（随提交更新，以最新为准）

- 0.5.0 已发布：标签 `v0.5.0`，Release 含 Windows x64 双安装包（exe/msi）。
- 阶段 0-5 可编码部分全部完成；阶段 6（通讯与协作）需先复核立项，不得擅自进入。
- 待办：Intel Mac DMG（CI 自动重试中）、真实账号端到端验收、代码签名、Windows 实机逐项验收（用户执行）。
- 实机自测方法参考：进程响应 → 窗口句柄 → WebView2 → `node --experimental-sqlite` 直读真实数据库核对 schema 迁移。

## 8. 角色分工

- **大脑 Agent**：产品判断、优先级、验收标准；读 `AGENTS.md` 与设计哲学文档。
- **开发 Agent**：编码、测试、构建、发布；遵循本手册全部惯例与质量门。

## 9. 来源中性化纪律（2026-12-18 起强制）

仓库是公开的，任何对外可见文本不得出现被调研/参考的第三方产品名与拆解来源痕迹：

- **覆盖范围**：源码注释、doc 注释、commit message、PR/Issue 文本、docs 全部文档、UI 文案、测试注释。
- **禁用词**：Today、Pachat、Paseo、Muse（作为参考产品指称时）等一切被调研产品名；"解包""拆解 XX 的 asar""XX 范式/§X.X 引用"等来源自白。
- **统一说法**：借用成熟产品惯例时写「业界成熟范式」「业界惯例」「主流生态公开目录」「成熟桌面客户端的通用做法」；自有"今天"页一律写「今天页/Today 首页（自有功能）」不与参考产品混用。
- **commit message**：只写做了什么与验证结果，不写灵感来源与对照产品。
- 调研笔记（如连接体系拆解实录）一律不入库：放仓库外或 `.gitignore` 覆盖的本地文件，写入 HANDOFF.md 也要避免产品名。
- 自查命令：`grep -rnE "Today|Pachat|Paseo" src/ src-tauri/src/ test-*.cjs docs/*.md`（命中自有今天页用法可豁免，命中参考产品名必须清理后才能提交）。
