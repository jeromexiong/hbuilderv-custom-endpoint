import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  parseVSCodeProviders,
  readChatLanguageModels,
  importVSCodeGroups,
  findActiveSelection,
} = require('../dist/vscodeImport.js');

test('parses only customendpoint groups and maps fields', () => {
  const raw = [
    {
      name: 'mimo-tp',
      vendor: 'customendpoint',
      apiKey: '${input:chat.lm.secret.abc123}',
      apiType: 'chat-completions',
      models: [
        {
          id: 'mimo-v2.6-flash',
          name: 'mimo-v2.6-tp',
          url: 'https://example.com/v1',
          toolCalling: true,
          vision: false,
          thinking: true,
          maxInputTokens: 1024000,
          maxOutputTokens: 128000,
        },
      ],
    },
    { name: 'skip', vendor: 'openai', models: [] },
  ];
  const parsed = parseVSCodeProviders(raw);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, 'mimo-tp');
  assert.equal(parsed[0].secretKey, 'abc123');
  assert.equal(parsed[0].models[0].vision, false);
  assert.equal(parsed[0].models[0].thinking, true);
});

test('imports from fixture and upserts by name keeping existing group id', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hce-import-'));
  fs.writeFileSync(path.join(dir, 'chatLanguageModels.json'), JSON.stringify([
    {
      name: 'group-a',
      vendor: 'customendpoint',
      apiKey: '${input:chat.lm.secret.k1}',
      apiType: 'messages',
      models: [{ id: 'm1', name: 'M1', url: 'https://a.test/v1', maxInputTokens: 100, maxOutputTokens: 10 }],
    },
    {
      name: 'group-b',
      vendor: 'customendpoint',
      models: [{ id: 'm2', url: 'https://b.test/v1' }],
    },
  ]));

  const existing = [{
    id: 'old-id-a',
    name: 'group-a',
    apiType: 'chat-completions',
    models: [],
  }];

  const result = await importVSCodeGroups({
    vscodeUserDir: dir,
    existingGroups: existing,
    readSecret: async () => 'sk-secret',
    activeModelIds: ['customendpoint/group-a/m1'],
  });

  assert.equal(result.importedCount, 2);
  const a = result.groups.find(g => g.name === 'group-a');
  assert.equal(a.id, 'old-id-a');
  assert.equal(a.apiType, 'messages');
  assert.equal(result.keys['old-id-a'], 'sk-secret');
  assert.equal(result.active.groupId, 'old-id-a');
  assert.equal(result.active.modelId, 'm1');
  assert.ok(result.warnings.some(w => w.includes('group-b')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('import keeps group without key when decrypt fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hce-import-'));
  fs.writeFileSync(path.join(dir, 'chatLanguageModels.json'), JSON.stringify([
    {
      name: 'group-a',
      vendor: 'customendpoint',
      apiKey: '${input:chat.lm.secret.k1}',
      models: [{ id: 'm1', url: 'https://a.test/v1' }],
    },
  ]));
  const result = await importVSCodeGroups({
    vscodeUserDir: dir,
    existingGroups: [],
    readSecret: () => { throw new Error('keychain denied'); },
  });
  assert.equal(result.importedCount, 1);
  assert.equal(Object.keys(result.keys).length, 0);
  assert.ok(result.warnings.some(w => w.includes('解密')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findActiveSelection handles model ids with slash', () => {
  const groups = [{ id: 'g', name: 'g', apiType: 'chat-completions', models: [{ id: 'org/model', url: 'https://x.test', maxInputTokens: 0, maxOutputTokens: 0, vision: false, toolCalling: false, thinking: false }] }];
  const active = findActiveSelection(groups, ['customendpoint/g/org/model']);
  assert.deepEqual(active, { groupId: 'g', modelId: 'org/model' });
});

test('readChatLanguageModels returns empty on missing or invalid file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hce-import-'));
  assert.deepEqual(readChatLanguageModels(dir), []);
  fs.writeFileSync(path.join(dir, 'chatLanguageModels.json'), '{bad json');
  assert.deepEqual(readChatLanguageModels(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
