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
    status.textContent = '';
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
  field('delete').onclick = () => submit('delete');
  window.addEventListener('languagechange-ui', () => {
    if (active.options.length) active.options[0].text = uiText('仅本机');
    if (list.options.length) list.options[0].text = uiText('新增配置');
  });
  refresh().catch(error => { status.textContent = String(error); });
})();
