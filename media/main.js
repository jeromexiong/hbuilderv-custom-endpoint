const vscode = acquireVsCodeApi();

const state = {
  groups: [],
  active: undefined,
  uniAgent: undefined,
  stale: false,
  editing: undefined,
  editKey: '',
};

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function newModel() {
  return {
    id: '',
    name: '',
    url: '',
    maxInputTokens: 128000,
    maxOutputTokens: 16000,
    vision: false,
    toolCalling: true,
    thinking: false,
  };
}

function newGroup() {
  return {
    id: '',
    name: '',
    apiType: 'chat-completions',
    baseUrl: '',
    models: [newModel()],
  };
}

function toast(message, level) {
  const node = document.createElement('div');
  node.className = `toast ${level || 'success'}`;
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 5000);
}

function post(message) {
  vscode.postMessage(message);
}

function findGroupView(id) {
  return state.groups.find(g => g.id === id);
}

function renderStatus() {
  const ua = state.uniAgent;
  const activeGroup = state.active ? findGroupView(state.active.groupId) : undefined;
  const lines = [];
  if (ua && ua.active) {
    lines.push(`uni-agent 当前：${esc(ua.active.provider)} / ${esc(ua.active.modelId)}`);
    lines.push(`模型来源：${esc(ua.modelSelection || '未知')}${ua.hasApiKeys ? '，API Key 已写入' : '，API Key 未写入'}`);
  } else {
    lines.push('uni-agent 当前未检测到已激活的自定义模型');
  }
  if (activeGroup) {
    lines.push(`面板选中：${esc(activeGroup.name)} / ${esc(state.active.modelId)}`);
  }
  if (state.stale) {
    lines.push('<span class="badge warn">配置已变更，需要重新激活</span>');
  }
  return `<div class="status-card">
    <h2>当前状态</h2>
    ${lines.map(l => `<div class="status-line">${l}</div>`).join('')}
  </div>`;
}

function renderGroup(group) {
  const activeModel = state.active && state.active.groupId === group.id ? state.active.modelId : '';
  const models = group.models.map(model => {
    const isActive = activeModel === model.id;
    return `<div class="model-item">
      <div class="grow">
        <div class="model-name">${esc(model.name)} ${isActive ? '<span class="badge">已激活</span>' : ''}</div>
        <div class="model-id">${esc(model.id)} · 上下文 ${esc(model.maxInputTokens)} · 输出 ${esc(model.maxOutputTokens)}</div>
      </div>
      <button data-action="activate" data-group="${esc(group.id)}" data-model="${esc(model.id)}" ${isActive ? 'disabled' : ''}>${isActive ? '使用中' : '设为 uni-agent 模型'}</button>
    </div>`;
  }).join('');

  return `<div class="group-card">
    <div class="group-header">
      <div class="grow">
        <div class="group-title">${esc(group.name)}</div>
        <div class="group-meta">
          <span class="badge">${esc(group.apiType)}</span>
          ${group.hasApiKey ? '<span class="badge">Key 已保存</span>' : '<span class="badge warn">缺少 Key</span>'}
          ${group.baseUrl ? `<div>${esc(group.baseUrl)}</div>` : ''}
        </div>
      </div>
      <div class="row">
        <button class="secondary" data-action="edit" data-group="${esc(group.id)}">编辑</button>
        <button class="danger" data-action="delete" data-group="${esc(group.id)}">删除</button>
      </div>
    </div>
    <div class="model-list">${models}</div>
  </div>`;
}

function renderEditor() {
  const group = state.editing;
  if (!group) return '';
  const models = group.models.map((model, index) => `<div class="model-editor" data-index="${index}">
    <div class="row" style="margin-bottom:8px">
      <strong class="grow">模型 ${index + 1}</strong>
      <button class="danger" data-action="remove-model" data-index="${index}">移除</button>
    </div>
    <div class="grid">
      <div class="field"><label>模型 ID</label><input data-field="id" value="${esc(model.id)}" placeholder="gpt-4o"></div>
      <div class="field"><label>显示名</label><input data-field="name" value="${esc(model.name)}" placeholder="可选"></div>
    </div>
    <div class="field"><label>模型 URL</label><input data-field="url" value="${esc(model.url)}" placeholder="可留空，使用组 Base URL"></div>
    <div class="grid">
      <div class="field"><label>上下文长度</label><input type="number" min="0" data-field="maxInputTokens" value="${esc(model.maxInputTokens)}"></div>
      <div class="field"><label>最大输出</label><input type="number" min="0" data-field="maxOutputTokens" value="${esc(model.maxOutputTokens)}"></div>
    </div>
    <div class="checks">
      <label><input type="checkbox" data-field="vision" ${model.vision ? 'checked' : ''}> 图片</label>
      <label><input type="checkbox" data-field="toolCalling" ${model.toolCalling ? 'checked' : ''}> 工具调用</label>
      <label><input type="checkbox" data-field="thinking" ${model.thinking ? 'checked' : ''}> 思考</label>
    </div>
  </div>`).join('');

  return `<div class="modal">
    <div class="modal-card">
      <div class="modal-header">
        <h2>${group._isNew ? '新增端点组' : '编辑端点组'}</h2>
        <button class="secondary" data-action="cancel-edit">关闭</button>
      </div>
      <div class="field"><label>端点名称</label><input data-field="name" value="${esc(group.name || '')}" placeholder="mimo-tp"></div>
      <div class="grid">
        <div class="field"><label>API 类型</label>
          <select data-field="apiType">
            <option value="chat-completions" ${group.apiType !== 'messages' ? 'selected' : ''}>chat-completions</option>
            <option value="messages" ${group.apiType === 'messages' ? 'selected' : ''}>messages</option>
          </select>
        </div>
        <div class="field"><label>Base URL</label><input data-field="baseUrl" value="${esc(group.baseUrl || '')}" placeholder="https://api.example.com/v1"></div>
      </div>
      <div class="field"><label>API Key ${group.hasApiKey ? '（已保存，留空保持不变）' : ''}</label>
        <input type="password" data-field="apiKey" value="${esc(state.editKey)}" placeholder="sk-...">
      </div>
      <div class="row" style="margin-bottom:10px">
        <strong class="grow">模型列表</strong>
        <button class="secondary" data-action="add-model">添加模型</button>
      </div>
      ${models}
      <div class="row" style="justify-content:flex-end;margin-top:10px">
        <button class="secondary" data-action="cancel-edit">取消</button>
        <button data-action="save-group">保存</button>
      </div>
    </div>
  </div>`;
}

