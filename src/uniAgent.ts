import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ActivationResult, EndpointGroup, EndpointModel, UniAgentState } from './types';

export function getUniAgentDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === 'darwin') {
    return path.join(
      env.HOME || os.homedir(),
      'Library',
      'Application Support',
      'HBuilderV',
      'User',
      'globalStorage',
      'dcloud-ide.uni-agent',
    );
  }
  if (platform === 'win32') {
    return path.win32.join(
      env.APPDATA || path.win32.join(env.USERPROFILE || os.homedir(), 'AppData', 'Roaming'),
      'HBuilderV',
      'User',
      'globalStorage',
      'dcloud-ide.uni-agent',
    );
  }
  return path.join(
    env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), '.config'),
    'HBuilderV',
    'User',
    'globalStorage',
    'dcloud-ide.uni-agent',
  );
}

export function getUniAgentFiles(dir: string): { apiKeys: string; settings: string; config: string } {
  return {
    apiKeys: path.join(dir, 'api-keys.json'),
    settings: path.join(dir, 'settings.json'),
    config: path.join(dir, 'uni-agent', 'config', 'config.json'),
  };
}

function readJsonObject(file: string, label: string): Record<string, any> {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} 不是有效的 JSON，已停止写入`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} 不是 JSON 对象，已停止写入`);
  }
  return parsed as Record<string, any>;
}

function writeJsonFile(file: string, value: unknown, mode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(value, null, 2) + '\n';
  if (mode !== undefined) {
    fs.writeFileSync(file, text, { encoding: 'utf8', mode });
    fs.chmodSync(file, mode);
  } else {
    fs.writeFileSync(file, text, 'utf8');
  }
}

export function providerForGroup(group: EndpointGroup): string {
  return group.apiType === 'messages' ? 'anthropic' : 'openai-compatible';
}

function sha256Short(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);
}

export function modelFingerprint(group: EndpointGroup, model: EndpointModel, apiKey: string): string {
  return sha256Short(JSON.stringify({
    provider: providerForGroup(group),
    id: model.id,
    name: model.name,
    url: (model.url || group.baseUrl || '').trim(),
    maxInputTokens: model.maxInputTokens,
    maxOutputTokens: model.maxOutputTokens,
    vision: model.vision,
    toolCalling: model.toolCalling,
    thinking: model.thinking,
    key: sha256Short(apiKey.trim()),
  }));
}

export function mergeApiKeys(existing: Record<string, unknown>, values: Record<string, string>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      result[key] = value;
    }
  }
  return result;
}

export function mergeConfigJson(
  existing: Record<string, any>,
  provider: string,
  model: EndpointModel,
): Record<string, any> {
  const result = JSON.parse(JSON.stringify(existing ?? {})) as Record<string, any>;
  const providers = result.provider && typeof result.provider === 'object' && !Array.isArray(result.provider)
    ? result.provider
    : {};
  const providerRecord = providers[provider] && typeof providers[provider] === 'object' && !Array.isArray(providers[provider])
    ? providers[provider]
    : {};
  providerRecord.id = providerRecord.id || provider;
  providerRecord.name = providerRecord.name || provider;
  providerRecord.models = providerRecord.models && typeof providerRecord.models === 'object' && !Array.isArray(providerRecord.models)
    ? providerRecord.models
    : {};

  const prevModel = providerRecord.models[model.id] && typeof providerRecord.models[model.id] === 'object'
    ? providerRecord.models[model.id]
    : {};
  const limit = prevModel.limit && typeof prevModel.limit === 'object' ? { ...prevModel.limit } : {};
  if (model.maxInputTokens > 0) limit.context = model.maxInputTokens;
  if (model.maxOutputTokens > 0) limit.output = model.maxOutputTokens;

  providerRecord.models[model.id] = {
    ...prevModel,
    name: model.name || model.id,
    limit,
    attachment: !!model.vision,
    reasoning: !!model.thinking,
    tool_call: !!model.toolCalling,
    modalities: {
      input: model.vision ? ['text', 'image'] : ['text'],
      output: ['text'],
    },
  };
  providers[provider] = providerRecord;
  result.provider = providers;
  return result;
}

