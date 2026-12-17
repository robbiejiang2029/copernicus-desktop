# Intel Mac x86_64 构建与发版指南

> 来源：Issue #1（2026-12-17）。依据同日 v0.5.0 DMG 在 GitHub Actions macos-15 runner 上首次完整跑通的真实经验总结（runs #6–#15 全过程记录见仓库 HANDOFF）。以后 Intel Mac 发版按本指南执行。

## 一、成功那次与失败的几次有什么不同

| 维度 | 失败的运行（#6–#11 等） | 成功的运行（#12 首次真跑、#15 完整成功） |
| --- | --- | --- |
| 触发方式 | `workflow_dispatch` 与 tag push 均试过——触发方式不是成败因素 | 同样是 dispatch |
| 失败/成功原因 | job `cancelled` 且日志 API 返回 BlobNotFound（job 从未在 runner 上执行）→ macOS runner 容量排队取消 | run #12：构建链路成功但验收步骤败于工作流脚本 bug（lipo 参数顺序）；run #15：脚本修复后全绿 |
| 等待时长 | 每次排队约 14–16 分钟后被取消 | 排队同样约 15 分钟，但本次真的启动了 |
| 是否手动取消过 | 没有；取消都来自 GitHub 容量分配 | 同左 |

结论：**成败两个独立因素**——①GitHub 是否给该账号分配了 macOS runner（我们控制不了，只能重试）；②工作流脚本本身是否正确（我们可控，先把脚本修对，等 runner 一可用即一次通过）。脚本 bug 曾有两处：Tauri bundler 打完 DMG 会清除 `bundle/macos/Copernicus.app`，验收不能引用中间产物，必须对挂载出的 DMG 内容做 `lipo`；`lipo` 语法是 `lipo <input> -verify_arch x86_64`，输入文件在前。

## 二、Runner 排队时的正确做法

- job 日志返回 404 BlobNotFound = **job 从未执行**，不是脚本失败——不要对着不存在的日志做诊断，也不要改工作流脚本。
- 连续取消 20 次以内都属正常，按小时节奏自动重派即可；超过 20 次再检查 GitHub Billing（付款失败/支出上限）或改用 self-hosted runner（`build-intel-mac-self-hosted.yml` 已备好）。
- 不要为了"加速"频繁连发 dispatch 或中途手动取消重跑——排队是容量问题，重试节奏不解决它。
- tag push 与 dispatch 触发的 job 都可能排队取消；发版时优先 dispatch 明确 ref，避免 tag 连锁触发其他工作流抢容量。

## 三、标准构建流程（一步步）

1. **触发**：`gh workflow run build-intel-mac.yml -R <repo> --ref <tag 或分支>`（工作流默认 ref v0.5.0，构建前先跑 Node 测试门）。
2. **等待**：轮询 `gh run list --workflow=build-intel-mac.yml`；每轮间隔 ≥15 分钟。
3. **判断真伪**：`gh run view <id> --json jobs` 看 job 状态；日志 404 BlobNotFound = 未执行，直接等下一轮。
4. **校验**（工作流内已做，需要核对结论）：Node 测试门 → 交叉编译 `x86_64-apple-darwin` → DMG 打包 → `hdiutil verify`（VALID）→ 挂载 DMG 后对 `Copernicus.app/Contents/MacOS/copernicus` 执行 `lipo -verify_arch x86_64` → 上传 artifact。
5. **挂 Release**：`attach-release` job 执行 `gh release upload <tag> <dmg> -R "$GITHUB_REPOSITORY"`（`-R` 必须带，job 无 checkout 时没有 git 上下文）。
6. **核对**：Release API 确认资产 `state=uploaded`；从 Release 下载该资产，`sha256sum` 与 CI 工件逐字节 `cmp` 一致。
7. **记录**：SHA-256 写入 `docs/CURRENT_RELEASE.md` 唯一哈希节；构建事实（run id、head 提交）写入 HANDOFF。

## 四、attach-release 失败时的兜底上传

v0.5.0 实际发生并验证过的方法：

1. 从 CI 工件 API 拿 artifact id：`gh api repos/<repo>/actions/runs/<run_id>/artifacts`。
2. 下载：`gh api repos/<repo>/actions/artifacts/<artifact_id>/zip > artifact.zip`，解压出 DMG。
3. 校验大小（>1 MiB 量级）与内容（后续与 Release 下载件 `cmp`）。
4. 手动上传：`gh release upload <tag> <dmg> -R <repo>`（同样必须 `-R`）。
5. 上传后核对 `state=uploaded` 与最终 SHA-256；此哈希即为对外记录。

## 五、发版 Mac 包检查清单

- [ ] 工作流脚本无已知 bug（lipo 输入在前；验收只引用 DMG 挂载产物；`gh release upload` 带 `-R`）
- [ ] dispatch 指定正确 ref（默认当前发布 tag）
- [ ] 排队取消 ≤20 次属容量问题，按小时重试；日志 BlobNotFound 不做脚本诊断
- [ ] job 真跑成功：Node 门、hdiutil verify、lipo -verify_arch x86_64 全过
- [ ] Release 资产 state=uploaded；下载件与工件 cmp 逐字节一致
- [ ] SHA-256 已更新 `docs/CURRENT_RELEASE.md` 并同步 HANDOFF
- [ ] 诚实边界核对：未签名未公证照实记录；原机验收六项状态照实记录，未完成不宣称通过
