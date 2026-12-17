# Copernicus 0.5.0 · Intel Mac 原机用户测试记录

> 归档说明：本文件为 2026-12-17 Intel Mac 原机（macOS 15.7.4）真实用户测试记录，由测试方产出后归档入仓。验收基准：`docs/Copernicus_0.6.0_产品定义.md`（验收时名 0.5.0 产品定义） + `docs/Copernicus_0.5.0_实施与验收计划.md` 第七节质量门与 Intel Mac 原机验收清单。

---

## 一、测试环境

| 项 | 值 |
| --- | --- |
| 机器 | Intel Mac x86_64（原机验收，非虚拟化） |
| 系统 | macOS 15.7.4 (24G517) |
| 安装包 | Copernicus_0.5.0_x64.dmg（4.3 MB，GitHub Releases） |
| 安装版本 | CFBundleShortVersionString = **0.5.0** |
| Node | v22.23.4（符合计划第二节执行环境） |
| 仓库源码 | main 分支快照（2026-12-17） |

---

## 二、质量门执行结果（计划第七节）

| 门 | 结果 | 说明 |
| --- | --- | --- |
| Node 前端/契约回归 `for f in test-*.cjs; do node "$f"; done` | ✅ **18/18 全绿** | 文档基线 13 项，仓库现已有 18 项（新增 agent-objects、chat-space、devices、relation-evidence 等），零回归 |
| 内嵌脚本语法 `node --check`（主窗口 + Spotlight） | ✅ 2/2 通过 | 无语法错误 |
| `hdiutil verify`（安装包校验） | ✅ VALID | CRC32 $EA9168FD |
| Rust 全量测试 `cargo test --lib` | ⏭️ 未执行 | 本机 cargo 不在 PATH，与计划记录一致；需 Rust/Tauri 工具链机器 |
| `cargo fmt --check` / `cargo check` | ⏭️ 未执行 | 同上 |

---

## 三、Intel Mac 原机验收项

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 启动 | ✅ 通过 | `open` 启动正常，菜单栏出现 Copernicus，无 Gatekeeper 拦截（curl 下载无 quarantine 属性） |
| 二进制架构 | ✅ x86_64 | `file`：Mach-O 64-bit executable x86_64 |
| 数据目录建立 | ✅ | `~/Library/Application Support/ai.copernicus.app/`，含 copernicus.db（SQLite + WAL） |
| 数据库架构 | ✅ 与文档一致 | 34 张表：source_items、source_sync_state、channel_configs、connector_configs、audit_logs、ontology_nodes/edges/merges/rejections、devices、cli_adapters、tasks、approvals 等 |
| 升级数据保留 | ✅ | 旧使用记录保留：messages 109 条（12-14 会话）、audit_logs 6 条；未丢数据 |
| 设备身份（阶段 3 底座） | ✅ | devices 表 1 条：Copernicus / macos / x86_64，能力快照 `["chat","file_index","cli_execution","connector_sync"]`，注册于 2026-12-17 12:47（本次安装后自动完成） |
| 设置项 | ✅ | local_device_id、ollamaModel、ollamaUrl、shellMode、workMode —— 与产品定义第十章「Ollama 检测与复用」一致 |
| Keychain | ✅（空态正确） | 无凭证条目。与 connector_configs=0 / channel_configs=0 一致 —— 未配置即无密钥，符合「密钥只进系统凭证库」 |
| TCC 权限 | ⚠️ 部分受限 | 测试终端本身无屏幕录制/辅助功能权限，无法自动化截取 UI；Info.plist 中无 NS*UsageDescription 声明（阶段 2 权限引导尚未实现，与计划一致） |
| 卸载 | ⏭️ 跳过 | 用户在用，不做破坏性验证 |

---

## 四、发现与限制

1. **UI 视觉走查未完成**：执行浮层位置（顶栏下方右侧）、Today 默认入口、双主题、八语言切换均无法在本会话自动验证。需要人工确认，或给终端授予「屏幕录制 + 辅助功能」权限后补测。
2. **连接器端到端验收前置条件未满足**：connector_configs / channel_configs / source_items 全部为 0。按计划阶段 1 退出条件，需配置至少一个真实 ICS/EML 目录或在线通道，产生第一条可回溯的真实成果。
3. **未签名**：codesign 显示 "not signed at all"。与文档「正式发行前必须完成签名、公证」一致，非本次回归。
4. **旧版崩溃报告一条**：12 月 3 日（0.4.0 时期），早于本次 0.5.0 安装，不计入本次结果。

---

## 五、结论

