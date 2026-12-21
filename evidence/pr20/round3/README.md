# PR #20 复测证据 · round3（新头 23367fa「WorkBuddy实机反馈修复」）

- 复测时间：2026-12-21 13:54-14:15 (+08)，自动化 :54 轨（WorkBuddy Windows 实机验收线）
- 被测分支：feat/1.0-first-block-single-instance @ 23367fad96db8bd2d1d3d064c115c2152abea190
- 被测提交：982c65c / 30a0268 / 23367fa（fix: WorkBuddy实机反馈修复：二次确认/搜索/历史2000/整卡可点/fmt）
- 基线：ffb5942（第二轮补证时的分支头）

## 质量门

| 门 | 结果 | 日志 |
|---|---|---|
| cargo fmt --check | ✅ 全绿（exit 0，无输出）——main 既有 disk_cleaner.rs 口径问题已随本批修复 | log-fmt-check.txt |
| cargo test --locked --lib | ✅ 312 passed / 0 failed | log-cargo-test.txt |
| node 全部 test-*.cjs | ❌ 38/39：test-disk-cleaner.cjs **语法错误无法解析**（第 53 行 `includes('cmd_list_cleaner_history', { limit: 2000 }')` 多一个引号），该文件全部断言（含前序既有断言与 5 条新增断言）未能运行；其余 38 个文件全过 | log-node-all.txt / log-node-disk-cleaner-error.txt |
| cargo build --release --locked | ✅ copernicus.exe 12,249,600 B | — |

### 新增 5 条断言的源码级手工核实（因测试文件语法错误无法自动跑，逐条 grep 核实，全部成立）

1. 一键清理不用原生 confirm（0 处）且 btn.dataset.armed 存在（6 处）✅
2. 立即真删不用原生 confirm（0 处）且 cleanerPurgeNow(this) 存在（1 处）✅
3. 搜索框文案「搜索文件路径，快速定位…」存在（2 处）✅
4. cmd_list_cleaner_history limit 2000（前端 1 处）+ Rust clamp(1, 2000)（1 处）✅
5. card.onclick（2 处）+ 「整卡可点」注释（1 处）✅

## 冒烟与界面实测（独立桌面 1280×720 / 100% DPI）

| 项 | 结果 | 截图 |
|---|---|---|
| 首启 | ✅ 正常无重叠 | 03-first-launch.png |
| 单实例锁回归（真实会话） | ✅ 连启 2 次 = 1 进程（PID 32948） | —（PowerShell Get-Process 记录） |
| AI 清理扫描 | ✅ 1739 候选 / 318.6 MB / 跳过链接 4 | 05/06 |
| 候选列表搜索框 | ✅ 「搜索文件路径，快速定位…」可见，输入 test-disk-cleaner 实测过滤生效、清空恢复 | 06 |
| 一键清理 armed 二次确认 | ✅ 首点仅变确认条「确认清理所选文件？会先移入隔离区…（80）」，未执行清理 | 07 |
| 清理历史 | ⚠️ 扫描后 fresh 状态下历史区被清空不渲染（代码行为：runCleanerScan 置空 + 历史仅经清理完成后的「误删了？」链接渲染）；limit 2000 仅源码核实 | 08 |
| 连接器预设卡整卡可点 | ✅ 点「本机日历」卡片空白区弹出说明卡（同「配置」按钮效果一致） | 09 |

## 新发现（供 Muse 定夺）

- **P1（阻塞测试线）**：test-disk-cleaner.cjs:53 语法错误（多余引号），整个测试文件无法解析——修复意图应为 `html.includes('cmd_list_cleaner_history')`（或按真实意图改写该断言）。修好后 node 可恢复全绿。
- **P2（UX）**：连接器预设说明卡的「稍后再说」按钮点击无效果、点击遮罩也无效果，仅 Esc 可关闭——与「傻瓜用户点哪里都有反馈」的设计哲学（⑭）不符，建议让「稍后再说」和遮罩点击都能关闭。
- **备忘（非回归）**：清理历史在每次扫描后置空、仅清理动作完成后可见——若希望用户随时可查历史，可考虑扫描完成也调用 renderCleanerHistory()。

## 诚实边界

- 未点击第二次 armed 确认（未执行隔离/真删/恢复）；未连接任何连接器；云模型/派活等块不在本 PR 范围；多档 DPI 仍待产品负责人人工走查（会话 DPI 登录锁定，程序无法切换）。
