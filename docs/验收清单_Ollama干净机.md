# Copernicus 0.6.0 Ollama 干净机验收脚本（人工执行）

> 目标机：从未安装 Ollama 的 Windows 10/11 x64 与 macOS Intel 各一台。全程不登录任何账号。

## Windows（zip 路径）
1. [ ] 记录初始状态：`where ollama` 应报「找不到」；任务管理器无 ollama 进程
2. [ ] 应用内触发 Ollama 安装（设置 → 本地模型 → 一键安装），记录下载源 URL 与进度展示
3. [ ] 安装完成后 `ollama --version` 可执行；PATH 即时生效（不要求重启终端）
4. [ ] 应用内「唤醒模型」→ 应转 ready/awake；首次下载模型展示体积与进度
5. [ ] 断网状态再问一次本地问题 → 本地推理可用（不依赖云）
6. [ ] 设置页五态逐一验证：ready / awake / not_installed（卸载后）/ not_running（杀进程后）/ unreachable（断网+杀进程）
7. [ ] 卸载 Ollama 后应用回到 not_installed 态，不残留假入口

## macOS Intel（brew 路径）
1. [ ] `which brew` 先确认 Homebrew 在位；不在位时应用应给出官方安装指引而非自装
2. [ ] 应用内触发 brew 安装 Ollama，记录实际执行的命令
3. [ ] 安装后 `ollama --version` 可执行，服务可启动
4. [ ] 应用内唤醒 → ready；本地推理可用
5. [ ] 五态验证同 Windows 第 6-7 步

## 通过标准
- 每一步的界面文案与真实进程/文件状态一致，失败态如实展示原因
- 全程无「冒充成功」：任何一步失败，界面报真实原因（机器标签+人话）
