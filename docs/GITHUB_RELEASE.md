# GitHub 测试版发布

仓库的 `Build desktop test packages` 工作流会分别生成 Windows x64 安装包和 Intel Mac DMG。

## 日常测试

在 GitHub 的 **Actions** 页面手动运行工作流。完成后从本次运行的 **Artifacts** 下载对应平台测试包。

## 发布测试版

推送 `v0.2.0-rc.1` 这类标签。工作流会创建 GitHub 预发布，并附上 Windows x64 安装包和 Intel Mac DMG。

当前测试包未配置 Windows 代码签名和 Apple Developer ID 公证。Intel Mac 仍需在真实设备上验证启动、权限、资料目录和卸载流程。

## Intel Mac 下载与本机复现

打开 [Releases](https://github.com/robbiejiang2029/copernicus-desktop/releases)，在对应版本的 Assets 中选择 x64 的 .dmg。若只有 Source code，说明该页面尚无可安装的 Mac 包。

准备好 Xcode 命令行工具、Node.js 22、npm 和 Rust stable 后，可在 Intel Mac 的终端逐行执行。第一行应输出 x86_64。也可下载标签对应的源码压缩包，解压后进入项目目录，从 npm ci 开始。

```sh
uname -m
git clone --branch v0.2.0-rc.1 --depth 1 https://github.com/robbiejiang2029/copernicus-desktop.git
cd copernicus-desktop
npm ci
rustup target add x86_64-apple-darwin
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build -- --target x86_64-apple-darwin --bundles dmg
file src-tauri/target/x86_64-apple-darwin/release/bundle/macos/*.app/Contents/MacOS/copernicus
open src-tauri/target/x86_64-apple-darwin/release/bundle/dmg
```

确认 file 输出含 x86_64。退出旧版，移除旧应用后再安装测试版。打开后用一个测试文件夹验证扫描、检索、来源回溯与撤权。若使用本机 AI，需在这台 Mac 上单独配置 Ollama 和模型。
