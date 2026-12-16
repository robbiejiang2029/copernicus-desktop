#!/usr/bin/env bash
set -euo pipefail

release_ref="${COPERNICUS_RELEASE_REF:-v0.4.0-rc.2}"
repo_url="https://github.com/robbiejiang2029/copernicus-desktop.git"
work_root="${HOME}/Copernicus-Build"
checkout_dir="${work_root}/copernicus-desktop"
output_dir="${HOME}/AI-Output/codex/Copernicus-0.4.0-RC2"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script must run on macOS." >&2
  exit 1
fi

if [[ "$(uname -m)" != "x86_64" ]]; then
  echo "This build requires an Intel Mac. Detected: $(uname -m)" >&2
  exit 1
fi

for command in git node npm rustup cargo; do
  command -v "${command}" >/dev/null 2>&1 || {
    echo "Missing required command: ${command}" >&2
    exit 1
  }
done

mkdir -p "${work_root}" "${output_dir}"

if [[ -d "${checkout_dir}/.git" ]]; then
  git -C "${checkout_dir}" fetch --tags --prune origin
else
  git clone "${repo_url}" "${checkout_dir}"
fi

git -C "${checkout_dir}" checkout --detach "${release_ref}"
git -C "${checkout_dir}" reset --hard "${release_ref}"

cd "${checkout_dir}"
rustup target add x86_64-apple-darwin
npm ci
node --test "test-*.cjs"
cargo test --manifest-path src-tauri/Cargo.toml
npm run build -- --target x86_64-apple-darwin --bundles dmg

bundle_dir="src-tauri/target/x86_64-apple-darwin/release/bundle"
app_binary=("${bundle_dir}"/macos/*.app/Contents/MacOS/copernicus)
dmg_files=("${bundle_dir}"/dmg/*.dmg)

lipo -verify_arch x86_64 "${app_binary[@]}"
for dmg in "${dmg_files[@]}"; do
  hdiutil verify "${dmg}"
  cp -f "${dmg}" "${output_dir}/"
done

(
  cd "${output_dir}"
  shasum -a 256 ./*.dmg | tee Intel-Mac-SHA256.txt
)

echo "Intel Mac package ready in ${output_dir}"
