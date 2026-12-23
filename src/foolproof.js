// 傻瓜化 P1（2026-12-23）：页内确认 + 点选/粘贴一段码，替代原生弹窗。
// 原生弹窗在 WebView2 下可能被抑制（清理确认已因此改页内），且手输参数/
// 完整名称对普通用户不友好。这里提供三个入口，调用方都是 async 函数：
//   confirmInPage(message, opts)      -> Promise<boolean>   页内确认
//   askInPage({choices, ...})        -> Promise<string|null> 点选（不用打字）
//   askInPage({chips, value, ...})    -> Promise<string|null> 点选常用说法
//                                        填好可改，或一键粘贴一整段
// 另外给「发送 / 派活」加人话说明：按钮悬停解释 + 输入框下方一行小字。
(function () {
  'use strict';
  const T = key => (typeof uiText === 'function' ? uiText(key) : key);

  function openDialog(build) {
    return new Promise(resolve => {
      const prevFocus = document.activeElement;
      const wrap = document.createElement('div');
      wrap.className = 'fp-overlay';
      const card = document.createElement('div');
      card.className = 'fp-card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      wrap.append(card);
      let settled = false;
      const close = value => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey, true);
        wrap.remove();
        if (prevFocus && prevFocus.focus) prevFocus.focus();
        resolve(value);
      };
      const onKey = event => {
        if (event.key === 'Escape') { event.preventDefault(); close(build.cancelValue); }
        if (event.key === 'Tab') {
          const focusable = [...card.querySelectorAll('button:not([disabled]),textarea,input')]
            .filter(el => el.offsetParent !== null);
          if (!focusable.length) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      };
      document.addEventListener('keydown', onKey, true);
      wrap.addEventListener('click', event => { if (event.target === wrap) close(build.cancelValue); });
      build.render(card, close);
      document.body.append(wrap);
      const focusTarget = card.querySelector('[data-fp-focus]') || card.querySelector('textarea,input,button');
      if (focusTarget) focusTarget.focus();
    });
  }

  function header(card, title, hint) {
    if (title) {
      const h = document.createElement('h3');
      h.className = 'fp-title';
      h.textContent = title;
      card.append(h);
    }
    if (hint) {
      const p = document.createElement('p');
      p.className = 'fp-hint-text';
      p.textContent = hint;
      card.append(p);
    }
  }

  function footer(card, close, cancelValue, okLabel, onOk) {
    const row = document.createElement('div');
    row.className = 'fp-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn';
    cancel.textContent = T('取消');
    cancel.onclick = () => close(cancelValue);
    row.append(cancel);
    let ok = null;
    if (onOk) {
      ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'btn btn-primary';
      ok.textContent = okLabel || T('确定');
      ok.onclick = () => onOk(close);
      row.append(ok);
    }
    card.append(row);
    return { cancel, ok };
  }

  // 页内确认：说清后果，点「确定」才继续；取消/点空白/Esc 都不执行。
  window.confirmInPage = function (message, opts) {
    opts = opts || {};
    return openDialog({
      cancelValue: false,
      render(card, close) {
        const body = document.createElement('p');
        body.className = 'fp-message';
        body.textContent = message;
        card.append(body);
        const { cancel } = footer(card, close, false, opts.okLabel, done => done(true));
        // 破坏性操作默认焦点落在「取消」，回车不会误执行。
        cancel.dataset.fpFocus = '1';
      }
    });
  };

  // 点选 / 粘贴一段码 / 点选常用说法。取消返回 null。
  window.askInPage = function (opts) {
    opts = opts || {};
    return openDialog({
      cancelValue: null,
      render(card, close) {
        header(card, opts.title, opts.hint);

        // 点选模式：候选列成按钮，点一下就是它，绝不让用户照着打字。
        if (Array.isArray(opts.choices)) {
          const list = document.createElement('div');
          list.className = 'fp-choices';
          for (const choice of opts.choices) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fp-choice';
            const label = document.createElement('span');
            label.textContent = choice.label;
            btn.append(label);
            if (choice.hint) {
              const small = document.createElement('small');
              small.textContent = choice.hint;
              btn.append(small);
            }
            btn.onclick = () => close(choice.value);
            list.append(btn);
          }
          card.append(list);
          footer(card, close, null, null, null);
          return;
        }

        // 常用说法点选：点一下填好，可以再改，也可以直接点确定。
        let field;
        if (Array.isArray(opts.chips) && opts.chips.length) {
          const chips = document.createElement('div');
          chips.className = 'fp-chips';
          for (const chip of opts.chips) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fp-chip';
            btn.textContent = chip;
            btn.onclick = () => {
              field.value = chip;
              field.dispatchEvent(new Event('input'));
              field.focus();
            };
            chips.append(btn);
          }
          card.append(chips);
        }

        field = document.createElement(opts.multiline ? 'textarea' : 'input');
        field.className = 'fp-field';
        if (!opts.multiline) field.type = 'text';
        if (opts.multiline) field.rows = 3;
        field.value = opts.value || '';
        if (opts.placeholder) field.placeholder = opts.placeholder;
        field.dataset.fpFocus = '1';
        card.append(field);

        const note = document.createElement('p');
        note.className = 'fp-note';
        note.hidden = true;
        card.append(note);

        const { ok } = footer(card, close, null, opts.okLabel, done => done(field.value));
        const syncOk = () => { ok.disabled = !opts.allowEmpty && !field.value.trim(); };
        field.addEventListener('input', syncOk);
        syncOk();
        field.addEventListener('keydown', event => {
          if (event.key === 'Enter' && !opts.multiline && !ok.disabled) { event.preventDefault(); close(field.value); }
        });

        // 一键粘贴一整段（一段码/路径/名称），不用一个字一个字打；
        // 读不到剪贴板时如实提示手动粘贴的按键，不假装成功。
        if (opts.paste !== false) {
          const paste = document.createElement('button');
          paste.type = 'button';
          paste.className = 'btn fp-paste';
          paste.textContent = T('粘贴');
          paste.onclick = async () => {
            try {
              const text = await navigator.clipboard.readText();
              if (!text) throw new Error('empty clipboard');
              field.value = opts.multiline && field.value.trim()
                ? field.value.replace(/\s*$/, '') + '\n' + text.trim()
                : text.trim();
              field.dispatchEvent(new Event('input'));
              note.hidden = true;
              field.focus();
            } catch (_) {
              note.textContent = T('粘贴没成功，在框里按 Ctrl+V（Mac 按 ⌘V）也可以');
              note.hidden = false;
              field.focus();
            }
          };
          ok.before(paste);
        }
      }
    });
  };

  // 发送 / 派活人话解释：普通用户分不清时，一行小字说清区别，
  // 按钮悬停（title）和读屏（aria-label）给完整说法。
  const SEND_KEY = '发送：只是聊天问答，助手直接回你，不会动手改文件';
  const DISPATCH_KEY = '派活：把这句话变成一件要办的事，助手会去执行；删文件、花钱这类要紧事会先问你';
  const HINT_SEND_KEY = '发送＝聊天问答，马上回你，不动手改文件';
  const HINT_DISPATCH_KEY = '派活＝交给助手去办，会建任务，要紧的事先问你';

  function explainSendDispatch() {
    for (const id of ['chat-send', 'fs-chat-send', 'day-send']) {
      const btn = document.getElementById(id);
      if (btn) { btn.title = T(SEND_KEY); btn.setAttribute('aria-label', T(SEND_KEY)); }
    }
    const dispatchButtons = ['chat-dispatch', 'fs-chat-dispatch']
      .map(id => document.getElementById(id)).filter(Boolean);
    const dayDispatch = document.querySelector('#day-compose .day-tools button[onclick*="dispatchTask"]');
    if (dayDispatch) dispatchButtons.push(dayDispatch);
    for (const btn of dispatchButtons) {
      btn.title = T(DISPATCH_KEY);
      btn.setAttribute('aria-label', T(DISPATCH_KEY));
    }
    const anchors = [
      document.getElementById('chat-input-row'),
      document.getElementById('fs-chat-input')?.closest('div'),
      document.querySelector('#day-compose .day-tools')
    ].filter(Boolean);
    for (const anchor of anchors) {
      let hint = anchor.parentElement?.querySelector(':scope > .fp-send-hint');
      if (!hint) {
        hint = document.createElement('p');
        hint.className = 'fp-send-hint';
        anchor.after(hint);
      }
      hint.textContent = T(HINT_SEND_KEY) + ' · ' + T(HINT_DISPATCH_KEY);
    }
  }
  window.explainSendDispatch = explainSendDispatch;
  document.addEventListener('DOMContentLoaded', explainSendDispatch);
  window.addEventListener('languagechange-ui', explainSendDispatch);
})();