function render() {
  const groupsHtml = state.groups.length
    ? state.groups.map(renderGroup).join('')
    : '<div class="empty">还没有端点组。可以点击“从 VS Code 导入”或“新增端点”。</div>';

  document.getElementById('app').innerHTML = `
    <div class="toolbar">
      <button data-action="import">从 VS Code 导入</button>
      <button class="secondary" data-action="add-group">新增端点</button>
      <button class="secondary" data-action="refresh">刷新</button>
    </div>
    ${renderStatus()}
    <h2 style="margin-bottom:8px">端点组</h2>
    ${groupsHtml}
    ${renderEditor()}
  `;
}

function readEditor() {
  const modal = document.querySelector('.modal-card');
  if (!modal || !state.editing) return;
  const group = state.editing;
  const nameInput = modal.querySelector('[data-field="name"]');
  const apiTypeInput = modal.querySelector('select[data-field="apiType"]');
  const baseUrlInput = modal.querySelector('[data-field="baseUrl"]');
  const apiKeyInput = modal.querySelector('input[data-field="apiKey"]');
  group.name = nameInput ? nameInput.value : '';
  group.apiType = apiTypeInput ? apiTypeInput.value : 'chat-completions';
  group.baseUrl = baseUrlInput ? baseUrlInput.value : '';
  state.editKey = apiKeyInput ? apiKeyInput.value : '';

  const editors = Array.from(modal.querySelectorAll('.model-editor'));
  group.models = editors.map(editor => {
    const field = (name) => {
      const el = editor.querySelector(`[data-field="${name}"]`);
      return el ? el.value : '';
    };
    const checked = (name) => {
      const el = editor.querySelector(`input[type="checkbox"][data-field="${name}"]`);
      return !!(el && el.checked);
    };
    return {
      id: field('id'),
      name: field('name'),
      url: field('url'),
      maxInputTokens: Number(field('maxInputTokens')) || 0,
      maxOutputTokens: Number(field('maxOutputTokens')) || 0,
      vision: checked('vision'),
      toolCalling: checked('toolCalling'),
      thinking: checked('thinking'),
    };
  });
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;

  if (action === 'refresh') {
    post({ type: 'refresh' });
    return;
  }
  if (action === 'import') {
    post({ type: 'importVSCode' });
    return;
  }
  if (action === 'add-group') {
    state.editing = { ...newGroup(), _isNew: true };
    state.editKey = '';
    render();
    return;
  }
  if (action === 'edit') {
    const group = findGroupView(button.dataset.group);
    if (!group) return;
    state.editing = {
      ...JSON.parse(JSON.stringify(group)),
      id: group.id,
      models: group.models.map(m => ({ ...m })),
    };
    state.editKey = '';
    render();
    return;
  }
  if (action === 'delete') {
    const group = findGroupView(button.dataset.group);
    if (!group) return;
    if (window.confirm(`确定删除端点组“${group.name}”吗？`)) {
      post({ type: 'deleteGroup', groupId: group.id });
    }
    return;
  }
  if (action === 'activate') {
    post({ type: 'activateModel', groupId: button.dataset.group, modelId: button.dataset.model });
    return;
  }
  if (action === 'add-model') {
    readEditor();
    state.editing.models.push(newModel());
    render();
    return;
  }
  if (action === 'remove-model') {
    readEditor();
    const index = Number(button.dataset.index);
    if (state.editing.models.length <= 1) {
      toast('至少保留一个模型', 'warning');
      return;
    }
    state.editing.models.splice(index, 1);
    render();
    return;
  }
  if (action === 'cancel-edit') {
    state.editing = undefined;
    state.editKey = '';
    render();
    return;
  }
  if (action === 'save-group') {
    readEditor();
    const group = state.editing;
    if (!group) return;
    const payload = {
      name: group.name,
      apiType: group.apiType,
      baseUrl: group.baseUrl,
      models: group.models,
    };
    if (group.id) payload.id = group.id;
    const message = { type: 'saveGroup', group: payload };
    if (state.editKey.trim()) message.apiKey = state.editKey;
    post(message);
  }
});

window.addEventListener('message', (event) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.type === 'state') {
    state.groups = Array.isArray(message.groups) ? message.groups : [];
    state.active = message.active;
    state.uniAgent = message.uniAgent;
    state.stale = message.stale === true;
    render();
    return;
  }
  if (message.type === 'toast') {
    toast(message.message || '', message.level || 'success');
    return;
  }
  if (message.type === 'groupSaved') {
    state.editing = undefined;
    state.editKey = '';
    render();
    return;
  }
  if (message.type === 'openAddGroup') {
    state.editing = { ...newGroup(), _isNew: true };
    state.editKey = '';
    render();
  }
});

post({ type: 'ready' });
