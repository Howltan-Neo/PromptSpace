const labels = {deepseek:'DeepSeek 官方',openai:'OpenAI 官方',relay:'通过接口地址识别'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, letter =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[letter]);
const presets = {apinebula:'https://apinebula.ai/v1',deepseek:'https://api.deepseek.com',openai:'https://api.openai.com/v1'};
export function identifyProvider(value) {
  try {
    const url=new URL(value);
    if (url.protocol!=='https:' || url.username || url.password || url.port || url.search || url.hash) return {};
    const host=url.hostname;
    const path=url.pathname.replace(/\/+$/,'');
    if (host==='apinebula.ai' && ['', '/v1','/wn360g'].includes(path)) return {name:'APINebula',type:'apinebula'};
    if (host==='api.deepseek.com' && ['', '/v1'].includes(path)) return {name:labels.deepseek,type:'deepseek'};
    if (host==='api.openai.com' && ['', '/v1'].includes(path)) return {name:labels.openai,type:'openai'};
    return {name:host};
  } catch { return {}; }
}
const statuses = {
  untested: {label:'未测试',className:'untested'},
  success: {label:'连接正常',className:'success'},
  failed: {label:'连接失败',className:'failed'},
};

function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN',{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
  }).format(date);
}

function connectionRow(connection) {
  const status = statuses[connection.testStatus] || statuses.untested;
  const provider = identifyProvider(connection.baseUrl).name || labels[connection.type] || connection.type;
  const id = escape(connection.id);
  const description = escape(provider + ' ' + connection.model);
  const tested = dateLabel(connection.testedAt);
  const saved = dateLabel(connection.savedAt);
  return `<li class="connection-row" data-connection-id="${id}" tabindex="-1"${connection.active ? ' aria-current="true"' : ''}>
    <div class="connection-row-main">
      <div class="connection-row-title"><strong>${escape(provider)}</strong>${connection.active ? '<span class="connection-current">当前使用</span>' : ''}</div>
      <span class="connection-row-model">${escape(connection.model)}</span>
      <span class="connection-row-url">${escape(connection.baseUrl)}</span>
    </div>
    <div class="connection-row-key"><span class="connection-row-label">API Key</span><span class="connection-key-mask" aria-label="密钥已保存">••••••••••••</span></div>
    <div class="connection-row-status">
      <span class="connection-status ${status.className}">${status.label}</span>
      ${tested ? `<span class="connection-row-time">测试于 ${escape(tested)}</span>` : saved ? `<span class="connection-row-time">保存于 ${escape(saved)}</span>` : ''}
      ${connection.testStatus==='failed' && connection.testMessage ? `<span class="connection-row-message">${escape(connection.testMessage)}</span>` : ''}
    </div>
    <div class="connection-row-actions">
      ${connection.active ? '' : `<button type="button" class="connection-switch" data-action="activate-model-connection" data-id="${id}" aria-label="设为当前 ${description}">设为当前</button>`}
      <button type="button" data-action="edit-model-connection" data-id="${id}" aria-label="编辑 ${description}">编辑</button>
      <button type="button" data-action="test-model-connection" data-id="${id}" aria-label="测试 ${description}">测试</button>
      <button type="button" class="connection-remove" data-action="clear-model-connection" data-id="${id}" aria-label="删除 ${description}">删除</button>
    </div>
  </li>`;
}

export function modelConnectionHistory(state) {
  if (state.capabilities.guest || !state.capabilities.modelVault) return '';
  const connections = state.modelConnections || (state.modelConnection ? [state.modelConnection] : []);
  return `<section class="model-connections model-connections-history" aria-labelledby="model-connections-heading">
    <div class="connection-list-heading"><h3 id="model-connections-heading">已保存的连接</h3></div>
    ${connections.length ? `<ul class="connection-list">${connections.map(connectionRow).join('')}</ul>` : '<p class="connection-empty">还没有保存连接。</p>'}
    <p class="connection-test-help">测试会发送一条短消息，供应商可能计费。</p>
  </section>`;
}

