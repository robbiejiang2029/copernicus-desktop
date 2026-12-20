# PR #20 实机验收 · 第二轮补证（2026-12-21，:54 轨）

- 被测提交：ffb5942bf0ac3956984dab0f96692ddc8fd644b1（PR #20 分支头，feat/1.0-first-block-single-instance）
- 环境：Windows 实机（1920×1080 显示器，会话 DPI 100%/96，应用在 1280×720 独立桌面会话中运行）

## 一、质量门完整日志（logs/）

| 项 | 结果 | 日志文件 |
|---|---|---|
| cargo fmt --check | 红：仅 disk_cleaner.rs（main cb5376f 既有，rustfmt 1.11.0-stable 口径），exit=1 | fmt-check-full.txt |
| cargo fmt --check 完整 diff | 供 Muse 精确修复，不盲改 | fmt-check-diff.patch |
| cargo test --locked --lib | ✅ 312 passed / 0 failed（2.26s），exit=0 | cargo-test-lib-full.txt |
| node 全部 test-*.cjs | ✅ 39/39 通过，exit=0 | node-tests-full.txt / node-tests-summary.txt |
| cargo build --release --locked | ✅ 成功，copernicus.exe 12,249,600 字节 | cargo-build-release-full.txt |

## 二、连接器点选授权傻瓜全流程（shots/r2-01~r2-04）

步骤：今天页「+ 连接文件夹」入口（进我的资料·连接新文件夹）→ 设置页「连接」分组 → 连接器预设卡片「本机日历」→ 卡片上「配置」按钮 → 说明弹窗「连接」 → 文件夹对话框点选 D:\copernicus\fixture-connector（全程无手输路径）→ 表单显示 数据类型=日历·ICS、数据文件夹=fixture-connector、启用勾选 → 「保存配置」 → 提示「已保存并自动测试通过」，已配置连接器 2 个，本机日历条目状态 ready（1 项）。

**迷惑点①**：预设卡片本体点击无反应，必须点卡片内的「配置」按钮才能进入流程——傻瓜用户第一次会卡住，建议整卡可点。

## 三、AI 清理面板 扫描→隔离→恢复（shots/r2-05~r2-08）

步骤与结果：
1. 「扫描垃圾文件」→ 扫描完成：1977 个候选，327.7 MB · 跳过链接 4；逐条带真实路径与诚实理由（如"构造产物目录，源码仍在，可随时重新构建"）。
2. 傻瓜主路径：安全类默认预勾选（317 项），直接「一键清理（先移入隔离区）」→ **已隔离 318 个文件（约 12.0 MB）**，诚实文案"隔离不会立即释放磁盘空间；30 天后真删才真正释放"。
3. 「误删了？查看清理历史并恢复」→ 历史列表（30 行）逐行「恢复」前 3 项，均提示「恢复成功」；文件系统核实 3 个 __pycache__ 目录内容完整回归原路径（含隔离重名改名 __pycache__.1/.2 的映射恢复正确）。
4. 对账：隔离批次 manifest 318 条 = 隔离区剩余 315 + 已恢复 3 ✓。

**迷惑点②**：1977 项候选列表无过滤/搜索框，无法定位特定文件（本次为勾选测试夹具只能靠默认预勾选路径）。
**发现③（待核对）**：点击「一键清理」未观察到 confirm 确认对话框即执行了隔离。代码有 `confirm(uiText('确认清理所选文件？…'))`，WebView2 下该对话框可能被抑制或自动确认——若被抑制且默认返回 true，等于一键清理无确认步骤，属 P1 候选；请 Muse 在 WebView2 环境核对 confirm() 实际行为。
**发现④**：清理历史 UI 仅显示最近 30 条（`cmd_list_cleaner_history limit:30`），本次 318 条批量隔离后其余 315 条无法从界面恢复（含 2 个测试夹具文件 junk1.tmp/app.log，现留存于隔离区）；与文案"误删可随时从清理历史恢复"存在差距，建议分页或提高上限。
诚实边界：**未执行「立即真删」（purge）**——不真删用户数据；测试夹具 junk1.tmp/app.log 留存隔离区（30 天自动真删兜底）；315 项安全类缓存/构建产物按产品默认主路径留存隔离区（均为 pip __pycache__/缓存/临时文件类，可在历史窗口期内恢复）。

## 四、多档 DPI 125%/150%/200% —— 受阻，如实记录

尝试：① HKCU LogPixels=120 + Win8DpiScaling=1 → 重启应用截图与 100% 完全相同（dpi125-first-launch.png）；② 补写 WindowMetrics AppliedDPI=120 + 重启 explorer → 仍相同（dpi125-after-explorer-restart.png）。
结论：Windows 10/11 会话系统 DPI 在登录时确定，脚本无法在不注销的情况下切换缩放档位；无人值守自动化注销会杀死本会话，不可执行。
**DPI 多档走查需产品负责人手动执行**（每档：设置→显示→缩放改档→登录/即时生效→启动 Copernicus→首启+小窗+最大化截图，标注提交/DPI/尺寸）。本线 100% DPI 下窗口形态已补齐：默认窗口、小窗（约 800×500，经系统菜单"大小"调整）、最大化（r2-09/r2-10/r2-11），布局均无重叠无截断。

## 五、证据文件清单

- logs/：fmt-check-full.txt、fmt-check-diff.patch、cargo-test-lib-full.txt、node-tests-full.txt、node-tests-summary.txt、cargo-build-release-full.txt
- shots/：r2-01~r2-11（连接器流程 4 张、清理流程 4 张、窗口形态 3 张）
- dpi/：dpi125-first-launch.png、dpi125-after-explorer-restart.png（证明 100% 口径未变化的对照帧）
