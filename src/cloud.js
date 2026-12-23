// 傻瓜化云模型（1.0）：只粘贴一段码，自动拆分校验。
// 支持：① 服务商给的整段文本（地址+Key，空格/逗号/分号/竖线/换行分隔）
// ② 环境变量式多行（OPENAI_API_KEY=… / OPENAI_BASE_URL=… / MODEL=…）
// ③ JSON（{"apiKey":…,"baseUrl":…,"model":…}）④ 只粘贴一个 Key。
// 校验：Key 无空格且长度足够；地址必须 https（本机 localhost 除外）；
// 拆不出/校验不过返回 null，界面如实提示，不猜、不乱填。
function parseCloudPaste(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  let url = '', key = '', model = '';
  // JSON 形式
  if (raw.startsWith('{')) {
    try {
      const obj = JSON.parse(raw);
      key = obj.apiKey || obj.api_key || obj.key || '';
      url = obj.baseUrl || obj.base_url || obj.url || obj.endpoint || '';
      model = obj.model || '';
    } catch (e) { /* 不是 JSON，继续按文本拆 */ }
  }
  // 环境变量式 key=value 多行
  if (!key && /=/.test(raw)) {
    for (const line of raw.split(/\r?\n/)) {
      const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"?([^"\s]+)"?$/);
      if (!m) continue;
      const name = m[1].toUpperCase();
      if (/(API_?KEY|TOKEN|SECRET)$/.test(name)) key = m[2];
      else if (/(BASE_?URL|ENDPOINT|API_?URL)$/.test(name)) url = m[2];
      else if (name === 'MODEL' || name.endsWith('_MODEL')) model = m[2];
    }
  }
  // 地址 + Key 混排（空格/逗号/分号/竖线/换行分隔）
  if (!key || !url) {
    const parts = raw.split(/[\s,;|]+/).filter(Boolean);
    for (const part of parts) {
      if (/^https?:\/\//.test(part) && !url) url = part;
      else if (!key && part.length >= 8 && !part.includes('=')) key = part;
    }
  }
  key = String(key || '').trim();
  url = String(url || '').trim().replace(/\/+$/, '');
  model = String(model || '').trim();
  // 校验：Key 不能含空格、长度足够；地址 https（localhost/127.0.0.1 可 http）
  if (!key || /\s/.test(key) || key.length < 8) return null;
  if (url && !/^https:\/\/[^\s]+$/.test(url) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s]*)?$/.test(url)) return null;
  if (model && /\s/.test(model)) model = '';
  const protocol = (url.includes('anthropic') || key.startsWith('sk-ant-'))
    ? 'anthropic' : 'openai';
  return { url, key, model, protocol };
}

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
    setModelOptions(profile?.model ? [profile.model] : [], profile?.model || '');
    field('url').value = profile?.base_url || '';
    field('protocol').value = profile?.anthropic ? 'anthropic' : 'openai';
    field('key').value = '';
    field('key').required = !profile?.has_key;
    field('delete').hidden = !profile;
    status.textContent = '';
  }

  // 模型点选：下拉只列真实拉取到的模型（或已保存的当前模型），不手输参数。
  function setModelOptions(ids, selected) {
    const select = field('model');
    const unique = [...new Set(ids.filter(Boolean))];
    if (selected && !unique.includes(selected)) unique.unshift(selected);
    select.replaceChildren(...unique.map(id => new Option(id, id)));
    select.value = selected || unique[0] || '';
  }

  // 一段码粘贴：粘到 Key 框或服务地址框都自动拆分校验并填好；
  // 地址与 Key 齐了就自动拉模型列表，用户只需点选模型再保存。
  async function applyCloudPaste(event) {
    const text = (event.clipboardData || window.clipboardData).getData('text') || '';
    const parsed = parseCloudPaste(text);
    if (!parsed) {
      // 单个 Key 正常粘贴不拦截；明显是整段文本却拆不出才提示。
      if (/[\s,;|]/.test(text.trim())) {
        event.preventDefault();
        status.textContent = uiText('没认出这段内容：请粘贴服务商给的 Key，或地址加 Key 一整段');
      }
      return;
    }
    event.preventDefault();
    field('key').value = parsed.key;
    if (parsed.url) field('url').value = parsed.url;
    field('protocol').value = parsed.protocol;
    if (parsed.model) setModelOptions([parsed.model], parsed.model);
    status.textContent = parsed.url
      ? uiText('已自动拆分填充服务地址与密钥')
      : uiText('已填好 Key：点选服务商或填服务地址后获取模型列表');
    if (field('url').value.trim()) await fetchModels();
  }
  field('key').addEventListener('paste', applyCloudPaste);
  field('url').addEventListener('paste', applyCloudPaste);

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
    setModelOptions([], '');
    field('key').value = '';
    field('key').required = true;
    field('delete').hidden = true;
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
      setModelOptions(ids, field('model').value);
      status.textContent = uiText('已获取模型列表，点选一个模型：') + ids.length;
    } catch (error) {
      status.textContent = humanError(error);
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
    if (action === 'delete' && !await confirmInPage(uiText('删除此配置及密钥？'))) return;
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
      status.textContent = humanError(error);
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
  refresh().catch(error => { status.textContent = humanError(error); });
})();
