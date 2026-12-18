// test-storage-volume.cjs —— Storage Manager 卷剩余容量（真实探测，fail-open）
const fs = require('fs');
const assert = require('assert');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; }

const daemonRs = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');
const cargoToml = fs.readFileSync('src-tauri/Cargo.toml', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// 1. Rust：StorageStatus 含卷字段 + 两条 OS 真实探测路径 + fail-open
ok(/pub volume_free_bytes: u64/.test(daemonRs) && /pub volume_total_bytes: u64/.test(daemonRs),
   'StorageStatus 应含 volume_free_bytes / volume_total_bytes');
ok(daemonRs.includes('GetDiskFreeSpaceExW'), 'Windows 探测应走 GetDiskFreeSpaceExW');
ok(daemonRs.includes('libc::statvfs'), 'Unix 探测应走 statvfs');
ok(daemonRs.includes('volume_free_space'), '缺少 volume_free_space 函数');
ok(/unwrap_or\(\(0, 0\)\)/.test(daemonRs), '探测失败应 fail-open（0 值，前端不渲染）而非编造数字');
ok(/nonexistent volume path must fail/.test(daemonRs), '应有不存在路径如实报错的测试');

// 2. Cargo 依赖：Windows feature + Unix libc
ok(cargoToml.includes('"Win32_Storage_FileSystem"'), 'windows-sys 缺 Win32_Storage_FileSystem feature');
ok(cargoToml.includes('[target.\'cfg(unix)\'.dependencies]') && cargoToml.includes('libc = "0.2"'),
   'Cargo.toml 缺 unix libc 依赖');

// 3. 前端：只有探测成功（非 0）才渲染，不画假数据
ok(html.includes('s.volume_free_bytes') && html.includes("uiText('所在卷剩余空间：')"),
   '前端未接卷剩余空间展示');
ok(html.includes('s.volume_free_bytes ? '), '卷剩余空间为 0 时应整行隐藏（诚实降级）');

// 4. i18n：键存在且为 7 列（zh-CN 为键，共八语言）
const key = '"所在卷剩余空间："';
ok(langs.includes(key), 'languages.js 缺 所在卷剩余空间： 键');
const lineMatch = langs.match(new RegExp(`\\n\\s*${key.replace(/[:：]/g, m => '\\' + m)}: \\[(.*?)\\]`));
ok(lineMatch && lineMatch[1].split(',').length === 7, '所在卷剩余空间： 应有 7 列翻译');

console.log(`test-storage-volume: ${passed} checks passed`);
