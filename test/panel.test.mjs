import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Store } = require('../dist/store.js');
const { createPanelController } = require('../dist/panel.js');

function makeStore() {
  const mem = new Map();
  const sec = new Map();
  return new Store({
    memento: {
      get(key) { return mem.get(key); },
      async update(key, value) { mem.set(key, value); },
    },
    secrets: {
      get(key) { return Promise.resolve(sec.get(key)); },
      async store(key, value) { sec.set(key, value); },
      async delete(key) { sec.delete(key); },
    },
  });
}

function makeController(overrides = {}) {
  const store = overrides.store || makeStore();
  const messages = [];
  const calls = { activate: [] };
  const controller = createPanelController({
    store,
    importFromVSCode: overrides.importFromVSCode || (async () => ({ groups: [], keys: {}, warnings: [], importedCount: 0 })),
    activate: overrides.activate || (async (group, model, key) => {
      calls.activate.push({ groupId: group.id, modelId: model.id, key });
      return { dir: '/tmp', provider: 'openai-compatible', modelId: model.id, files: [], fingerprint: 'fp1' };
    }),
    readUniAgentState: overrides.readUniAgentState || (async () => undefined),
    postMessage: (m) => messages.push(m),
  });
  return { store, controller, messages, calls };
}

const group = {
  id: 'g1',
  name: 'g',
  apiType: 'chat-completions',
  baseUrl: 'https://x.test/v1',
  models: [{ id: 'm1', name: 'M1', url: 'https://x.test/v1', maxInputTokens: 100, maxOutputTokens: 10, vision: false, toolCalling: true, thinking: false }],
};

test('saveGroup validates stores and posts state', async () => {
  const { store, controller, messages } = makeController();
  await controller.handleMessage({ type: 'saveGroup', group, apiKey: 'sk' });
  assert.equal((await store.listGroups()).length, 1);
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'success'));
  assert.ok(messages.some(m => m.type === 'state'));
});

test('saveGroup rejects invalid group', async () => {
  const { store, controller, messages } = makeController();
  await controller.handleMessage({ type: 'saveGroup', group: { name: 'g', apiType: 'bad', models: [] } });
  assert.equal((await store.listGroups()).length, 0);
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'error'));
});

test('importVSCode saves groups keys and active', async () => {
  const importedGroup = { ...group };
  const { store, controller, messages } = makeController({
    importFromVSCode: async () => ({
      groups: [importedGroup],
      keys: { g1: 'sk-imported' },
      warnings: [],
      importedCount: 1,
      active: { groupId: 'g1', modelId: 'm1' },
    }),
  });
  await controller.handleMessage({ type: 'importVSCode' });
  assert.equal(await store.getApiKey('g1'), 'sk-imported');
  assert.deepEqual(await store.getActive(), { groupId: 'g1', modelId: 'm1' });
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'success'));
});

test('activateModel calls activate and records fingerprint', async () => {
  const { store, controller, messages, calls } = makeController();
  await store.saveGroup(group, 'sk');
  await controller.handleMessage({ type: 'activateModel', groupId: 'g1', modelId: 'm1' });
  assert.equal(calls.activate.length, 1);
  assert.equal(calls.activate[0].key, 'sk');
  const active = await store.getActive();
  assert.equal(active.fingerprint, 'fp1');
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'success'));
});

test('activateModel errors when api key missing', async () => {
  const { store, controller, messages, calls } = makeController();
  await store.saveGroup(group);
  await controller.handleMessage({ type: 'activateModel', groupId: 'g1', modelId: 'm1' });
  assert.equal(calls.activate.length, 0);
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'error'));
});

test('delete active group warns and clears active', async () => {
  const { store, controller, messages } = makeController();
  await store.saveGroup(group, 'sk');
  await store.setActive({ groupId: 'g1', modelId: 'm1' });
  await controller.handleMessage({ type: 'deleteGroup', groupId: 'g1' });
  assert.equal(await store.getActive(), undefined);
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'warning'));
});

test('invalid message posts error toast', async () => {
  const { controller, messages } = makeController();
  await controller.handleMessage({ type: 'hack' });
  assert.ok(messages.some(m => m.type === 'toast' && m.level === 'error'));
});
