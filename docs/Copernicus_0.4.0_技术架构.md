# Copernicus 0.4.0 技术架构

2026-12-16 · 当前唯一技术架构 · 对应产品版本 0.4.0

## 一、桌面架构

- Tauri 2 提供 Windows 与 macOS 原生窗口、托盘、全局快捷键、文件对话框和安装包。
- Rust 负责模型路由、任务、审批、资料索引、本体、连接器、通道、凭证引用、备份恢复和审计。
- HTML、CSS 和原生 JavaScript 提供 Today、对话、工作台、资料和设置界面。
- SQLite 保存本机结构化状态，sqlite-vec 保存语义向量。
- Ollama 提供可选本机聊天和嵌入模型。云模型支持 OpenAI Chat Completions 与 Anthropic Messages 兼容协议。

Ollama 二进制和模型不进入 Copernicus bundle。桌面端按环境变量、系统 PATH、官方应用目录和常见安装目录查找现有 Ollama，必要时尝试启动已安装服务。缺失时界面引导用户从官方来源完成一次安装。模型下载、更新和卸载由 Ollama 管理，避免 Copernicus 安装包携带数 GB 模型、重复安装或混淆运行时许可证。

## 二、数据边界

工作与生活使用独立空间。消息、任务、审批、本体、来源项、搜索和项目进度按发起空间读取和写入。跨空间共享必须逐对象授权，不能自动带出原始文件。

原始文件保留在用户磁盘。索引数据库保存文件路径、正文、向量、对象、关系、来源证据和扫描状态。撤销来源时删除该来源独有的派生数据，不删除源文件。

## 三、本体与证据

核心表包括 `ontology_nodes`、`ontology_edges`、`ontology_space_grants`、`ontology_rejections`、`ontology_merges` 和 `project_progress`。

对象支持人工确认、名称更正、撤销更正、排除、恢复、合并、撤销合并和跨空间授权。关系证据可以回到文件路径、摘录、索引时间和对话来源。

## 四、本机来源与索引

目录扫描最多 64 层，每批最多 25,000 项，保存断点和累计结果。隐藏项、符号链接、系统目录和常见缓存或构建目录按规则跳过。整盘扫描需要显式确认。

支持 TXT、Markdown、CSV、DOCX、PDF、ICS 和 EML 正文。ICS 写入事件对象，EML 写入会话对象。扫描记录新增、修改、未变、删除、失败和主动跳过项。解析失败保留上次成功正文。

## 五、模型路由与隐私

模型路由根据风险、可用性和用户配置选择本机或云端。密码、私钥、助记词和高风险内容只交给本机模型。普通云请求在发送前尝试隐藏手机号、邮箱、身份证号、银行卡号和常见密钥。

云模型 API Key、通道密钥和令牌进入系统凭证库。Windows 使用 Credential Manager，macOS 使用 Keychain。数据库、日志、导出和本体不保存明文凭证。

## 六、任务与操作

任务保存空间、助手模式、状态、结果和时间。审批保存目标、详情、风险、决定和任务关联。L2 与 L3 操作需要审批，L3 需要二次确认。

执行浮层显示理解目标、实际模型路线和本机资料使用状态。暂停恢复当前可见输入框，停止触发后端取消并删除未完成用户消息。

CLI Adapter 只执行已登记程序、精确参数白名单和固定工作目录，禁止通过命令解释器执行。每次运行留下审批和审计。

## 七、连接器配置

`connector_configs` 保存本机标准连接器的名称、类型、路径、空间、启停、测试状态、项目数量和最近同步时间。

用户可以创建 ICS 日历或 EML 邮件连接器，测试目标文件数量，触发索引同步，并在对话侧栏查看日历冲突、邮件待办和来源路径。

## 八、通道配置

`channel_configs` 保存通道名称、服务商、应用标识、凭证引用、空间、启停和认证状态。当前认证适配器覆盖飞书、企业微信和 Slack。

- 飞书调用租户访问令牌接口。
- 企业微信调用 `gettoken`。
- Slack 调用 `auth.test`。

返回 UI 的配置只包含 `has_secret`，不返回密钥。删除通道配置时同时删除系统凭证。

## 九、统一来源项与同步游标

`source_items` 是所有在线服务的统一输入层。字段包括 `source_id`、`provider`、`remote_id`、`item_type`、`title`、`content`、`source_uri`、`version`、`deleted`、`space`、`metadata`、`updated_at` 和 `synced_at`。

`source_sync_state` 保存每个来源的 `cursor`、状态、最近成功时间、最近错误和更新时间。

同一 `source_id + remote_id` 唯一。增量更新保持幂等，删除通过 tombstone 标记。游标和来源项在同一事务中提交，批次失败时不推进游标。撤权删除来源项和同步状态，并写入 `channel_revoked` 审计。

## 十、备份与恢复

完整备份使用 SQLite Online Backup，包含任务、对话、审批、设置、本体、正文、来源项、连接器和通道配置，但不包含系统凭证库中的密钥。恢复前验证大小、SQLite 完整性、核心表与字段，失败时保留原数据库。

开放格式导出用于迁移本体与证据，完整数据库备份用于灾难恢复。

## 十一、测试与质量门

0.4.0 当前质量门包括 103 项 Rust 测试和 12 项 Node 前端或契约回归。Windows 每次构建后执行旧版卸载、新版安装和启动验收。

Intel Mac 工作流使用 `x86_64-apple-darwin`，构建 DMG 后运行 `lipo -verify_arch x86_64` 和 `hdiutil verify`。CI 产物仍需在 Intel Mac 原机完成 GUI、TCC、Keychain、Ollama、升级和卸载验收。

## 十二、发行安全

Windows 当前没有代码签名证书，NSIS 安装包未签名。macOS 当前没有 Developer ID Application 签名和公证。两端均为测试包。

正式发布需要完成以下项目。

- Windows Authenticode 代码签名与时间戳。
- Apple Developer ID 签名、Hardened Runtime 和公证。
- 双平台升级、卸载、数据库迁移和失败回滚。
- 真实账号最小 scope、令牌过期、限流、撤权和来源回溯。
- 依赖、许可证、网络行为、凭证处理和更新来源审计。
