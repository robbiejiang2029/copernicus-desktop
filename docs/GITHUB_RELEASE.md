# GitHub 测试版发布

仓库的 `Build desktop test packages` 工作流会分别生成 Windows x64 安装包和 Intel Mac DMG。

## 日常测试

在 GitHub 的 **Actions** 页面手动运行工作流。完成后从本次运行的 **Artifacts** 下载对应平台测试包。

## 发布测试版

推送 `v0.2.0-rc.1` 这类标签。工作流会创建 GitHub 预发布，并附上 Windows x64 安装包和 Intel Mac DMG。

当前测试包未配置 Windows 代码签名和 Apple Developer ID 公证。Intel Mac 仍需在真实设备上验证启动、权限、资料目录和卸载流程。