export function activateModel(
  dir: string,
  group: EndpointGroup,
  model: EndpointModel,
  apiKey: string,
): ActivationResult {
  const key = apiKey.trim();
  if (!key) throw new Error('请先为该端点组设置 API Key');
  const url = (model.url || group.baseUrl || '').trim();
  if (!/^https?:\/\/\S+/i.test(url)) throw new Error('模型 URL 必须以 http:// 或 https:// 开头');

  const { apiKeys: apiKeysFile, settings: settingsFile, config: configFile } = getUniAgentFiles(dir);

  const existingKeys = readJsonObject(apiKeysFile, 'api-keys.json');
  const existingSettings = readJsonObject(settingsFile, 'settings.json');
  const existingConfig = readJsonObject(configFile, 'config/config.json');

  const provider = providerForGroup(group);
  const fingerprint = modelFingerprint(group, model, key);
  const values: Record<string, string> = {
    UNI_AGENT_BASE_URL: url,
    UNI_AGENT_API_KEY: key,
    UNI_AGENT_PROVIDER: provider,
    UNI_AGENT_MODEL: model.id,
    UNI_AGENT_SMALL_FAST_MODEL: model.id,
  };
  if (model.maxInputTokens > 0) {
    values.UNI_AGENT_MODEL_CONTEXT_WINDOW = String(model.maxInputTokens);
  }

  const mergedKeys = mergeApiKeys(existingKeys, values);
  const mergedSettings = { ...existingSettings, modelSelection: 'customKey' };
  const mergedConfig = mergeConfigJson(existingConfig, provider, model);

  writeJsonFile(apiKeysFile, mergedKeys, 0o600);
  writeJsonFile(settingsFile, mergedSettings);
  writeJsonFile(configFile, mergedConfig);

  return {
    dir,
    provider,
    modelId: model.id,
    files: ['api-keys.json', 'settings.json', 'uni-agent/config/config.json'],
    fingerprint,
  };
}

export function readUniAgentState(dir: string): UniAgentState {
  const state: UniAgentState = { hasApiKeys: false };
  const readSafe = (file: string): Record<string, any> => {
    try {
      return readJsonObject(file, path.basename(file));
    } catch {
      return {};
    }
  };
  const files = getUniAgentFiles(dir);
  const settings = readSafe(files.settings);
  const keys = readSafe(files.apiKeys);
  const config = readSafe(files.config);

  if (typeof settings.modelSelection === 'string') {
    state.modelSelection = settings.modelSelection;
  }
  const apiKey = typeof keys.UNI_AGENT_API_KEY === 'string' ? keys.UNI_AGENT_API_KEY.trim() : '';
  const baseUrl = typeof keys.UNI_AGENT_BASE_URL === 'string' ? keys.UNI_AGENT_BASE_URL.trim() : '';
  state.hasApiKeys = apiKey.length > 0 && baseUrl.length > 0;

  const providerRaw = typeof keys.UNI_AGENT_PROVIDER === 'string' ? keys.UNI_AGENT_PROVIDER.trim() : '';
  const modelRaw = typeof keys.UNI_AGENT_MODEL === 'string' ? keys.UNI_AGENT_MODEL.trim() : '';
  if (modelRaw) {
    const provider = providerRaw || 'openai-compatible';
    let modelId = modelRaw;
    if (modelId.startsWith(`${provider}/`)) modelId = modelId.slice(provider.length + 1);
    state.active = { provider, modelId };
    if (baseUrl) state.active.baseUrl = baseUrl;

    const entry = config?.provider?.[provider]?.models?.[modelId];
    if (entry && typeof entry === 'object') {
      const limit = entry.limit && typeof entry.limit === 'object' ? entry.limit : {};
      if (Number(limit.context) > 0) state.active.contextWindow = Number(limit.context);
      if (Number(limit.output) > 0) state.active.maxOutput = Number(limit.output);
    }
    if (entry && typeof entry === 'object' && apiKey) {
      const limit = entry.limit && typeof entry.limit === 'object' ? entry.limit : {};
      const fakeGroup: EndpointGroup = {
        id: '',
        name: provider,
        apiType: provider === 'anthropic' ? 'messages' : 'chat-completions',
        baseUrl,
        models: [],
      };
      const fakeModel: EndpointModel = {
        id: modelId,
        name: typeof entry.name === 'string' && entry.name ? entry.name : modelId,
        url: baseUrl,
        maxInputTokens: Number(limit.context) > 0 ? Number(limit.context) : 0,
        maxOutputTokens: Number(limit.output) > 0 ? Number(limit.output) : 0,
        vision: entry.attachment === true,
        toolCalling: entry.tool_call === true,
        thinking: entry.reasoning === true,
      };
      state.fingerprint = modelFingerprint(fakeGroup, fakeModel, apiKey);
    }
  }
  return state;
}
