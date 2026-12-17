(() => {
  const field = id => document.getElementById('cloud-' + id);
  const active = document.getElementById('default-model');
  const editor = field('editor');
  const list = field('list');
  const status = field('result');
  let profiles = [];
  let previous = 'local';

  function fill() {
    const profile = profiles.find(p => p.name === list.value);
    field('name').value = profile?.name || '';
    field('model').value = profile?.model || '';
    field('url').value = profile?.base_url || '';
    field('protocol').value = profile?.anthropic ? 'anthropic' : 'openai';
    field('key').value = '';
    field('key').required = !profile?.has_key;
    field('delete').hidden = !profile;
    document.getElementById('cloud-model-options').replaceChildren();
    status.textContent = '';
  }

  // 中转站：粘贴内容里若同时有服务地址与密钥（空格/逗号/分号/竖线/换行分隔），自动拆分填充；
  // 拆不出就不动，保持原样粘贴，不猜。
  field('url').addEventListener('paste', event => {
    const text = (event.clipboardData || window.clipboardData).getData('text') || '';
    if (!/https?:\/\/\S+\s+[^\s]+|https?:\/\/\S+[,;|]\S+/.test(text.trim())) return;
    const parts = text.trim().split(/[\s,;|]+/).filter(Boolean);
    if (parts.length !== 2) return;
    const [url, key] = parts.sort((a, b) => (b.startsWith('http') ? 1 : 0) - (a.startsWith('http') ? 1 : 0));
    if (!/^https?:\/\//.test(url)) return;
    event.preventDefault();
    field('url').value = url;
    field('key').value = key;
    status.textContent = uiText('已自动拆分填充服务地址与密钥');
  });

  async function fetchModels() {
    const url = field('url').value.trim();
    const key = field('key').value.trim();
    if (!url) { status.textContent = uiText('先填服务地址'); return; }
    if (!key) { status.textContent = uiText('获取模型列表需要先填 API Key'); return; }
    const button = field('fetch');
    button.disabled = true;
    status.textContent = uiText('获取中…');
    try {
      const ids = await invoke('cmd_list_remote_models', { baseUrl: url, protocol: field('protocol').value, key });
      const options = document.getElementById('cloud-model-options');
      options.replaceChildren(...ids.map(id => new Option(id, id)));
      if (!field('model').value.trim() && ids.length) field('model').value = ids[0];
      status.textContent = uiText('已获取模型列表：') + ids.length;
    } catch (error) {
      status.textContent = String(error);
    } finally {
      button.disabled = false;
    }
  }

  async function refresh(selected = '') {
    const data = await invoke('cmd_list_providers');
    profiles = data.profiles;
    previous = data.active;
    active.replaceChildren(new Option(uiText('仅本机'), 'local'));
    list.replaceChildren(new Option(uiText('新增配置'), ''));
    for (const profile of profiles) {
      const title = profile.name + ' · ' + profile.model;
      list.add(new Option(title, profile.name));
      if (profile.has_key) active.add(new Option(title, profile.name));
    }
    active.value = previous;
    list.value = selected;
    fill();
  }

  async function submit(action) {
    const original = action === 'select' ? active.value : list.value;
    if (action === 'delete' && !confirm(uiText('删除此配置及密钥？'))) return;
    const edit = ['save','test'].includes(action) ? {
      name: field('name').value.trim(),
      model: field('model').value.trim(),
      base_url: field('url').value.trim(),
      anthropic: field('protocol').value === 'anthropic',
      key: field('key').value
    } : null;
    active.disabled = true;
    for (const el of editor.elements) el.disabled = true;
    status.textContent = uiText('处理中…');
    try {
      await invoke('cmd_cloud_profile', {action, original, edit});
      if (action === 'test') {
        status.textContent = uiText('连接成功');
        return;
      }
      if (action === 'select') previous = original;
      else {
        field('key').value = '';
        await refresh(edit?.name || '');
      }
      status.textContent = uiText('已保存');
      updateStatusBar(await invoke('cmd_get_state'));
    } catch (error) {
      active.value = previous;
      status.textContent = uiText(String(error));
    } finally {
      active.disabled = false;
      for (const el of editor.elements) el.disabled = false;
    }
  }
  list.onchange = fill;
  active.onchange = () => submit('select');
  editor.onsubmit = event => {
    event.preventDefault();
    submit('save');
  };
  field('test').onclick = () => {
    if (editor.reportValidity()) submit('test');
  };
  field('fetch').onclick = fetchModels;
  field('delete').onclick = () => submit('delete');
  window.addEventListener('languagechange-ui', () => {
    if (active.options.length) active.options[0].text = uiText('仅本机');
    if (list.options.length) list.options[0].text = uiText('新增配置');
  });
  refresh().catch(error => { status.textContent = String(error); });
})();
