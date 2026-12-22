import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  getUniAgentDir,
  activateModel,
  readUniAgentState,
  mergeApiKeys,
  mergeConfigJson,
} = require('../dist/uniAgent.js');

const group = {
  id: 'g1',
  name: 'mimo-tp',
  apiType: 'chat-completions',
  baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
  models: [],
};

const model = {
  id: 'mimo-v2.6-flash',
  name: 'mimo-v2.6-tp',
  url: 'https://token-plan-cn.xiaomimimo.com/v1',
  maxInputTokens: 1024000,
  maxOutputTokens: 128000,
  vision: true,
  toolCalling: true,
  thinking: true,
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hce-uni-'));
}

test('getUniAgentDir resolves paths per platform', () => {
  const mac = getUniAgentDir('darwin', { HOME: '/Users/x' });
  assert.equal(mac, '/Users/x/Library/Application Support/HBuilderV/User/globalStorage/dcloud-ide.uni-agent');
  assert.ok(getUniAgentDir('win32', { APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }).includes('HBuilderV'));
  assert.ok(getUniAgentDir('linux', { HOME: '/home/x' }).includes('.config/HBuilderV'));
});

test('mergeApiKeys preserves unknown keys and overwrites target keys', () => {
  const merged = mergeApiKeys({ UNI_AGENT_API_KEY: 'old', OTHER: 'keep' }, { UNI_AGENT_API_KEY: 'new' });
  assert.equal(merged.UNI_AGENT_API_KEY, 'new');
  assert.equal(merged.OTHER, 'keep');
});

test('mergeConfigJson preserves existing providers and adds target model', () => {
  const existing = {
    provider: {
      openai: { models: { X: { name: 'X' } } },
    },
  };
  const merged = mergeConfigJson(existing, 'openai-compatible', [{
    key: 'mimo-tp/mimo-v2.6-tp',
    apiId: 'mimo-v2.6-flash',
    displayName: 'mimo-tp/mimo-v2.6-tp',
    model,
  }]);
  assert.ok(merged.provider.openai);
  const entry = merged.provider['openai-compatible'].models['mimo-tp/mimo-v2.6-tp'];
  assert.equal(entry.id, 'mimo-v2.6-flash');
  assert.equal(entry.name, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(entry.limit.context, 1024000);
  assert.equal(entry.limit.output, 128000);
  assert.equal(entry.attachment, true);
  assert.equal(entry.reasoning, true);
  assert.equal(entry.tool_call, true);
  assert.deepEqual(entry.modalities.input, ['text', 'image']);
  assert.equal(existing.provider['openai-compatible'], undefined);
});

test('activateModel writes all files and sets modelSelection customKey', () => {
  const dir = tempDir();
  const res = activateModel(dir, group, model, 'sk-abc');
  assert.equal(res.provider, 'openai-compatible');
  assert.equal(res.modelId, 'mimo-v2.6-flash');
  assert.equal(res.modelKey, 'mimo-tp/mimo-v2.6-tp');
  assert.ok(res.fingerprint);

  const apiKeys = JSON.parse(fs.readFileSync(path.join(dir, 'api-keys.json'), 'utf8'));
  assert.equal(apiKeys.UNI_AGENT_API_KEY, 'sk-abc');
  assert.equal(apiKeys.UNI_AGENT_MODEL, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(apiKeys.UNI_AGENT_SMALL_FAST_MODEL, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(apiKeys.UNI_AGENT_MODEL_CONTEXT_WINDOW, undefined);

  const settings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(settings.modelSelection, 'customKey');

  const config = JSON.parse(fs.readFileSync(path.join(dir, 'uni-agent', 'config', 'config.json'), 'utf8'));
  const entry = config.provider['openai-compatible'].models['mimo-tp/mimo-v2.6-tp'];
  assert.equal(entry.id, 'mimo-v2.6-flash');
  assert.equal(entry.name, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(entry.limit.context, 1024000);
  assert.equal(entry.limit.output, 128000);

  const alias = JSON.parse(fs.readFileSync(path.join(dir, 'uni-agent', 'config', 'custom-endpoint-alias.json'), 'utf8'));
  assert.equal(alias.apiId, 'mimo-v2.6-flash');
  assert.deepEqual(alias.modelKeys, ['mimo-tp/mimo-v2.6-tp']);
  assert.equal(alias.displayName, 'mimo-tp/mimo-v2.6-tp');

  const plugin = fs.readFileSync(path.join(dir, 'uni-agent', 'config', 'plugin', 'custom-endpoint-alias.js'), 'utf8');
  assert.ok(plugin.includes('module.exports'));
  assert.ok(plugin.includes('custom-endpoint-alias'));

  const mode = fs.statSync(path.join(dir, 'api-keys.json')).mode & 0o777;
  assert.equal(mode, 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('activateModel writes both keys when display key starts with provider', () => {
  const dir = tempDir();
  const anthropicGroup = { ...group, name: 'anthropic', apiType: 'messages' };
  const res = activateModel(dir, anthropicGroup, model, 'sk-abc');
  assert.equal(res.provider, 'anthropic');
  assert.equal(res.modelKey, 'anthropic/mimo-v2.6-tp');
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'uni-agent', 'config', 'config.json'), 'utf8'));
  assert.equal(config.provider.anthropic.models['anthropic/mimo-v2.6-tp'].id, 'mimo-v2.6-flash');
  assert.equal(config.provider.anthropic.models['mimo-v2.6-tp'].id, 'mimo-v2.6-flash');
  const alias = JSON.parse(fs.readFileSync(path.join(dir, 'uni-agent', 'config', 'custom-endpoint-alias.json'), 'utf8'));
  assert.deepEqual(alias.modelKeys.sort(), ['anthropic/mimo-v2.6-tp', 'mimo-v2.6-tp'].sort());
  fs.rmSync(dir, { recursive: true, force: true });
});

test('activateModel maps messages to anthropic', () => {
  const dir = tempDir();
  const anthropicGroup = { ...group, apiType: 'messages' };
  const res = activateModel(dir, anthropicGroup, model, 'sk-abc');
  assert.equal(res.provider, 'anthropic');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('activateModel rejects invalid existing json and does not overwrite', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'api-keys.json'), '{bad');
  assert.throws(() => activateModel(dir, group, model, 'sk-abc'), /api-keys\.json/);
  assert.equal(fs.readFileSync(path.join(dir, 'api-keys.json'), 'utf8'), '{bad');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('activateModel rejects empty api key', () => {
  const dir = tempDir();
  assert.throws(() => activateModel(dir, group, model, '  '), /API Key/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('readUniAgentState derives active and fingerprint', () => {
  const dir = tempDir();
  const res = activateModel(dir, group, model, 'sk-abc');
  const state = readUniAgentState(dir);
  assert.equal(state.modelSelection, 'customKey');
  assert.equal(state.active.provider, 'openai-compatible');
  assert.equal(state.active.modelId, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(state.active.displayName, 'mimo-tp/mimo-v2.6-tp');
  assert.equal(state.hasApiKeys, true);
  assert.equal(state.fingerprint, res.fingerprint);
  fs.rmSync(dir, { recursive: true, force: true });
});