export function modelConnectionForm(state, editingId) {
  if (state.capabilities.guest) return '<p class="small">登录个人空间后可配置自己的 API Key。</p>';
  if (!state.capabilities.modelVault) return '<p class="small">站点暂未启用手动密钥存储。</p>';
  const connections = state.modelConnections || (state.modelConnection ? [state.modelConnection] : []);
  const saved = connections.find(connection=>connection.id===editingId);
  const type = saved?.type ?? 'relay';
  return `<details class="connection-editor"${saved?' open':''}><summary data-teach-target="model-connection">${saved?'编辑连接':'新建连接'}</summary>
  <form id="model-connection-form" class="form-grid" data-current-type="${escape(saved?.type)}" data-current-url="${escape(saved?.baseUrl)}">
    <input type="hidden" name="profileId" value="${escape(saved?.id)}">
    ${state.modelConnectionError ? `<p class="form-error" role="alert">${escape(state.modelConnectionError)}</p><button class="button button-subtle" type="button" data-action="clear-model-connection">清除无法读取的连接</button>` : ''}
    <div class="field"><label for="connection-provider">供应商</label>
      <select name="type" id="connection-provider">
        ${Object.entries(labels).map(([key,label]) => `<option value="${key}"${key===type?' selected':''}>${escape(key==='relay' && type==='relay' ? identifyProvider(saved?.baseUrl).name || label : label)}</option>`).join('')}
        ${type==='apinebula'?'<option value="apinebula" selected>APINebula</option>':''}
      </select>
      ${state.relayShortcut ? `<small>已验证中转站 · <a class="text-link" href="${escape(state.relayShortcut)}" target="_blank" rel="noopener noreferrer">打开 APINebula</a> · <button class="text-link" type="button" data-action="use-relay-shortcut">使用此连接</button></small>` : ''}
    </div>
    <p id="connection-preset" class="small" ${type==='relay'?'hidden':''}>${escape(presets[type])}</p>
    <div class="field" id="connection-url-field" ${type==='relay'?'':'hidden'}>
      <label for="connection-url">服务接口地址</label>
      <input id="connection-url" type="url" name="baseUrl" placeholder="https://relay.example.com/v1" value="${type==='relay'?escape(saved?.baseUrl):''}" ${type==='relay'?'required':'disabled'}>
      <small>填写中转站提供的 HTTPS 接口地址。</small>
    </div>
    <div class="field"><label for="connection-key">API Key</label>
      <div class="model-key-row">
        <input id="connection-key" name="apiKey" type="password" maxlength="1024" autocomplete="new-password"
          spellcheck="false" autocapitalize="off" aria-describedby="connection-key-help" ${saved?'placeholder="•••••••••••• 已保存"':'required'}>
        <button class="button button-secondary" type="button" data-action="toggle-model-key" aria-controls="connection-key">显示</button>
      </div>
      <small id="connection-key-help">${saved?'密钥已保存。留空继续使用，输入新值可更换。':'密钥加密保存在服务端。'}</small>
    </div>
    <div class="field"><label for="connection-model">文本模型</label>
      <input id="connection-model" name="model" list="connection-models" required maxlength="120" value="${escape(saved?.model)}" placeholder="自动填入，也可手动填写">
      <datalist id="connection-models"></datalist>
      <div class="connection-discovery"><button class="button button-secondary" type="button" data-action="discover-models">获取模型</button><small data-model-discovery role="status"></small></div>
    </div>
    <details class="connection-advanced" id="connection-embedding-field" ${type==='deepseek'?'hidden':''}><summary>语义搜索（可选）</summary>
      <div class="field"><label for="connection-embedding">Embedding 模型</label>
      <input id="connection-embedding" name="embeddingModel" list="connection-embeddings" maxlength="120" value="${escape(saved?.embeddingModel)}">
      <datalist id="connection-embeddings"></datalist><small>有可识别的模型时自动填写。启用后可按意思查找资料。</small></div>
    </details>
    <div class="toolbar-left"><button class="button button-primary" type="submit">保存连接</button>${saved?'<button class="button button-secondary" type="button" data-action="cancel-model-edit">取消编辑</button>':''}</div>
    <p class="form-error" role="alert"></p>
  </form></details>`;
}

export function updateModelForm(form, resetModel = false, recognize = false) {
  const address = form.elements.baseUrl;
  const provider = form.elements.type;
  const detected = provider.value==='relay' ? identifyProvider(address.value.trim()) : {};
  if (recognize && detected.type) {
    if (detected.type==='apinebula' && !provider.querySelector('[value="apinebula"]')) provider.add(new Option(detected.name,detected.type));
    provider.value=detected.type;
  }
  const type = provider.value;
  provider.querySelector('[value="relay"]').textContent=type==='relay' && detected.name ? detected.name : labels.relay;
  if (type!=='apinebula') provider.querySelector('[value="apinebula"]')?.remove();
  form.querySelector('#connection-preset').textContent = presets[type] ?? '';
  form.querySelector('#connection-preset').hidden = type === 'relay';
  form.querySelector('#connection-url-field').hidden = type !== 'relay';
  address.disabled = type !== 'relay';
  address.required = type === 'relay';
  form.querySelector('#connection-embedding-field').hidden = type === 'deepseek';
  if (resetModel) {
    form.elements.apiKey.value = '';
    form.elements.model.value = '';
    form.elements.embeddingModel.value = '';
  }
  const relayUrl = address.value.trim().replace(/\/+$/,'');
  const same = type === form.dataset.currentType && (type !== 'relay' || relayUrl === form.dataset.currentUrl);
  form.elements.apiKey.required = !same;
  form.elements.apiKey.placeholder = same ? '•••••••••••• 已保存' : '';
  form.querySelector('#connection-key-help').textContent = same
    ? '密钥已保存。留空继续使用，输入新值可更换。'
    : '首次配置或更换供应商、地址时，请填写对应的密钥。';
}
