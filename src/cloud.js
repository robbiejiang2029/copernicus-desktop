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

  // 哲学⑧：服务商点选卡片——地址与协议自动填好，用户只粘贴 Key；
  // 自定义地址属于技术参数，收进高级设置。
  const CLOUD_PROVIDERS = [
    { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', protocol: 'openai' },
    { id: 'anthropic', name: 'Anthropic', url: 'https://api.anthropic.com', protocol: 'anthropic' },
    { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com', protocol: 'openai' },
    { id: 'kimi', name: 'Kimi', url: 'https://api.moonshot.cn/v1', protocol: 'openai' },
    { id: 'glm', name: '智谱 GLM', url: 'https://open.bigmodel.cn/api/paas/v4', protocol: 'openai' },
    { id: 'custom', name: () => uiText('中转站 / 自定义'), url: '', protocol: 'openai' },
  ];
  function chooseCloudProvider(provider) {
    list.value = '';
    field('name').value = provider.id === 'custom' ? '' : provider.name;
    field('protocol').value = provider.protocol;
    field('url').value = provider.url;
    field('model').value = '';
    field('key').value = '';
    field('key').required = true;
    field('delete').hidden = true;
    document.getElementById('cloud-model-options').replaceChildren();
    status.textContent = provider.url
      ? uiText('已填好服务地址：粘贴 Key 后获取模型列表')
      : uiText('请在高级设置填写服务地址');
    if (!provider.url) {
      const advanced = document.getElementById('cloud-advanced');
      if (advanced) advanced.open = true;
      field('url').focus();
    } else {
      field('key').focus();
    }
  }
  function renderCloudProviderCards() {
    const target = document.getElementById('cloud-provider-cards');
    if (!target) return;
    target.replaceChildren();
    for (const provider of CLOUD_PROVIDERS) {
      const card = document.createElement('article');
      card.className = 'task-item preset-card';
      card.style.cursor = 'pointer';
      card.onclick = () => chooseCloudProvider(provider);
      const title = document.createElement('strong');
      title.textContent = provider.id === 'custom' ? provider.name() : provider.name;
      const hint = document.createElement('small');
      hint.textContent = provider.url ? uiText('点选自动填好地址，粘贴 Key 即可') : uiText('自定义地址，走高级设置');
      card.append(title, hint);
      target.append(card);
    }
  }
  renderCloudProviderCards();
  window.addEventListener('languagechange-ui', renderCloudProviderCards);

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
