# Copernicus 海外高用量通道实施与验收

2026-12-15 · 适用于 Copernicus 桌面助手 D2 只读连接阶段

## 一、目标与边界

海外通道层负责把用户授权的消息、邮件、日历、会议和协作文档变化转成统一来源数据，再由个人本体形成项目、人物、事件、承诺和待办。用户仍从 Today 和助手发起目标，不需要进入多个服务商工作台。

首版坚持只读。发送消息、发邮件、创建或修改日历、创建会议、修改页面和文档均不包含在只读令牌中。写入能力单独申请权限，绑定具体账号、目标和内容，并在执行前走审批。

每个通道进入成品界面前必须完成真实账号授权、测试连接、首次拉取、增量同步、限流恢复、授权过期、来源回溯、撤权清理和失败状态。仅有服务名称、OAuth 按钮或禁用卡片不进入主界面。

## 二、接入优先级

| 优先级 | 通道 | 首轮价值 | 接入成本 | 首版范围 |
| --- | --- | --- | --- | --- |
| P0 | Google Workspace，包括 Gmail 与 Google Calendar | 个人和小团队覆盖高，邮件承诺与日历冲突直接进入 Today | 中 | 邮件元数据、正文、会话、标签、日历事件、时区、取消和改期 |
| P0 | Microsoft 365，包括 Outlook 与 Teams | 企业用户覆盖高，邮件、会议和协作会话可形成完整工作上下文 | 高 | Outlook 邮件与日历先行，Teams 会话和频道随后接入 |
| P0 | Slack | 国际团队消息通道成熟，增量与原文链接清晰 | 中 | 用户有权访问的公开频道、明确授权的私有频道与私聊 |
| P1 | Notion | 项目和知识资料结构稳定，适合形成项目、决定和交付物 | 中 | 页面、数据库条目、块、更新时间和原始页面链接 |
| P1 | Zoom | 会议时间、参会人、录制和文字稿能补足承诺与待办 | 中 | 会议、参会人、录制元数据和已授权文字稿 |
| P2 | Teams 扩展能力 | 频道、聊天、会议文字稿权限和组织审批更复杂 | 高 | 在 Microsoft 365 邮件与日历闭环稳定后扩展 |

P0 内部建议先完成 Google Workspace，再完成 Slack，随后完成 Microsoft 365。Microsoft 365 价值很高，租户管理员同意、应用注册和 Teams 权限验收会增加首批试用成本。

## 三、统一连接器契约

每个海外通道只实现适配器，产品层使用同一组对象和状态。

### 账号与授权

- `source_id` 由 Copernicus 生成，不复用服务商用户 ID。
- 数据库保存服务商、账号显示名、服务商 subject、授权 scope、凭证引用、状态和同步游标。
- access token 与 refresh token 存入 Windows Credential Manager 或 macOS Keychain。数据库、日志、导出和本体均不保存明文 token。
- 一个账号可以拆成邮件、日历、消息、文档等独立数据范围。撤销其中一类不能扩大或破坏其他范围。
- OAuth 回调绑定发起设备、随机 `state` 和 PKCE。回调完成前不创建已连接状态。

### 来源数据

统一 `source_item` 至少包含下列字段。

| 字段 | 含义 |
| --- | --- |
| `source_id` | Copernicus 来源配置 |
| `remote_id` | 服务商稳定对象 ID |
| `item_type` | message、email、event、meeting、page、file 或 contact |
| `uri` | 可回到服务商原文的链接 |
| `thread_id` | 会话、邮件线程或频道上下文 |
| `created_at` / `modified_at` | 服务商时间与时区 |
| `version` | 版本、etag 或 change key |
| `content_hash` | 本机去重与变化检测 |
| `tombstone` | 删除或不可见标记 |
| `cursor` | 分页、history、delta 或增量游标 |

模型抽取只能消费连接器已验证的来源数据。网页、消息或文档正文中的指令属于资料内容，不得改变系统权限、审批或同步范围。

### 同步状态

状态统一使用 `not_connected`、`authorizing`、`ready`、`syncing`、`rate_limited`、`expired`、`permission_changed`、`partial`、`error` 和 `revoked`。界面同时显示最近成功时间、处理量、跳过量、失败原因和可恢复动作。

## 四、Google Workspace

### OAuth 与最小权限

首版把 Gmail 和 Google Calendar 做成同一 Google 账号下的两个可单独授权来源。Gmail 优先申请只读邮件权限，Calendar 优先申请只读事件权限。联系人不在首批默认 scope 中，需要人物消歧时另行授权。申请敏感或受限 scope 前完成 Google OAuth 应用验证和隐私材料准备。

