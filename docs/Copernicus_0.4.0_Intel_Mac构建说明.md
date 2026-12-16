# Copernicus 0.4.0 Intel Mac 构建说明

GitHub 标准 macOS Runner 多次因容量限制取消，`macos-15-large` 因账号付款失败或 Actions 支出上限无法启动。当前可靠方案是把用户 Intel Mac 注册为仓库自托管 Runner。

## 安全边界

- Runner 只用于 `robbiejiang2029/copernicus-desktop`。
- 仅在需要构建时启动 Runner，构建完成后停止。
- 工作流固定检出 `v0.4.0-rc.1`，不会构建未确认的分支内容。
- 不把 Apple ID、GitHub Token、模型文件或私人数据库写入仓库。
- 当前 DMG 未签名、未公证，只用于测试。

## 一次性配置

1. 在 GitHub 仓库打开 `Settings → Actions → Runners → New self-hosted runner`。
2. 选择 `macOS` 与 `x64`。
3. 在 Intel Mac 终端逐行执行 GitHub 页面生成的下载、解压和 `./config.sh` 命令。
4. Runner 名称建议填写 `copernicus-intel-mac`。
5. 标签保留 `self-hosted`、`macOS`、`X64`。
6. 执行 `./run.sh`，保持终端运行。

注册令牌是临时敏感凭证，只在 Intel Mac 终端使用，不发送到聊天、文档或仓库。

## 无 Runner 的本机一键构建

如果暂时不注册 GitHub Runner，可以在 Intel Mac 下载仓库后直接执行：

```bash
chmod +x scripts/build-intel-mac-0.4.0.sh
./scripts/build-intel-mac-0.4.0.sh
```

脚本固定检出 `v0.4.0-rc.2`，拒绝在非 Intel Mac 上运行，执行前端与 Rust 全量测试，构建并验证 x86_64 DMG，最后写入 `~/AI-Output/codex/Copernicus-0.4.0-RC2/`。

## 触发构建

Runner 在线后，在 GitHub Actions 运行 `Build Intel Mac on self-hosted runner`，参数保持 `v0.4.0-rc.1`。

工作流执行以下质量门。

- Node 前端回归
- Rust 全量测试
- Intel x86_64 DMG 构建
- `lipo -verify_arch x86_64`
- `hdiutil verify`
- DMG SHA-256

## 构建后验收

下载 `Copernicus-0.4.0-Intel-Mac` artifact，将 DMG 安装到 Intel Mac。先删除旧版 Copernicus，再安装 0.4.0。验收启动、TCC 文件夹授权、Keychain、资料扫描、本体、连接器、暂停停止、备份恢复和卸载。
