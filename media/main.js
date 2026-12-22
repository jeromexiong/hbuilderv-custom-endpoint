const vscode = acquireVsCodeApi();

const state = {
  groups: [],
  active: undefined,
  uniAgent: undefined,
  stale: false,
  filter: '',
  editing: null,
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

function fmt(n) {
  const v = Number(n) || 0;
  return v >= 1000000 ? (v / 1000000).toFixed(v % 1000000 ? 1 : 0) + 'M'
    : v >= 1000 ? Math.round(v / 1000) + 'K'
    : String(v);
}

function toast(message, level) {
  const node = document.getElementById('toast');
  node.textContent = message || '';
  node.className = 'toast show' + (level === 'error' ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => node.classList.remove('show'), 4200);
}

function post(message) {
  vscode.postMessage(message);
}

function modelRow(model, index) {
  return `<div class="model-editor" data-index="${index}">
    <div class="me-head">
      <span>模型 ${index + 1}</span>
      <button class="ghost" data-action="remove-model" data-index="${index}">移除</button>
    </div>
    <div class="grid">
      <input data-field="id" placeholder="模型 ID" value="${esc(model.id)}">
      <input data-field="name" placeholder="显示名" value="${esc(model.name)}">
      <input data-field="maxInputTokens" type="number" min="0" placeholder="上下文" value="${esc(model.maxInputTokens)}">
      <input data-field="maxOutputTokens" type="number" min="0" placeholder="输出" value="${esc(model.maxOutputTokens)}">
    </div>
    <div class="grid2" style="margin-top:7px">
      <input data-field="url" placeholder="模型 URL（可留空，使用组 Base URL）" value="${esc(model.url)}">
    </div>
    <div class="checks">
      <label><input type="checkbox" data-field="vision" ${model.vision ? 'checked' : ''}> 图片</label>
      <label><input type="checkbox" data-field="toolCalling" ${model.toolCalling ? 'checked' : ''}> 工具调用</label>
      <label><input type="checkbox" data-field="thinking" ${model.thinking ? 'checked' : ''}> 思考</label>
    </div>
  </div>`;
}

function renderEditor() {
  const list = document.getElementById('modelList');
  const group = state.editing;
  if (!group) {
    document.getElementById('modal').classList.remove('open');
    return;
  }
  document.getElementById('sheetTitle').textContent = group.isNew ? '新增端点组' : '编辑端点组';
  document.getElementById('fName').value = group.name || '';
  document.getElementById('fType').value = group.apiType || 'chat-completions';
  document.getElementById('fBase').value = group.baseUrl || '';
  document.getElementById('fKey').value = state.editKey || '';
  document.getElementById('fKey').placeholder = group.hasApiKey ? '已保存，留空保持不变' : 'sk-...';
  list.innerHTML = group.models.map(modelRow).join('');
  document.getElementById('modal').classList.add('open');
}

function readEditor() {
  const group = state.editing;
  if (!group) return;
  group.name = document.getElementById('fName').value;
  group.apiType = document.getElementById('fType').value;
  group.baseUrl = document.getElementById('fBase').value;
  state.editKey = document.getElementById('fKey').value;
  group.models = Array.from(document.querySelectorAll('#modelList .model-editor')).map(editor => {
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

function renderHero() {
  const ua = state.uniAgent;
  const active = ua && ua.active ? ua.active : null;
  const live = document.querySelector('.live');
  live.className = 'live' + (active ? '' : ' off');
  live.innerHTML = `<i></i>${active ? 'active' : 'inactive'}`;
  let heroLabel = '未激活';
  if (active) {
    if (active.displayName) {
      heroLabel = active.displayName;
    } else {
      const group = state.groups.find(g => g.name === active.provider || (g.id === state.active?.groupId));
      let model = group?.models.find(m => m.id === active.modelId);
      if (!model) {
        for (const g of state.groups) {
          const found = g.models.find(m => m.id === active.modelId);
          if (found) { model = found; break; }
        }
      }
      const groupName = group ? group.name : active.provider;
      heroLabel = model ? `${groupName}/${model.name || model.id}` : `${active.provider}/${active.modelId}`;
    }
  }
  document.getElementById('heroName').textContent = heroLabel;
  const sub = document.getElementById('heroSub');
  if (active) {
    const provider = active.provider || 'openai-compatible';
    sub.innerHTML = `${esc(active.baseUrl || '')} · <b>${esc(provider)}</b>`;
  } else {
    sub.textContent = '点击下方通道切换到 uni-agent';
  }
  document.getElementById('meterCtx').textContent = active ? `上下文 ${fmt(active.contextWindow || 0)}` : '上下文 —';
  document.getElementById('meterOut').textContent = active ? `输出 ${fmt(active.maxOutput || 0)}` : '输出 —';
  const width = active && active.contextWindow ? Math.min(100, Math.max(20, Math.round(active.contextWindow / 1200000 * 100))) : 0;
  document.getElementById('meterFill').style.width = width + '%';
}

function renderStats() {
  const groups = state.groups.length;
  const models = state.groups.reduce((s, g) => s + g.models.length, 0);
  const keys = state.groups.filter(g => g.hasApiKey).length;
  document.getElementById('statGroups').textContent = String(groups);
  document.getElementById('statModels').textContent = String(models);
  document.getElementById('statKeys').textContent = `${keys}/${groups}`;
}

function renderGroups() {
  const q = state.filter.trim().toLowerCase();
  let shown = 0;
  const html = state.groups.map(group => {
    const models = group.models.filter(m =>
      !q || group.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
    if (!models.length) return '';
    shown += models.length;
    const rows = models.map(model => {
      const on = state.active && state.active.groupId === group.id && state.active.modelId === model.id;
      return `<div class="channel ${on ? 'on' : ''}" data-pick="${esc(group.id)}" data-model="${esc(model.id)}">
        <span class="ch-dot"></span>
        <div class="ch-main">
          <div class="ch-name">${esc(model.name)}</div>
          <div class="ch-meta">${esc(model.id)} · ${fmt(model.maxInputTokens)} / ${fmt(model.maxOutputTokens)}</div>
        </div>
        <button class="ch-state" data-pick="${esc(group.id)}" data-model="${esc(model.id)}">${on ? '使用中' : '切换'}</button>
      </div>`;
    }).join('');
    const meta = [
      `<span class="pill ${group.apiType === 'messages' ? 'msg' : 'cmpl'}">${esc(group.apiType === 'messages' ? 'messages' : 'chat')}</span>`,
      `<span class="pill ${group.hasApiKey ? 'keyok' : 'nokey'}">${group.hasApiKey ? 'key' : '缺 key'}</span>`,
    ].join('');
    return `<div class="group">
      <div class="group-head">
        <span class="group-name">${esc(group.name)}</span>
        ${meta}
        <button class="ghost" data-action="edit" data-group="${esc(group.id)}">编辑</button>
        <button class="ghost" data-action="delete" data-group="${esc(group.id)}">删</button>
      </div>
      <div class="rows">${rows}</div>
    </div>`;
  }).join('');
  document.getElementById('groups').innerHTML = html || '<div class="empty">没有匹配的通道</div>';
  document.getElementById('count').textContent = `${shown} 个通道`;
}

function render() {
  renderHero();
  renderStats();
  renderGroups();
  renderEditor();
}

function newModel() {
  return { id: '', name: '', url: '', maxInputTokens: 128000, maxOutputTokens: 16000, vision: false, toolCalling: true, thinking: false };
}

function openNewGroup() {
  state.editing = { name: '', apiType: 'chat-completions', baseUrl: '', models: [newModel()], isNew: true };
  state.editKey = '';
  render();
}

function openEditGroup(groupId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) return;
  state.editing = JSON.parse(JSON.stringify(group));
  state.editKey = '';
  render();
}

document.addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-action], .channel[data-pick]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'import') {
    post({ type: 'importVSCode' });
    return;
  }
  if (action === 'add-group') {
    openNewGroup();
    return;
  }
  if (action === 'refresh') {
    post({ type: 'refresh' });
    return;
  }
  if (action === 'edit') {
    openEditGroup(btn.dataset.group);
    return;
  }
  if (action === 'delete') {
    const group = state.groups.find(g => g.id === btn.dataset.group);
    if (!group) return;
    if (window.confirm(`确定删除端点组「${group.name}」吗？`)) {
      post({ type: 'deleteGroup', groupId: group.id });
    }
    return;
  }
  if (action === 'add-model' || btn.id === 'btnAddModel') {
    readEditor();
    if (!state.editing) return;
    state.editing.models.push(newModel());
    render();
    return;
  }
  if (action === 'remove-model') {
    readEditor();
    const index = Number(btn.dataset.index);
    if (!state.editing || state.editing.models.length <= 1) {
      toast('至少保留一个模型', 'error');
      return;
    }
    state.editing.models.splice(index, 1);
    render();
    return;
  }

  if (btn.classList.contains('channel')) {
    const groupId = btn.dataset.pick;
    const modelId = btn.dataset.model;
    if (state.active && state.active.groupId === groupId && state.active.modelId === modelId) return;
    post({ type: 'activateModel', groupId, modelId });
  }
});

