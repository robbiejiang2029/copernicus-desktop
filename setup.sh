#!/usr/bin/env bash
# setup.sh — 哥白尼 Copernicus 一键编译安装（macOS / Tauri）
# 全部构建产物写入 CZONE 盘，不占内置盘空间
# 用法：放在项目根目录，终端执行 bash setup.sh
set -eo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info() { echo -e "${CYAN}[INFO]${NC}  $*"; }
ok()   { echo -e "${GREEN}[OK]${NC}    $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC}  $*"; }
die()  { echo -e "${RED}[ERROR]${NC} $*" >&2; exit 1; }

# ── 0. 切换到脚本所在目录 ──────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"
info "工作目录：$SCRIPT_DIR"

# ── 1. 把所有构建产物导向 CZONE 盘 ────────────────────────────────────────
# 找 CZONE 挂载点（优先 /Volumes/CZONE，其次同盘目录）
if [[ -d /Volumes/CZONE ]]; then
  BUILD_ROOT="/Volumes/CZONE/.copernicus-build"
elif [[ "$SCRIPT_DIR" == /Volumes/* ]]; then
  # 脚本在某个外接盘上，用同盘根目录
  DISK_ROOT="$(echo "$SCRIPT_DIR" | cut -d/ -f1-3)"
  BUILD_ROOT="$DISK_ROOT/.copernicus-build"
else
  warn "未找到 /Volumes/CZONE，构建产物将写入内置盘"
  BUILD_ROOT="$SCRIPT_DIR/.build"
fi

mkdir -p "$BUILD_ROOT/rustup" "$BUILD_ROOT/cargo" "$BUILD_ROOT/target"

export RUSTUP_HOME="$BUILD_ROOT/rustup"
export CARGO_HOME="$BUILD_ROOT/cargo"
export CARGO_TARGET_DIR="$BUILD_ROOT/target"
export PATH="$CARGO_HOME/bin:$PATH"

info "构建根目录：$BUILD_ROOT"
info "RUSTUP_HOME=$RUSTUP_HOME"
info "CARGO_HOME=$CARGO_HOME"
info "CARGO_TARGET_DIR=$CARGO_TARGET_DIR"

# ── 2. 识别项目结构 ────────────────────────────────────────────────────────
if [[ -f src-tauri/Cargo.toml ]]; then
  CARGO_TOML="src-tauri/Cargo.toml"
  IS_TAURI=true
elif [[ -f Cargo.toml ]]; then
  CARGO_TOML="Cargo.toml"
  IS_TAURI=false
else
  die "找不到 Cargo.toml 或 src-tauri/Cargo.toml"
fi

PROJECT_NAME=$(grep -m1 '^name' "$CARGO_TOML" 2>/dev/null \
               | sed 's/.*= *"\(.*\)".*/\1/' || true)
PROJECT_NAME="${PROJECT_NAME:-$(basename "$SCRIPT_DIR")}"

info "项目：$PROJECT_NAME  |  Tauri：$IS_TAURI"

# ── 3. 安装 Homebrew（如果没有）────────────────────────────────────────────
if ! command -v brew &>/dev/null; then
  info "安装 Homebrew..."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  [[ -f /opt/homebrew/bin/brew ]] && eval "$(/opt/homebrew/bin/brew shellenv)"
  ok "Homebrew 安装完成"
else
  ok "Homebrew：$(brew --version | head -1)"
fi

# ── 4. 安装 / 更新 Rust（写入 CZONE）────────────────────────────────────
if [[ ! -f "$CARGO_HOME/bin/rustc" ]]; then
  info "安装 Rust 到 $BUILD_ROOT ..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
    | sh -s -- -y --no-modify-path \
        --default-toolchain stable \
        --profile minimal
  ok "Rust 安装完成：$(rustc --version)"
else
  ok "Rust（CZONE）：$(rustc --version)"
  info "更新工具链（失败不中断）..."
  rustup update stable --no-self-update 2>/dev/null \
    || RUSTUP_DIST_SERVER=https://rsproxy.cn RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup \
       rustup update stable --no-self-update 2>/dev/null \
    || warn "工具链更新失败（网络原因），沿用当前版本继续"
fi
# crates.io 拉取依赖也走国内镜像（不影响已有配置的话）
export RUSTUP_DIST_SERVER="${RUSTUP_DIST_SERVER:-https://rsproxy.cn}"
export RUSTUP_UPDATE_ROOT="${RUSTUP_UPDATE_ROOT:-https://rsproxy.cn/rustup}"

# ── 5. Tauri 专属依赖 ──────────────────────────────────────────────────────
if $IS_TAURI; then
  info "Tauri 项目：准备前端工具链..."

  # node：不用 brew（Intel mac 无 bottle，源码编译不现实）。
  # 已有 node 则直接用；没有则装官方预编译版到 CZONE。
  if ! command -v node &>/dev/null; then
    NODE_VER=v22.20.0
    NODE_TAR="node-$NODE_VER-darwin-x64"
    if [[ ! -d "$BUILD_ROOT/$NODE_TAR" ]]; then
      info "下载 node 官方预编译版 $NODE_VER..."
      curl -fL "https://nodejs.org/dist/$NODE_VER/$NODE_TAR.tar.gz" -o "$BUILD_ROOT/node.tar.gz"
      tar -xzf "$BUILD_ROOT/node.tar.gz" -C "$BUILD_ROOT"
      rm -f "$BUILD_ROOT/node.tar.gz"
    fi
    export PATH="$BUILD_ROOT/$NODE_TAR/bin:$PATH"
    ok "node：$(node --version)（位于 $BUILD_ROOT/$NODE_TAR）"
  else
    ok "node：$(node --version)"
  fi

  # npm 由 node 自带；pnpm 用 corepack 或 npm 装
  if ! command -v pnpm &>/dev/null; then
    info "启用 pnpm..."
    corepack enable 2>/dev/null || npm install -g pnpm 2>/dev/null || true
  fi
  PNPM_BIN=$(command -v pnpm || echo "")
  [[ -n "$PNPM_BIN" ]] && ok "pnpm：$($PNPM_BIN --version)" || warn "pnpm 不可用，将用 npm"

  if ! cargo tauri --version &>/dev/null 2>&1; then
    info "安装 tauri-cli 到 $CARGO_HOME ..."
    cargo install tauri-cli --locked
  fi
  ok "tauri-cli：$(cargo tauri --version 2>&1 | head -1)"

  if [[ -f pnpm-lock.yaml ]] && [[ -n "$PNPM_BIN" ]]; then
    info "pnpm install..."
    pnpm install
  elif [[ -f package-lock.json ]]; then
    info "npm install..."
    npm install
  elif [[ -f yarn.lock ]]; then
    info "yarn install..."
    yarn install
  elif [[ -f package.json ]]; then
    info "npm install..."
    npm install
  fi
fi

# ── 6. 编译 ───────────────────────────────────────────────────────────────
info "开始编译（release）... target → $CARGO_TARGET_DIR"
info "预计首次编译需要 10-30 分钟，请耐心等待"
if $IS_TAURI; then
  cargo tauri build
else
  cargo build --release
fi
ok "编译完成"

# ── 7. 找 dmg 并打开 ──────────────────────────────────────────────────────
DMG_PATH=""
for pattern in \
  "$CARGO_TARGET_DIR/release/bundle/dmg/*.dmg" \
  "src-tauri/target/release/bundle/dmg/*.dmg" \
  "target/release/bundle/dmg/*.dmg"; do
  found=$(compgen -G "$pattern" 2>/dev/null | head -1 || true)
  if [[ -n "$found" ]]; then
    DMG_PATH="$found"
    break
  fi
done

if [[ -n "$DMG_PATH" ]]; then
  ok "安装包：$DMG_PATH"
  info "打开..."
  open "$DMG_PATH"
else
  warn "未找到 .dmg 文件"
  BINARY="$CARGO_TARGET_DIR/release/$PROJECT_NAME"
  if [[ -f "$BINARY" ]]; then
    ok "编译产物：$BINARY"
    read -rp "直接运行？(y/N) " RUN_IT
    [[ "${RUN_IT,,}" == "y" ]] && "$BINARY"
  fi
fi

echo ""
ok "全部完成 ✓"
ok "构建缓存保留在 $BUILD_ROOT（下次编译可复用，无需重装 Rust）"