按验收计划的能力闸门衡量：**0.5.0 在 Intel Mac 原机上处于「阶段 0-3 底座可用、阶段 1 端到端待真实数据」状态**。所有本机可自动执行的质量门全部通过，安装、启动、数据迁移、设备注册正常。剩余验收依赖：① 人工 UI 走查（或补 TCC 授权后自动化）；② 真实连接器/通道配置后的端到端成果核对；③ Rust 工具链机器上的 cargo 全量测试。

---

## 七、功能连通性深度验证（2026-12-17 补测：链路是否真的实现）

针对「配 Key、授权、扫盘这些功能是不是真写完了」逐条做源码级 + 真实网络验证：

| 链路 | 结论 | 证据 |
| --- | --- | --- |
| 通道配 Key 认证（飞书/企业微信/Slack） | ✅ 真实现 | `test_channel()` 真调官方 API；密钥经 `keyring`（apple-native）存入 macOS Keychain（服务名 `ai.copernicus.app`，条目 `provider:*`），数据库只存 `credential_ref` |
| 通道端点可达性（本机实测） | ✅ 3/3 通 | 用假密钥实测：飞书返回 `{"code":10003,"msg":"invalid param"}`、企业微信返回 `{"errcode":40013,...}`、Slack 返回 `{"ok":false,"error":"invalid_auth"}` —— 网络通、返回字段与代码解析逻辑（code/errcode/ok）完全匹配，配真 Key 即可通过 |
| 目录授权 → 真的能读盘 | ✅ 真实现 | 授权走 macOS 原生文件夹选择对话框（`blocking_pick_folder`），由系统授予访问权；`cmd_index_directory` 真实遍历文件系统写入 SQLite，支持断点续扫、暂停、25,000 文件分批 |
| 防「假授权」设计 | ✅ 严格 | 「只点授权位不算授权」——`local.custom_folder` 授权必须携带用户经系统对话框选择的真实路径；屏幕捕获能力因无执行路径直接 `grantable=false`，拒绝授权 |
| 权限能力清单 | ✅ 与文档一致 | local.desktop / documents / downloads / custom_folder / automation.command_line 可授权，capture.screen 明确不可授权 |
| Ollama 检测 | ✅ 真实现 | `cmd_test_local_model` 真请求 `{url}/api/tags`，超时 3 秒 |
| **扫盘 → 自动建本体** | ✅ 全自动 | 扫描循环内（daemon.rs:7854）：解析文档内容后自动调 `Brain::extract_from_text_in_space`，抽取结果直接入 ontology_nodes 并自动重建 `mentions` 关系边（重扫先删旧边防重复）。无需人工触发 |
| 本体抽取规则 | ✅ 规则式六类 | 人名（2-3字+14种称谓后缀）、机构（8种后缀）、项目（"X项目"）、承诺（10种标记词）、金额（¥/元/美元）、事件（日期+事件词正则）。中文模式匹配，非 LLM 抽取 |
| 置信度与复核 | ✅ 符合产品定义 | 来源分级置信度：file_index=0.75 / conversation=0.65 / manual=1.0；新节点 `review_status=unreviewed`；配套确认/纠错/合并/拒绝全套治理命令 —— 「只有用户确认的事实进入个人本体」 |
| 聊天自动抽取 | ✅ 有边界设计 | 只抽用户输入（注释明确 "Only user-authored facts grow the ontology"），助手回复不写入本体 |
| 文档解析格式 | ✅ | txt/md/docx（自解析）/pdf（pdf_extract 库）；不可解析格式仅建文件节点、不抽内容 |
| 语义向量索引 | ⚠️ 手动触发 | `cmd_build_semantic_index`（nomic-embed-text 嵌入）需用户手动启动，依赖 Ollama 运行；与本体抽取是两条独立链路 |

**本体链路结论**：扫盘完成即自动产出本体节点与关系边，零人工干预；抽取精度靠置信度分级 + 人工复核流程兜底，符合产品定义第十一条「用户可以查看证据、纠错、合并、排除、撤销」。

**剩余盲区**：真实 Key 在 UI 里点「测试连接」的一次性确认、以及扫盘实际跑一遍（会触发 macOS TCC 弹窗），需要人工操作 —— 本会话终端无屏幕录制/辅助功能权限，无法自动化。但链路代码、凭证存储、端点连通性均已核实为真。

---

## 六、建议下一步

1. 配置一个 ICS 日历或 EML 邮件连接器（选一个真实目录），执行「测试连接 → 同步 → 查看日历冲突/邮件待办」，完成阶段 1 本地侧真实成果验收。
2. 在系统设置中给运行测试的终端授权屏幕录制与辅助功能，重跑 UI 自动化走查（Today 页、执行浮层、主题/语言切换）。
3. 找一台有 Rust/Tauri 工具链的机器补 `cargo test --lib`（基线 104 项）与 `cargo fmt --check`。