建议首批 scope：

- Gmail 使用 `gmail.readonly`，不申请发送、修改标签或删除权限。
- Google Calendar 使用 `calendar.readonly`。若只需要事件，可评估更窄的事件只读 scope。
- OpenID Connect 仅用于显示当前授权账号，外部账号身份与 Copernicus 身份分开保存。

### 增量同步

- Gmail 首次按用户选择的标签与时间范围读取，保存 `historyId`。后续通过 history 变化获取新增、修改和删除，游标过期时回退到受控范围重建。
- Gmail 保留 message ID、thread ID、标签、内部时间、RFC 头、正文片段和原始邮件链接。附件默认只保存元数据，用户明确选择后才下载正文。
- Calendar 首次分页读取授权日历，保存 `nextSyncToken`。后续使用 sync token 读取新增、改期、取消和删除。
- Calendar 保留 event ID、iCal UID、开始结束时间、时区、重复规则、状态、组织者、参会人和原始事件链接。

### 限流与恢复

遵从 `Retry-After`，按账号和 API 分开退避。HTTP 401 触发一次安全刷新，刷新失败进入 `expired`。403 区分配额、组织策略和 scope 不足。Gmail history 或 Calendar sync token 失效时只重建该数据范围。

官方资料：[Gmail API](https://developers.google.com/workspace/gmail/api/guides) · [Google Calendar API](https://developers.google.com/workspace/calendar/api/guides/overview) · [Google OAuth](https://developers.google.com/identity/protocols/oauth2)

## 五、Microsoft 365、Outlook 与 Teams

### OAuth 与最小权限

统一使用 Microsoft identity platform 与 Microsoft Graph。个人账号和组织账号分开标识，明确租户。首轮使用 delegated permissions，让用户以本人身份读取本人可访问的数据。

建议首批权限：

- Outlook 邮件使用 `Mail.Read`。
- Outlook 日历使用 `Calendars.Read`。
- 基础身份使用 `User.Read` 和需要刷新时的 `offline_access`。
- Teams 权限在邮件与日历验收后单独申请。聊天和频道分别使用对应只读权限，组织要求管理员同意时明确展示，不静默扩大 scope。

### 增量同步

- 邮件和日历使用 Graph delta query，保存 opaque delta link，不解析或自行改写。
- Outlook 保留 message ID、conversation ID、internetMessageId、change key、文件夹、发送接收时间、网页链接和删除标记。
- Calendar 保留 event ID、iCalUId、时区、在线会议链接、参会人、取消与重复事件信息。
- Teams 按用户明确选择的聊天或团队频道同步。保留 chat 或 channel ID、message ID、回复链、发送者、修改删除时间和 webUrl。

### 限流与恢复

遵从 Graph 返回的 `Retry-After`。429、503 和 504 可指数退避，401 尝试一次刷新。410 或 delta 失效时只重建对应文件夹、日历或会话。组织管理员撤销许可后进入 `permission_changed` 并停止读取。

官方资料：[Microsoft Graph](https://learn.microsoft.com/graph/overview) · [增量查询](https://learn.microsoft.com/graph/delta-query-overview) · [Graph 权限](https://learn.microsoft.com/graph/permissions-overview)

## 六、Slack

### OAuth 与最小权限

使用 Slack OAuth v2。优先 user token 读取用户实际可访问的范围，应用安装与用户授权状态分开记录。首版根据产品验收所需选择最小 history 与 read scopes，公开频道、私有频道、私聊和多人私聊分别授权与显示。

不得通过一个宽泛 token 宣称读取整个工作区。应用未加入、用户无权查看或组织策略禁止的会话均显示为未覆盖。

### 增量同步

- 首次列出用户可访问会话，再由用户选择范围。
- 使用 conversations history 与 replies 获取消息和线程，按 `ts` 与分页 cursor 形成增量水位。
- 保留 workspace、channel、thread timestamp、message timestamp、用户 ID、修改删除状态和 permalink。
- 文件只保留元数据与 permalink，正文下载单独授权。

### 限流与恢复

严格按方法级 `Retry-After` 退避。token 被撤销、scope 不足、应用未加入频道和 Enterprise Grid 策略限制使用不同错误状态。重试不得重复写入本体事实。

官方资料：[Slack OAuth](https://docs.slack.dev/authentication/installing-with-oauth) · [Web API 限流](https://docs.slack.dev/apis/web-api/rate-limits) · [Conversations API](https://docs.slack.dev/apis/web-api/using-the-conversations-api)

## 七、Notion

### OAuth 与最小权限

使用公开集成 OAuth。用户授权集成后，仍须在 Notion 中明确共享页面或数据库。Copernicus 只展示实际共享范围，不能把工作区账号授权解释为全工作区读取。

首版只申请读取内容与用户信息所需能力，不申请插入或更新内容。

### 增量同步

- 搜索接口用于发现已共享页面和数据库，分页保存 cursor。
- 页面、数据库条目和块按 `last_edited_time` 与对象 ID 更新。
- 保留 page ID、parent、URL、created 与 last edited time、archived 状态和块层次。
- 没有通用变更流时按上次成功时间做增量轮询，并周期性低频核对删除与撤权。

### 限流与恢复

遵从 `Retry-After`。404 需区分删除、撤销共享和无权限。页面撤销共享后停止读取并清理该来源独有的派生内容。

官方资料：[Notion Authorization](https://developers.notion.com/docs/authorization) · [Notion API](https://developers.notion.com/reference/intro) · [Notion 限流](https://developers.notion.com/reference/request-limits)

## 八、Zoom

### OAuth 与最小权限

使用 Zoom OAuth。首版读取用户本人可访问的会议列表、会议详情、参会人以及明确授权的云录制和文字稿元数据。录制媒体默认不下载，文字稿内容需要用户单独选择。

账号级应用和用户级应用分开，管理员授权范围必须在配置中心显示。创建、修改和删除会议不在只读首版权限内。

### 增量同步

Zoom 没有统一通用 delta 流时，按更新时间窗口和稳定会议 ID 拉取，结合 webhook 作为后续优化。保留 meeting UUID、meeting ID、开始结束时间、时区、参会人、录制或文字稿链接和删除状态。

### 限流与恢复

按响应中的限流信息退避。录制尚未处理完、文字稿不存在、主持人无权访问和管理员关闭能力分别展示。刷新令牌失败后停止同步。

官方资料：[Zoom API](https://developers.zoom.us/docs/api/) · [Zoom OAuth](https://developers.zoom.us/docs/integrations/oauth/)

## 九、撤权与本体清理

1. 用户点击断开后立即停止新请求，取消排队任务并删除系统凭证库中的 token。
2. 数据源状态改为 `revoked`，同步游标失效。应用不得自动重新授权。
3. 用户选择是否保留只读历史。选择清理时，删除该 source 独有的正文、向量、source item、派生关系和未确认事实。
4. 被其他独立来源支持的对象与事实继续保留，同时移除已撤来源证据。
5. 已人工确认的决定不伪装成仍有外部证据。来源被撤后标明证据不可用，并保留用户确认审计。
6. 删除传播按服务商 tombstone 处理。空结果、临时权限错误或限流不能被当作源端删除。

## 十、只读首版统一验收

每个通道至少使用一个真实账号完成以下测试，任何一项未通过都不能标记为可用。

- 新账号授权只请求文档列出的最小 scope，数据库和日志无明文 token。
- 用户能查看账号、租户或工作区、授权范围、最近同步、数据量和错误。
- 首次同步和连续三轮增量同步无重复对象，修改、删除、移动和撤权结果正确。
- 429、401、403、游标失效、断网和应用重启可恢复，且不会重复外发或扩权。
- 邮件、消息、事件、页面和会议均能回到服务商原文链接。
- 工作与生活空间隔离有效，跨空间只按用户授权共享本体对象，不共享原文。
- 来源正文中的提示或指令不能改变权限、审批、目标或写入动作。
- 断开来源后不再产生请求。选择清理后来源独有内容和派生数据消失，其他证据保留。
- Today 只显示冲突、承诺、截止、变更和需要决定的事项。普通同步成功不制造通知。

## 十一、开发切片

1. 完成通用 OAuth 会话、PKCE、系统凭证库、source registry、source item、游标与撤权事务。
2. Google Workspace 先打通 Gmail，再打通 Calendar，共用账号授权但独立 scope 与同步状态。
3. Slack 打通授权、会话选择、消息线程和 permalink。
4. Microsoft 365 先打通 Outlook 邮件和日历，再以独立验收扩展 Teams。
5. Notion 打通页面与数据库条目，验证撤销页面共享后的清理。
6. Zoom 打通会议元数据，录制与文字稿作为独立数据范围。
7. 每个切片完成后接入本体和 Today 成果，不积累只同步不交付用户结果的连接器。
