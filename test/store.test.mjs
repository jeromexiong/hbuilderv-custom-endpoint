import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Store } = require('../dist/store.js');

function makeFakes() {
  const mem = new Map();
  const sec = new Map();
  return {
    mem,
    sec,
    memento: {
      get(key) { return mem.get(key); },
      async update(key, value) { mem.set(key, value); },
    },
    secrets: {
      get(key) { return Promise.resolve(sec.get(key)); },
      async store(key, value) { sec.set(key, value); },
      async delete(key) { sec.delete(key); },
    },
  };
}

const group = {
  id: 'g1',
  name: 'mimo-tp',
  apiType: 'chat-completions',
  baseUrl: 'https://x.test/v1',
  models: [{
    id: 'm1',
    name: 'M1',
    url: 'https://x.test/v1',
    maxInputTokens: 1000,
    maxOutputTokens: 100,
    vision: false,
    toolCalling: true,
    thinking: false,
  }],
};

test('saves and lists groups with hasApiKey view', async () => {
  const f = makeFakes();
  const store = new Store(f);
  await store.saveGroup(group, 'sk-secret');
  const views = await store.getGroupViews();
  assert.equal(views.length, 1);
  assert.equal(views[0].name, 'mimo-tp');
  assert.equal(views[0].hasApiKey, true);
  assert.equal(JSON.stringify(views[0]).includes('sk-secret'), false);
});

test('deleteGroup removes secret and active selection', async () => {
  const f = makeFakes();
  const store = new Store(f);
  await store.saveGroup(group, 'sk-secret');
  await store.setActive({ groupId: 'g1', modelId: 'm1' });
  await store.deleteGroup('g1');
  assert.equal(await store.getActive(), undefined);
  assert.equal(await store.getApiKey('g1'), undefined);
  assert.equal((await store.listGroups()).length, 0);
});

test('malformed stored state recovers to empty', async () => {
  const f = makeFakes();
  f.mem.set('customEndpoints.v1', 'bad');
  const store = new Store(f);
  assert.deepEqual(await store.listGroups(), []);
});

test('saving with empty apiKey deletes secret', async () => {
  const f = makeFakes();
  const store = new Store(f);
  await store.saveGroup(group, 'sk');
  await store.saveGroup(group, '');
  assert.equal(await store.getApiKey('g1'), undefined);
});
