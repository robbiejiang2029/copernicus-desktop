// 日常对话（聊天 / 派活）——独立模块，只新增不改旧界面。
//
// 挂载：
//   <link rel="stylesheet" href="core-chat.css">
//   <script src="core-chat.js"></script>
//   const chat = window.CopernicusChat.mount(el, { invoke, toast, confirm });
//   // 可选回调（不传也能用，只是少一键直达）：
//   //   onConnectModel('local'|'cloud')  无模型时点「用这台电脑的 AI / 用网上的 AI」
//   //   onOpenCleaner()                  清理扫描后点「去逐项确认清理」
//   //   onOpenTasks()                    派活成功后点「看任务进度」
//   // 返回 { refresh, destroy, setMode, focus }
//
// 只用核对过的真实后端命令（参数照 Rust 签名）：
//   cmd_get_messages()                 -> [{role, content, ts}]（当前空间最近 100 条）
//   cmd_chat({message, retry})         -> 助手回复字符串；retry=true 只许重试最近一条失败消息
//   cmd_submit_intent({input})         -> task_id 字符串；要审批的先建审批，不直接执行
//   cmd_stop_current_chat()            -> bool（有没有真停掉正在回复的对话）
//   cmd_stop_task({id})                -> 停止已派出的任务
//   cmd_clear_chat()                   -> 清空当前空间对话历史
//   cmd_get_state()                    -> {local_model_ok, cloud_provider, ...} 判断连没连模型
//   cmd_get_morning_report()           -> {date, pending_approvals, running_tasks, recent_tasks, summary}
//   cmd_cleaner_scan()                 -> {candidates, total_bytes, skipped_links} 只扫描不删
//
// 诚实边界：
//   - 普通聊天没有执行工具，助手声称「已创建/已删除…」时界面加核对提示，不当真事。
//   - 没连模型就不假装能聊：显示连接引导，发送/派活禁用；「今天怎么样/帮我清理」
//     是本机真实查询，不需要模型，照常可用。
//   - 派活成功只说「任务已创建」，不说「已完成」；结果以任务进度为准。
(function (root) {
  'use strict';

  var T = function (s) { return typeof uiText === 'function' ? uiText(s) : s; };
  function tpl(s, vars) {
    var out = T(s);
    Object.keys(vars || {}).forEach(function (k) { out = out.split('{' + k + '}').join(String(vars[k])); });
    return out;
  }

  // ── 纯逻辑（node 测试直接 require 本文件测这一层） ──────────────────

  var MODES = {
    chat: {
      key: 'chat', label: '聊天', sendLabel: '发送',
      desc: '聊天只是说话、想办法，不会真动你的文件。想让它真干活，切到「派活」。',
      placeholder: '跟助手说句话…（回车发送，Shift+回车换行）',
    },
    dispatch: {
      key: 'dispatch', label: '派活', sendLabel: '派活',
      desc: '派活是真干活：会建一个任务去执行，要花钱或动重要文件前会先来问你。进度在任务里看。',
      placeholder: '说清要它做什么…比如：把下载文件夹里的大文件列出来（回车派活）',
    },
  };

  function modeInfo(mode) { return MODES[mode] || MODES.chat; }

  // 历史消息只认后端两种角色；脏数据丢掉，不渲染成假消息。
  function normalizeMessages(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    raw.forEach(function (m) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
      if (typeof m.content !== 'string' || !m.content.trim()) return;
      out.push({ role: m.role, content: m.content, ts: typeof m.ts === 'string' ? m.ts : '' });
    });
    return out;
  }

  // 防虚报：普通聊天声称已执行操作 → 必须提示核对。
  // 后端已追加纠正说明、或任务结果回挂（【任务结果】）的不重复警告。
  var CLAIM_PATTERNS = [
    '已创建', '已保存', '已删除', '已发送', '已清理', '已记住', '已完成', '已整理好',
    '已帮你删', '已帮你发', '已帮你存', '文件已', '创建成功', '保存成功', '删除成功',
    '发送成功', '清理完成', '整理完成', '已经删掉', '已经发出去', '已经存好',
  ];
  function detectClaim(text) {
    var s = String(text || '');
    if (!s) return { claim: false, matched: [] };
    if (s.indexOf('没有真正执行') >= 0 || s.indexOf('不代表已完成') >= 0) {
      return { claim: false, matched: [], corrected: true };
    }
    if (s.indexOf('【任务结果】') >= 0) return { claim: false, matched: [], taskResult: true };
    var matched = CLAIM_PATTERNS.filter(function (p) { return s.indexOf(p) >= 0; });
    return { claim: matched.length > 0, matched: matched };
  }
  var CLAIM_WARNING = '提醒：这是普通聊天里说的话，不代表真的做了。聊天不会动你的文件；要真执行，切到「派活」再说一遍，并以任务结果为准。';

  // 错误分类：决定界面给重试、给连接入口，还是只如实说明。
  function classifyError(error) {
    var raw = String((error && error.message) || error || '').trim();
    if (/还没连接 AI 模型/.test(raw)) {
      return { kind: 'no-model', text: T('还没连上 AI，所以现在聊不了、也派不了活。先连上一个，马上就能用。'), raw: raw };
    }
    if (/已停止当前任务/.test(raw)) return { kind: 'stopped', text: T('已停止。刚才这句没有发出去，内容已放回输入框。'), raw: raw };
    if (/正在处理上一项|助手正在处理/.test(raw)) {
      return { kind: 'busy', text: T('助手还在处理上一句。等它回完，或者先点停止，再发这一句。'), raw: raw };
    }
    if (/只能重试最近一条/.test(raw)) {
      return { kind: 'retry-invalid', text: T('这条已经不能原样重试了。可以把它当新消息重新发一遍。'), raw: raw };
    }
    if (/超过 4 分钟|模型超过/.test(raw)) {
      return { kind: 'timeout', text: T('等了太久，模型一直没回，已经停下。可以重试，或去设置里换一个模型。'), raw: raw };
    }
    if (/模型暂不可用/.test(raw)) {
      return { kind: 'model-down', text: T('模型这会儿用不了。稍等一下重试；一直这样，去设置里看看模型连接。'), raw: raw };
    }
    // 后端写好的人话短句原样给用户；技术报错不直接上屏。
    if (/[一-鿿]/.test(raw) && raw.length <= 90 &&
        !/Error:|panic|\.rs:\d|:\d+:\d+|[A-Za-z]:\\|\/(usr|home|Users)\//.test(raw)) {
      return { kind: 'generic', text: raw, raw: raw };
    }
    return { kind: 'generic', text: T('这一步没成功。你的话还在，可以点重试；一直失败就重启哥白尼再试。'), raw: raw };
  }

  // 等待进度说人话：让用户知道没卡死、等了多久、能停止。
  function waitStage(seconds) {
    var s = Math.max(0, Math.floor(seconds) || 0);
    if (s < 3) return T('正在理解你的话…');
    if (s < 10) return tpl('正在想怎么回你… 已等 {n} 秒', { n: s });
    if (s < 30) return tpl('还在想，内容多的时候会慢一点… 已等 {n} 秒', { n: s });
    return tpl('已等 {n} 秒，还在处理。等不及可以点停止，你的话不会丢。', { n: s });
  }
  function dispatchWaitStage(seconds) {
    var s = Math.max(0, Math.floor(seconds) || 0);
    if (s < 3) return T('正在把活派下去…');
    return tpl('正在建任务… 已等 {n} 秒', { n: s });
  }

  function formatClock(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    var today = new Date();
    var sameDay = d.getFullYear() === today.getFullYear() &&
      d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
    return sameDay ? hh + ':' + mm
      : tpl('{m}月{d}日 {time}', { m: d.getMonth() + 1, d: d.getDate(), time: hh + ':' + mm });
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var v = n;
    for (var i = 0; i < units.length; i++) {
      v = v / 1024;
      if (v < 1024 || i === units.length - 1) {
        return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
      }
    }
    return n + ' B';
  }

  // cmd_get_state → 连没连模型。查不到（null）时不拦发送，让后端如实报错。
  function modelStateFromState(state) {
    if (!state || typeof state !== 'object') return { known: false, connected: false, label: '' };
    var cloud = typeof state.cloud_provider === 'string' && state.cloud_provider &&
      state.cloud_provider !== 'local';
    if (state.local_model_ok) return { known: true, connected: true, label: T('本机 AI') };
    if (cloud) return { known: true, connected: true, label: state.cloud_provider };
    return { known: true, connected: false, label: '' };
  }

  // 「今天怎么样」：只报晨报里的真数字，没有就不编。
  function summarizeMorning(r) {
    if (!r || typeof r !== 'object') return T('今天的情况没查到，稍后再点一次试试。');
    var lines = [];
    if (r.summary) lines.push(String(r.summary));
    var approvals = Number(r.pending_approvals) > 0 ? r.pending_approvals : 0;
    var running = Number(r.running_tasks) > 0 ? r.running_tasks : 0;
    if (approvals && running) {
      lines.push(tpl('有 {a} 件事等你拍板，有 {b} 个任务正在做。', { a: approvals, b: running }));
    } else if (approvals) {
      lines.push(tpl('有 {n} 件事等你拍板。', { n: approvals }));
    } else if (running) {
      lines.push(tpl('有 {n} 个任务正在做。', { n: running }));
    } else {
      lines.push(T('没有等你拍板的事，也没有正在跑的任务。'));
    }
    var recent = Array.isArray(r.recent_tasks) ? r.recent_tasks.slice(0, 3) : [];
    recent.forEach(function (t) {
      if (t && t.title) {
        lines.push(t.status
          ? tpl('· {title}（{status}）', { title: t.title, status: taskStatusLabel(t.status) })
          : '· ' + t.title);
      }
    });
    return lines.join('\n');
  }
  function taskStatusLabel(status) {
    var label = {
      running: '正在做', wait_approval: '等你拍板', completed: '做完了', done: '做完了',
      failed: '没做成', stopped: '已停止', cancelled: '已停止', paused: '已暂停', pending: '排队中',
    }[status];
    // 未知状态不回显英文原码给傻瓜用户，如实说状态未知。
    return T(label || '状态未知');
  }

  // 「帮我清理」只扫描汇报，绝不顺手删；删不删去清理页逐项确认。
  function summarizeCleanerScan(s) {
    if (!s || typeof s !== 'object') return T('扫描没拿到结果，稍后再试一次。');
    var count = Number(s.candidates) || 0;
    if (!count) return T('刚扫了一遍：没发现可清理的垃圾文件。这次只是扫描，没有删任何东西。');
    var text = tpl('刚扫了一遍：发现 {n} 个可清理的候选，共 {size}。',
      { n: count, size: formatBytes(s.total_bytes) });
    if (Number(s.skipped_links) > 0) text += tpl('有 {n} 个链接跳过没碰。', { n: s.skipped_links });
    text += '\n' + T('这次只是扫描，没有删任何东西。要清理，点下面去逐项看清再确认。');
    return text;
  }

  var QUICK_ACTIONS = [
    { id: 'today', label: '今天怎么样', needsModel: false },
    { id: 'clean', label: '帮我清理', needsModel: false },
    { id: 'remember', label: '记住这件事', needsModel: true },
    // 导航型：中间区一键直达真实工具面（右栏表单）。nav 项携带宿主回调名，
    // 只在宿主真的传了那个回调时才渲染——没有真实落点就不画入口（哲学⑪）。
    { id: 'email', label: '帮我写邮件', needsModel: false, nav: 'onOpenSecretary', navArg: 'email' },
    { id: 'schedule', label: '排日程', needsModel: false, nav: 'onOpenSecretary', navArg: 'schedule' },
    { id: 'group', label: '发起群聊', needsModel: false, nav: 'onOpenGroupComposer' },
  ];

  // 记住这件事：输入框已有内容就直接发（后端从你的原话里记）；没有就把话头填好，
  // 用户只需补上事情本身，不用想该怎么开口。绝不先声称已记住。
  function rememberPlan(inputText) {
    var text = String(inputText || '').trim();
    if (!text) return { action: 'prefill', text: '记住这件事：' };
    if (/^记住这件事[：:]/.test(text)) return { action: 'send', text: text };
    return { action: 'send', text: '记住这件事：' + text };
  }

  function shouldSendOnKey(e) {
    return !!e && e.key === 'Enter' && !e.shiftKey && !e.isComposing;
  }

  function canSend(state) {
    return !!state && !state.busy && !!String(state.text || '').trim() &&
      !(state.model && state.model.known && !state.model.connected);
  }

  var api = {
    MODES: MODES, QUICK_ACTIONS: QUICK_ACTIONS, CLAIM_WARNING: CLAIM_WARNING,
    modeInfo: modeInfo, normalizeMessages: normalizeMessages,
    detectClaim: detectClaim, classifyError: classifyError,
    waitStage: waitStage, dispatchWaitStage: dispatchWaitStage,
    formatClock: formatClock, formatBytes: formatBytes,
    modelStateFromState: modelStateFromState, summarizeMorning: summarizeMorning,
    summarizeCleanerScan: summarizeCleanerScan, taskStatusLabel: taskStatusLabel,
    rememberPlan: rememberPlan, shouldSendOnKey: shouldSendOnKey, canSend: canSend,
    mount: mount,
  };

  // ── DOM 挂载 ────────────────────────────────────────────────────────

  function mount(el, opts) {
    opts = opts || {};
    if (!el || typeof opts.invoke !== 'function') {
      throw new Error('CopernicusChat.mount 需要容器元素和 invoke');
    }
    var invoke = opts.invoke;
    var toast = typeof opts.toast === 'function' ? opts.toast : function () {};
    var confirmFn = typeof opts.confirm === 'function' ? opts.confirm
      : function (msg) {
          return Promise.resolve(typeof root.confirm === 'function' ? root.confirm(msg) : false);
        };

    var state = {
      mode: 'chat', busy: false, quickBusy: false, destroyed: false,
      model: { known: false, connected: false, label: '' },
      timer: null, startedAt: 0, generation: 0,
    };

    function h(tag, cls, text) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }
    function btn(cls, text, onClick) {
      var b = h('button', cls, text);
      b.type = 'button';
      if (onClick) b.addEventListener('click', onClick);
      return b;
    }

    el.classList.add('cc-root');
    el.textContent = '';

    // 顶部：模式切换 + 人话说明 + 清空
    var head = h('div', 'cc-head');
    var seg = h('div', 'cc-seg');
    seg.setAttribute('role', 'tablist');
    var segBtns = {};
    ['chat', 'dispatch'].forEach(function (m) {
      var b = btn('cc-seg-btn', T(MODES[m].label), function () { setMode(m); });
      b.setAttribute('role', 'tab');
      segBtns[m] = b;
      seg.appendChild(b);
    });
    var clearBtn = btn('cc-ghost', T('清空对话'), clearChat);
    head.append(seg, clearBtn);
    var modeDesc = h('p', 'cc-mode-desc');

    // 快捷日常入口：点选，不手输。导航型（nav）入口依赖宿主回调提供真实落点，
    // 没传回调就不渲染——宁缺毋假。
    var quick = h('div', 'cc-quick');
    var quickBtns = {};
    QUICK_ACTIONS.forEach(function (q) {
      if (q.nav && typeof opts[q.nav] !== 'function') return;
      var b = btn('cc-chip', T(q.label), function () { runQuick(q.id); });
      quickBtns[q.id] = b;
      quick.appendChild(b);
    });

    // 无模型引导（不假装能聊）
    var guide = h('section', 'cc-guide');
    guide.hidden = true;
    guide.appendChild(h('h3', 'cc-guide-title', T('先连上一个 AI，才能聊天和派活')));
    guide.appendChild(h('p', 'cc-guide-text',
      T('现在还没连上 AI，所以下面发不了消息。不用懂技术，选一种点下去就行。下面「今天怎么样」「帮我清理」是这台电脑自己查的，不用 AI，照常能用。')));
    var guideRow = h('div', 'cc-guide-row');
    guideRow.append(
      btn('cc-guide-choice', T('用这台电脑的 AI（免费、不用联网）'), function () { connectModel('local'); }),
      btn('cc-guide-choice', T('用网上的 AI（点选一家，粘贴一段码）'), function () { connectModel('cloud'); }),
      btn('cc-ghost', T('我连好了，重新检查'), function () { checkModel(true); })
    );
    guide.appendChild(guideRow);

    var list = h('div', 'cc-list');
    list.setAttribute('aria-live', 'polite');
    var empty = h('div', 'cc-empty');
    empty.appendChild(h('p', 'cc-empty-title', T('想让助手帮你做什么？')));
    empty.appendChild(h('p', 'cc-empty-hint', T('点上面的快捷入口，或者在下面说一句话。比如：')));
    var examples = h('div', 'cc-examples');
    ['帮我把这段话改得客气一点', '我上次记的项目做到哪了？', '明天要开会，帮我想想准备什么']
      .forEach(function (ex) {
        var label = T(ex);
        examples.appendChild(btn('cc-chip', label, function () {
          setMode('chat');
          input.value = label;
          syncComposer();
          input.focus();
        }));
      });
    empty.appendChild(examples);

    // 输入区
    var composer = h('div', 'cc-composer');
    var input = document.createElement('textarea');
    input.className = 'cc-input';
    input.rows = 2;
    input.setAttribute('aria-label', T('输入消息'));
    var sendBtn = btn('cc-send', T('发送'), function () { submit(); });
    composer.append(input, sendBtn);
    var hint = h('p', 'cc-hint', T('回车发送 · Shift+回车换行'));

    el.append(head, modeDesc, quick, guide, list, composer, hint);

    function scrollToEnd() { list.scrollTop = list.scrollHeight; }

    function setMode(m) {
      state.mode = m === 'dispatch' ? 'dispatch' : 'chat';
      var info = modeInfo(state.mode);
      ['chat', 'dispatch'].forEach(function (k) {
        segBtns[k].classList.toggle('is-active', k === state.mode);
        segBtns[k].setAttribute('aria-selected', String(k === state.mode));
      });
      modeDesc.textContent = T(info.desc);
      input.placeholder = T(info.placeholder);
      sendBtn.textContent = state.busy ? T('处理中…') : T(info.sendLabel);
      syncComposer();
    }

    function syncComposer() {
      var noModel = state.model.known && !state.model.connected;
      guide.hidden = !noModel;
      input.disabled = noModel;
      // 空文本不再禁用发送键：禁用=点了没反应。真点了就如实说一句，别让界面装死。
      sendBtn.disabled = state.busy || (state.model.known && !state.model.connected);
      QUICK_ACTIONS.forEach(function (q) {
        var qb = quickBtns[q.id];
        if (!qb) return;
        qb.disabled = state.quickBusy ||
          (q.needsModel && (state.busy || noModel));
      });
      if (noModel) input.placeholder = T('先连上 AI，这里就能说话了');
      else if (!state.busy) input.placeholder = T(modeInfo(state.mode).placeholder);
    }

    function connectModel(kind) {
      if (typeof opts.onConnectModel === 'function') opts.onConnectModel(kind);
      else toast(kind === 'local'
        ? T('去「设置」里连接模型：选本机 AI，一键装好自动接入。连好后回来点「重新检查」。')
        : T('去「设置」里连接模型：点选一家网上 AI，粘贴它给的一段码。连好后回来点「重新检查」。'));
    }

    function checkModel(announce) {
      return invoke('cmd_get_state').then(function (s) {
        if (state.destroyed) return;
        state.model = modelStateFromState(s);
        syncComposer();
        if (announce) {
          toast(state.model.connected
            ? tpl('连上了（{label}），可以聊天了', { label: state.model.label })
            : T('还没连上。连好后再点一次重新检查。'));
        }
      }).catch(function () {
        // 查不到状态不拦人：真发的时候后端会如实报错。
        state.model = { known: false, connected: false, label: '' };
        syncComposer();
      });
    }

    // 一条消息：角色、时间、复制；助手声称已做事时加核对提示。
    function addMessage(role, content, ts, extra) {
      empty.remove();
      var wrap = h('div', 'cc-msg cc-msg-' + role);
      var meta = h('div', 'cc-meta');
      meta.appendChild(h('span', 'cc-who',
        role === 'user' ? T('你') : role === 'assistant' ? T('助手') : T('哥白尼')));
      var clock = formatClock(ts);
      if (clock) meta.appendChild(h('span', 'cc-time', clock));
      var copyBtn = btn('cc-copy', T('复制'), function () { copyText(content, copyBtn); });
      meta.appendChild(copyBtn);
      var bubble = h('div', 'cc-bubble', content);
      wrap.append(meta, bubble);
      if (role === 'assistant' && detectClaim(content).claim) {
        wrap.appendChild(h('p', 'cc-claim', T(CLAIM_WARNING)));
      }
      if (extra) wrap.appendChild(extra);
      list.appendChild(wrap);
      scrollToEnd();
      return wrap;
    }

    function copyText(text, button) {
      function done(ok) {
        button.textContent = ok ? T('已复制') : T('复制失败');
        setTimeout(function () { button.textContent = T('复制'); }, 1500);
        if (!ok) toast(T('没复制上，可以长按或选中文字手动复制'));
      }
      if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
        return;
      }
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        done(!!ok);
      } catch (_) { done(false); }
    }

    function loadHistory() {
      var gen = ++state.generation;
      list.textContent = '';
      var loading = h('p', 'cc-loading', T('正在把之前的对话找回来…'));
      list.appendChild(loading);
      return invoke('cmd_get_messages').then(function (raw) {
        if (state.destroyed || gen !== state.generation) return;
        list.textContent = '';
        var msgs = normalizeMessages(raw);
        if (!msgs.length) list.appendChild(empty);
        msgs.forEach(function (m) { addMessage(m.role, m.content, m.ts); });
        scrollToEnd();
      }).catch(function (error) {
        if (state.destroyed || gen !== state.generation) return;
        list.textContent = '';
        var box = h('div', 'cc-error-box');
        box.appendChild(h('p', null, tpl('之前的对话没读出来。{msg}', { msg: classifyError(error).text })));
        box.appendChild(btn('cc-chip', T('重新加载'), loadHistory));
        list.appendChild(box);
      });
    }

    function stageText(kind, sec) {
      if (kind === 'dispatch') return dispatchWaitStage(sec);
      if (kind === 'today') return tpl('正在查今天的情况… 已等 {n} 秒', { n: Math.floor(sec) });
      if (kind === 'clean') return tpl('正在扫描可清理的文件，只看不删… 已等 {n} 秒', { n: Math.floor(sec) });
      return waitStage(sec);
    }
    function startWaiting(kind) {
      empty.remove();
      var wrap = h('div', 'cc-msg cc-msg-assistant cc-waiting');
      var meta = h('div', 'cc-meta');
      meta.appendChild(h('span', 'cc-who', T('助手')));
      var bubble = h('div', 'cc-bubble cc-waiting-bubble');
      var stage = h('span', 'cc-wait-stage', stageText(kind, 0));
      bubble.appendChild(stage);
      wrap.append(meta, bubble);
      if (kind === 'chat') {
        var stopBtn = btn('cc-stop', T('停止'), stopChat);
        bubble.appendChild(stopBtn);
        wrap._stopBtn = stopBtn;
      }
      list.appendChild(wrap);
      scrollToEnd();
      state.startedAt = Date.now();
      clearInterval(state.timer);
      state.timer = setInterval(function () {
        var sec = (Date.now() - state.startedAt) / 1000;
        stage.textContent = stageText(kind, sec);
      }, 500);
      return wrap;
    }
    function endWaiting(wrap) {
      clearInterval(state.timer);
      state.timer = null;
      if (wrap) wrap.remove();
    }

    function setBusy(busy) {
      state.busy = busy;
      sendBtn.textContent = busy ? T('处理中…') : T(modeInfo(state.mode).sendLabel);
      syncComposer();
    }

    function submit() {
      var text = input.value.trim();
      if (!text) {
        // 空输入不静默：按模式如实说一句，光标回输入框。不假装发送过任何东西。
        toast(state.mode === 'dispatch' ? T('先说要做什么，再点派活') : T('先写点内容，再发送'));
        input.focus();
        return;
      }
      if (!canSend({ busy: state.busy, text: text, model: state.model })) return;
      input.value = '';
      syncComposer();
      if (state.mode === 'dispatch') dispatch(text);
      else chat(text, false);
    }

    function chat(text, isRetry) {
      if (state.busy) return;
      setBusy(true);
      var userWrap = isRetry ? null : addMessage('user', text, new Date().toISOString());
      var waiting = startWaiting('chat');
      invoke('cmd_chat', { message: text, retry: !!isRetry }).then(function (reply) {
        endWaiting(waiting);
        addMessage('assistant', String(reply || ''), new Date().toISOString());
      }).catch(function (error) {
        endWaiting(waiting);
        var info = classifyError(error);
        if (info.kind === 'stopped') {
          // 后端已撤回这句：界面也撤掉回显，原文回输入框，不假装发出去过。
          if (userWrap) userWrap.remove();
          if (!input.value.trim()) input.value = text;
          addMessage('system', info.text, new Date().toISOString());
          return;
        }
        if (info.kind === 'no-model') {
          state.model = { known: true, connected: false, label: '' };
        }
        var actions = h('div', 'cc-actions');
        if (info.kind === 'no-model') {
          actions.append(
            btn('cc-chip', T('用这台电脑的 AI'), function () { connectModel('local'); }),
            btn('cc-chip', T('用网上的 AI'), function () { connectModel('cloud'); }),
            btn('cc-chip', T('连好后重试这句'), function () {
              actions.remove();
              chat(text, true);
            })
          );
        } else if (info.kind === 'retry-invalid') {
          actions.appendChild(btn('cc-chip', T('当新消息重新发'), function () {
            actions.remove();
            chat(text, false);
          }));
        } else if (info.kind !== 'busy') {
          actions.appendChild(btn('cc-chip', T('重试'), function () {
            actions.remove();
            chat(text, true);
          }));
        }
        addMessage('assistant', info.text, new Date().toISOString(), actions);
      }).then(function () {
        setBusy(false);
        syncComposer();
        input.focus();
      });
    }

    function stopChat() {
      invoke('cmd_stop_current_chat').then(function (stopped) {
        if (!stopped) toast(T('现在没有正在回复的对话'));
      }).catch(function () { toast(T('停止没成功，再点一次试试')); });
    }

    function dispatch(text) {
      if (state.busy) return;
      setBusy(true);
      addMessage('user', text, new Date().toISOString());
      var waiting = startWaiting('dispatch');
      invoke('cmd_submit_intent', { input: text }).then(function (taskId) {
        endWaiting(waiting);
        var actions = h('div', 'cc-actions');
        if (typeof opts.onOpenTasks === 'function') {
          actions.appendChild(btn('cc-chip', T('看任务进度'), function () { opts.onOpenTasks(taskId); }));
        }
        if (taskId) {
          actions.appendChild(btn('cc-chip', T('停止这个任务'), function () {
            confirmFn(T('确定停止这个任务？停了就不会继续做。')).then(function (ok) {
              if (!ok) return;
              invoke('cmd_stop_task', { id: String(taskId) }).then(function () {
                toast(T('任务已停止'));
                actions.remove();
              }).catch(function (error) { toast(classifyError(error).text); });
            });
          }));
        }
        // 只说建了任务，不虚报完成；要审批的会先来问。
        addMessage('system',
          T('活已经派下去了，任务建好了。要花钱或动重要文件前，会先来问你；做没做完以任务进度和结果为准，这里不提前报完成。'),
          new Date().toISOString(), actions);
      }).catch(function (error) {
        endWaiting(waiting);
        var info = classifyError(error);
        if (info.kind === 'no-model') state.model = { known: true, connected: false, label: '' };
        if (!input.value.trim()) input.value = text; // 原文回来，改完能重派
        var actions = h('div', 'cc-actions');
        if (info.kind === 'no-model') {
          actions.append(
            btn('cc-chip', T('用这台电脑的 AI'), function () { connectModel('local'); }),
            btn('cc-chip', T('用网上的 AI'), function () { connectModel('cloud'); })
          );
        } else {
          actions.appendChild(btn('cc-chip', T('重新派活'), function () {
            actions.remove();
            input.value = '';
            dispatch(text);
          }));
        }
        addMessage('system', tpl('这件活没派出去。{msg}你的原话已放回输入框。', { msg: info.text }),
          new Date().toISOString(), actions);
      }).then(function () {
        setBusy(false);
        syncComposer();
      });
    }

    function runQuick(id) {
      // 导航型：跳到真实工具面（宿主 v11 外壳负责展开右栏并聚焦表单）。
      // 不在本模块里假装发送或生成——草稿/群聊只由真实表单的后端命令创建。
      var navQ = null;
      for (var qi = 0; qi < QUICK_ACTIONS.length; qi++) {
        if (QUICK_ACTIONS[qi].id === id) { navQ = QUICK_ACTIONS[qi]; break; }
      }
      if (navQ && navQ.nav && typeof opts[navQ.nav] === 'function') {
        opts[navQ.nav](navQ.navArg);
        return;
      }
      if (id === 'remember') {
        var plan = rememberPlan(input.value);
        setMode('chat');
        if (plan.action === 'prefill') {
          input.value = plan.text;
          syncComposer();
          input.focus();
          toast(T('在后面写上要记住的事，回车发给我就行'));
          return;
        }
        input.value = '';
        syncComposer();
        chat(plan.text, false);
        return;
      }
      if (state.quickBusy) return;
      state.quickBusy = true;
      syncComposer();
      var label = id === 'today' ? T('今天怎么样') : T('帮我清理');
      addMessage('user', label, new Date().toISOString());
      var waiting = startWaiting(id);
      var job = id === 'today'
        ? invoke('cmd_get_morning_report').then(function (r) {
            endWaiting(waiting);
            addMessage('system', summarizeMorning(r), new Date().toISOString());
          })
        : invoke('cmd_cleaner_scan').then(function (s) {
            endWaiting(waiting);
            var actions = null;
            if (typeof opts.onOpenCleaner === 'function' && Number(s && s.candidates) > 0) {
              actions = h('div', 'cc-actions');
              actions.appendChild(btn('cc-chip', T('去逐项确认清理'), function () { opts.onOpenCleaner(); }));
            }
            addMessage('system', summarizeCleanerScan(s), new Date().toISOString(), actions);
          });
      job.catch(function (error) {
        endWaiting(waiting);
        addMessage('system',
          id === 'today'
            ? tpl('今天的情况没查到。{msg}', { msg: classifyError(error).text })
            : tpl('清理扫描没成功。{msg}', { msg: classifyError(error).text }),
          new Date().toISOString());
      }).then(function () {
        state.quickBusy = false;
        syncComposer();
      });
    }

    function clearChat() {
      if (state.busy) { toast(T('助手还在处理，先等它回完或点停止')); return; }
      confirmFn(T('清空之前的对话？清掉就找不回来了，你的资料和任务不受影响。')).then(function (ok) {
        if (!ok) return;
        invoke('cmd_clear_chat').then(function () {
          toast(T('对话已清空'));
          loadHistory();
        }).catch(function (error) { toast(classifyError(error).text); });
      });
    }

    input.addEventListener('keydown', function (e) {
      if (shouldSendOnKey(e)) { e.preventDefault(); submit(); }
    });
    input.addEventListener('input', syncComposer);

    setMode('chat');
    loadHistory();
    checkModel(false);

    return {
      refresh: function () { loadHistory(); checkModel(false); },
      setMode: setMode,
      focus: function () { input.focus(); },
      destroy: function () {
        state.destroyed = true;
        clearInterval(state.timer);
        el.textContent = '';
        el.classList.remove('cc-root');
      },
    };
  }

  root.CopernicusChat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
