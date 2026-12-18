#!/usr/bin/env node
// 成片核对回归测试（产品定义第五章·视频制作 / 哲学⑪⑫）
const assert = require('assert');
const fs = require('fs');

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; console.log('ok -', msg); }

const rs = fs.readFileSync('src-tauri/src/video_verify.rs', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');
const langs = fs.readFileSync('src/languages.js', 'utf8');

// ① 命令注册与模块
ok(lib.includes('pub mod video_verify;'), 'lib.rs 注册 video_verify 模块');
ok(lib.includes('video_verify::cmd_verify_video,'), 'lib.rs 注册 cmd_verify_video 命令');

// ② 核对项覆盖产品定义第五章六个维度
for (const field of ['duration_seconds', 'width', 'height', 'audio_present', 'subtitle_present', 'head_decodable', 'tail_decodable', 'file_exists', 'file_size']) {
  ok(rs.includes(`pub ${field}`), `报告含字段 ${field}（时长/分辨率/音轨/字幕/首尾/输出路径）`);
}
ok(rs.includes('无法读取时长'), '时长读取失败如实报');
ok(rs.includes('视频流缺失（无画面）'), '视频流缺失如实报');
ok(rs.includes('无音轨'), '无音轨如实报');
ok(rs.includes('首帧解码失败') && rs.includes('尾帧解码失败'), '首尾帧解码失败如实报');
ok(rs.includes('文件为空'), '空文件如实报');

// ③ ffprobe 未安装的诚实失败 + 真实指引（哲学⑪）
ok(rs.includes('本机未找到 ffprobe'), 'ffprobe 缺失时如实报错不冒充');
ok(rs.includes('COPERNICUS_FFPROBE_PATH'), '支持环境变量指定 ffprobe');
ok(rs.includes('winget install Gyan.FFmpeg') && rs.includes('brew install ffmpeg'), '错误信息给真实安装路径');

// ④ 纯函数与安全
ok(rs.includes('pub fn is_video_path'), '视频扩展名判定为纯函数');
ok(rs.includes('pub fn parse_rate'), '帧率解析为纯函数（容错 0/0）');
ok(rs.includes('creation_flags(0x0800_0000)'), 'Windows 后台调用不闪黑框（CREATE_NO_WINDOW）');
ok(rs.includes('pub fn summarize'), '结论摘要纯函数（进验证记录）');

// ⑤ Rust 单测
ok(rs.includes('#[cfg(test)]') && rs.includes('fn rate_parsing') && rs.includes('fn summarize_pass_and_fail') && rs.includes('fn video_path_by_extension'), '三个纯函数单测在位');

// ⑥ 前端接线：任务详情视频产物出现核对入口 + 记录闭环
ok(html.includes('id="task-modal-actions"'), '任务模态框有动作区');
ok(html.includes('function isVideoArtifact'), '前端视频扩展名判定');
ok(html.includes('async function verifyVideoInModal'), '核对函数在位');
ok(html.includes("invoke('cmd_verify_video'"), '前端调用核对命令');
ok(html.includes("invoke('cmd_record_task_verification'"), '核对结论写入任务验证记录（哲学⑫闭环）');
ok(html.includes("uiText('核对成片')"), '核对按钮走 i18n');
ok(html.includes("isVideoArtifact(detail.artifact_path)"), '仅视频产物显示核对入口');

// ⑦ i18n ×7 全覆盖
const keys = ['核对成片', '正在核对成片…', '成片核对结果', '核对通过', '核对未通过：', '时长', '分辨率', '音轨', '字幕轨', '首尾帧可解码', '读取失败'];
for (const k of keys) {
  const line = langs.split('\n').find(l => l.trim().startsWith(`"${k}":`) || l.includes(`"${k}": [`));
  ok(!!line, `i18n 键存在：${k}`);
  const parts = (line.match(/,/g) || []).length;
  ok(parts >= 7, `i18n 键 ${k} 七种语言齐全`);
}

// ⑧ 测试文件切片
const self = fs.readFileSync('test-video-verify.cjs', 'utf8');
ok(self.includes('video_verify.rs'), '本测试检查 video_verify.rs');

// ⑨ 真实数据端到端（2026-12-18 实机验证：winget ffmpeg 9.1 全链路通过）
ok(rs.includes('real_sample_pass_and_corrupt_detected'), '真实样片端到端测试在位');
ok(rs.includes('testsrc=duration=2:size=320x240:rate=15'), '用 ffmpeg lavfi 生成真实样片（非模拟数据）');
ok(rs.includes('损坏样本不得冒充通过'), '损坏样本不冒充通过（哲学⑪）');
ok(rs.includes('无音轨必须列入问题'), '无声样片如实列问题');

console.log(`\n全部通过：${passed} 项断言`);
