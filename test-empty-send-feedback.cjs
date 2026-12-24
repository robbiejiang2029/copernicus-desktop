// test-empty-send-feedback.cjs —— 空输入点发送/派活不再静默（探索测试 P4 交互修复）。
// 守纪律的硬断言：
// 1) submit() 空文本先给诚实反馈（按模式说一句 + 光标回输入框），不假装发送过任何东西；
// 2) 发送键不再因空文本禁用（禁用=点了没反应），仍按 busy/未连模型禁用；
// 3) canSend 纯函数语义不变（空文本仍不可真发——反馈归反馈，发送归发送）；
// 4) 两条提示键在 languages.js 八语言全齐（配 test-task-loop 双保险）。
const fs = require('fs');
const assert = require('assert');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const translations = eval(read('src/languages.js').replace('const translations =', '(').replace(/;\s*$/, ')'));
const chat = require('./src/core-chat.js');

let passed = 0;
const ok = (cond, msg) => { assert(cond, msg); passed++; console.log('ok -', msg); };

const src = read('src/core-chat.js');

// ── submit() 空输入守卫：真实存在且先于 canSend ──
const submitStart = src.indexOf('function submit()');
assert(submitStart >= 0, 'submit 函数存在');
const seg = src.slice(submitStart, submitStart + 900);
ok(/if \(!text\) \{/.test(seg), '空输入守卫存在（submit 先看空文本）');
ok(seg.indexOf('if (!text) {') < seg.indexOf('canSend('), '空输入反馈先于 canSend（守卫在最前）');
ok(/toast\(state\.mode === 'dispatch' \? T\('先说要做什么，再点派活'\) : T\('先写点内容，再发送'\)\);/.test(seg),
  '按模式给出不同的诚实提示（派活/聊天各一句）');
ok(/input\.focus\(\);/.test(seg), '反馈后光标回输入框（用户能直接补内容）');
ok(/return;/.test(seg), '空输入直接返回（不继续走发送/派活路径）');
ok(!/addMessage/.test(seg.split('if (!canSend')[0]), '空输入不制造任何消息气泡（不假装发送过）');

// ── 发送键禁用策略：busy/未连模型才禁，空文本不再装死 ──
ok(/sendBtn\.disabled = state\.busy \|\| \(state\.model\.known && !state\.model\.connected\);/.test(src),
  '发送键只在 busy 或未连模型时禁用');
ok(!/sendBtn\.disabled = !canSend\(/.test(src), '旧的「空文本即禁用」已移除（点击必有反馈）');

// ── canSend 纯函数语义不变 ──
const okModel = { known: true, connected: true };
ok(typeof chat.canSend === 'function', 'canSend 从模块导出（纯函数可测）');
ok(chat.canSend({ busy: false, text: '你好', model: okModel }) === true, '有内容+已连模型 → 可发');
ok(chat.canSend({ busy: false, text: '   ', model: okModel }) === false, '空文本仍不可真发（反馈≠放行）');
ok(chat.canSend({ busy: true, text: '你好', model: okModel }) === false, 'busy 仍不可发');
ok(chat.canSend({ busy: false, text: '你好', model: { known: true, connected: false } }) === false,
  '未连模型仍不可发');

// ── i18n：两条提示键八语言齐 ──
['先说要做什么，再点派活', '先写点内容，再发送'].forEach(k => {
  ok(translations[k] && Array.isArray(translations[k]) && translations[k].length === 7,
    '「' + k + '」键存在且补齐 7 个非中文语言（共 8 语言）');
  ok(!translations[k].some(t => !t || !String(t).trim()), '「' + k + '」各语言译文非空');
});

console.log('\n共 ' + passed + ' 项断言全部通过');