document.getElementById('btnImport').addEventListener('click', () => post({ type: 'importVSCode' }));
document.getElementById('btnAdd').addEventListener('click', () => openNewGroup());
document.getElementById('btnCancel').addEventListener('click', () => {
  state.editing = null;
  document.getElementById('modal').classList.remove('open');
});
document.getElementById('btnSave').addEventListener('click', () => {
  readEditor();
  const group = state.editing;
  if (!group) return;
  const payload = {
    id: group.id,
    name: group.name,
    apiType: group.apiType,
    baseUrl: group.baseUrl,
    models: group.models,
  };
  if (!group.id) delete payload.id;
  const message = { type: 'saveGroup', group: payload };
  if (state.editKey.trim()) message.apiKey = state.editKey;
  post(message);
});
document.getElementById('btnAddModel').addEventListener('click', () => {
  readEditor();
  if (!state.editing) return;
  state.editing.models.push(newModel());
  render();
});
document.getElementById('filter').addEventListener('input', (event) => {
  state.filter = event.target.value;
  renderGroups();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    state.editing = null;
    document.getElementById('modal').classList.remove('open');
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
    state.editing = null;
    document.getElementById('modal').classList.remove('open');
    return;
  }
  if (message.type === 'openAddGroup') {
    openNewGroup();
  }
});

post({ type: 'ready' });
