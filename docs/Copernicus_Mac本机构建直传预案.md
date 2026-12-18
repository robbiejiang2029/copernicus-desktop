# Mac 本机构建直传服务器预案

> 来源：2026-12-17 服务器分发上线（6c6b89e）后用户决策："先等 GitHub CI，不行再本机"。
> 本预案在 CI 的 intel-mac job 连续容量取消（累计 >20 次或用户失去耐心）时启用。
> 配套阅读：`IntelMac_构建发版指南.md`（main 分支，GitHub CI 流程）——本预案不替代它，只提供绕过 CI 的路径。

## 一、适用场景与取舍

- 触发条件：tag 发版 run 中 intel-mac job 容量取消且重试无望。
- 收益：零排队、零容量取消，产物直进服务器分发端点，用户下载与热更新不经过 GitHub。
- 代价：构建环境（Xcode CLT / Rust / Node）需本机自备；产物哈希由本机自证，GitHub Release 归档降级为可选动作。

## 二、一次性准备（Mac 本机）

```bash
# 1. 基础环境（版本以仓库 package.json / rust-toolchain 为准）
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
brew install node@22

# 2. 签名密钥：从 Windows 开发机拷贝 minisign 私钥（空密码那份，仓库外保管）
scp win-dev:~/.tauri/copernicus.key ~/.tauri/copernicus.key
chmod 600 ~/.tauri/copernicus.key
# 公钥已固化在 src-tauri/tauri.conf.json，无需另传；私钥丢失=老客户端无法验证更新

# 3. 服务器访问：把本机公钥交给服务器（或复用 COPERNICUS_DEPLOY_KEY 对应私钥）
ssh ubuntu@43.142.144.78 'mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys' < ~/.ssh/id_ed25519.pub
```

## 三、标准构建直传流程（每次发版）

```bash
cd ~/path/to/Copernicus_AI_Shell_v0.2
git fetch origin && git checkout <发布 tag 或 main>

# 1. 质量门（与本机 CI 同标准）
npm ci
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml
for f in test-*.cjs; do node "$f"; done

# 2. 构建 + 签名（私钥必须经环境变量注入，不接受 _PATH 变体）
export TAURI_SIGNING_PRIVATE_KEY=~/.tauri/copernicus.key
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
npm run build -- --bundles dmg,app

# 3. 生成 latest.json 的 darwin-x86_64 条目并合并（服务器上是全平台清单）
#    signature 内容 = 产物旁 .app.tar.gz.sig 文件全文
#    url = https://copernicus.traceclaw.cn/updates/<文件名>
#    注意：先从服务器拉现有 latest.json，只改/加 darwin-x86_64，勿覆盖 windows 条目
curl -s https://copernicus.traceclaw.cn/updates/latest.json > /tmp/latest.json
python3 - <<'PY'
import json, pathlib, glob
m = json.load(open('/tmp/latest.json'))
sig = pathlib.Path(glob.glob('src-tauri/target/release/bundle/macos/*.app.tar.gz.sig')[0]).read_text().strip()
name = pathlib.Path(glob.glob('src-tauri/target/release/bundle/macos/*.app.tar.gz')[0]).name
m['platforms']['darwin-x86_64'] = {"signature": sig, "url": f"https://copernicus.traceclaw.cn/updates/{name}"}
m['version'] = open('src-tauri/tauri.conf.json').read().split('"version": "')[1].split('"')[0]
json.dump(m, open('/tmp/latest.json','w'), indent=2)
PY

# 4. 直传服务器（只写 updates/ 子目录，与其他协同线零冲突）
scp src-tauri/target/release/bundle/dmg/*.dmg \
    src-tauri/target/release/bundle/macos/*.app.tar.gz \
    src-tauri/target/release/bundle/macos/*.app.tar.gz.sig \
    /tmp/latest.json \
    ubuntu@43.142.144.78:/var/www/copernicus/updates/

# 5. 验证（真实下载比对，通过才算交付）
curl -s --max-time 30 https://copernicus.traceclaw.cn/updates/latest.json | python3 -m json.tool
shasum -a 256 src-tauri/target/release/bundle/macos/*.app.tar.gz
curl -s -o /tmp/check.tgz https://copernicus.traceclaw.cn/updates/$(basename $(ls src-tauri/target/release/bundle/macos/*.app.tar.gz))
cmp /tmp/check.tgz src-tauri/target/release/bundle/macos/*.app.tar.gz && echo VERIFY-OK
```

## 六、可选归档 GitHub

直传完成后可顺手 `gh release upload <tag> <dmg> -R robbiejiang2029/copernicus-desktop`（带 `-R`，理由见主指南）。GitHub 端 latest.json 兜底清单此时没有 darwin 条目属于已知差异——兜底链路对 Mac 用户不可用，服务器直链才是 Mac 的正式路径。

## 七、记录纪律（同主指南）

- SHA-256 写入 `docs/CURRENT_RELEASE.md`；构建事实（本机型号、系统版本、git ref）写入 HANDOFF。
- 本机构建的诚实边界：未经过公证（notarization），用户首次打开需右键→打开绕过 Gatekeeper；这与 CI 产物行为一致（CI 产物同样未公证），如实告知用户即可。
