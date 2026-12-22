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

export function getUniAgentFiles(dir: string): { apiKeys: string; settings: string; config: string; aliasJson: string; aliasPlugin: string } {
  return {
    apiKeys: path.join(dir, 'api-keys.json'),
    settings: path.join(dir, 'settings.json'),
    config: path.join(dir, 'uni-agent', 'config', 'config.json'),
    aliasJson: path.join(dir, 'uni-agent', 'config', 'custom-endpoint-alias.json'),
    aliasPlugin: path.join(dir, 'uni-agent', 'config', 'plugin', 'custom-endpoint-alias.js'),
  };
}

// uni-agent 以 config/plugin/*.js 加载 opencode 插件（config/package.json 无 type 字段，故为 CJS）。
// 插件把「分组名/模型名」键映射回真实 API 模型 ID，使显示名与请求模型解耦。
const ALIAS_PLUGIN_SOURCE = `"use strict";
// 由 hbuilderv-custom-endpoint 自动生成，勿手工修改
const fs = require("fs");
const path = require("path");

const ALIAS_FILE = path.join(__dirname, "..", "custom-endpoint-alias.json");

function loadAlias() {
  try {
    const raw = JSON.parse(fs.readFileSync(ALIAS_FILE, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    const apiId = typeof raw.apiId === "string" ? raw.apiId.trim() : "";
    if (!apiId) return null;
    return {
      provider: typeof raw.provider === "string" && raw.provider.trim() ? raw.provider.trim() : "openai-compatible",
      apiId,
      displayName: typeof raw.displayName === "string" ? raw.displayName.trim() : "",
      modelKeys: Array.isArray(raw.modelKeys)
        ? raw.modelKeys.filter((k) => typeof k === "string" && k.trim())
        : [],
    };
  } catch {
    return null;
  }
}

module.exports = {
  id: "custom-endpoint-alias",
  server: async function server() {
    return {
      config: async function config(config) {
        try {
          const alias = loadAlias();
          if (!alias || alias.modelKeys.length === 0) return config;
          const providers = (config.provider = config.provider || {});
          const source = (providers[alias.provider] = providers[alias.provider] || {
            id: alias.provider,
            name: alias.provider,
          });
          source.models = source.models || {};
          for (const key of alias.modelKeys) {
            const entry = (source.models[key] = source.models[key] || {});
            entry.id = alias.apiId;
            if (alias.displayName) entry.name = alias.displayName;
            const segments = key.split("/").filter(Boolean);
            if (segments.length < 2) continue;
            const aliasProviderId = segments[0];
            const aliasModelId = segments.slice(1).join("/");
            const aliasProvider = (providers[aliasProviderId] = providers[aliasProviderId] || {
              id: aliasProviderId,
              name: aliasProviderId,
            });
            if (!aliasProvider.npm && source.npm) aliasProvider.npm = source.npm;
            if (!aliasProvider.options && source.options) aliasProvider.options = Object.assign({}, source.options);
            aliasProvider.models = aliasProvider.models || {};
            const aliasEntry = (aliasProvider.models[aliasModelId] = aliasProvider.models[aliasModelId] || {});
            for (const field of ["limit", "attachment", "reasoning", "tool_call", "modalities"]) {
              if (aliasEntry[field] === undefined && entry[field] !== undefined) aliasEntry[field] = entry[field];
            }
            aliasEntry.id = alias.apiId;
            if (alias.displayName) aliasEntry.name = alias.displayName;
            const enabled = Array.isArray(config.enabled_providers) ? config.enabled_providers : [];
            if (!enabled.includes(aliasProviderId)) {
              enabled.push(aliasProviderId);
              config.enabled_providers = enabled;
            }
          }
        } catch (error) {
          console.error("[custom-endpoint-alias]", error && error.message ? error.message : error);
        }
        return config;
      },
    };
  },
};
`;

function writeTextFileIfChanged(file: string, text: string): void {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

export function modelAliasKey(group: EndpointGroup, model: EndpointModel): string {
  const parts = [group.name, model.name || model.id]
    .map(p => String(p || '').trim().replace(/^\/+|\/+$/g, ''))
    .filter(p => p.length > 0);
  return parts.join('/') || model.id;
}

function stripProviderPrefix(modelKey: string, provider: string): string | undefined {
  const segments = modelKey.split('/').filter(Boolean);
  if (segments.length >= 2 && segments[0] === provider) return segments.slice(1).join('/');
  return undefined;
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

export interface ConfigModelEntry {
  key: string;
  apiId: string;
  displayName: string;
  model: EndpointModel;
}

export function mergeConfigJson(
  existing: Record<string, any>,
  provider: string,
  entries: ConfigModelEntry[],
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

  for (const entry of entries) {
    const model = entry.model;
    const prevModel = providerRecord.models[entry.key] && typeof providerRecord.models[entry.key] === 'object'
      ? providerRecord.models[entry.key]
      : {};
    const limit = prevModel.limit && typeof prevModel.limit === 'object' ? { ...prevModel.limit } : {};
    if (model.maxInputTokens > 0) limit.context = model.maxInputTokens;
    if (model.maxOutputTokens > 0) limit.output = model.maxOutputTokens;

    providerRecord.models[entry.key] = {
      ...prevModel,
      id: entry.apiId,
      name: entry.displayName,
      limit,
      attachment: !!model.vision,
      reasoning: !!model.thinking,
      tool_call: !!model.toolCalling,
      modalities: {
        input: model.vision ? ['text', 'image'] : ['text'],
        output: ['text'],
      },
    };
  }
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

  const { apiKeys: apiKeysFile, settings: settingsFile, config: configFile, aliasJson: aliasJsonFile, aliasPlugin: aliasPluginFile } = getUniAgentFiles(dir);

  const existingKeys = readJsonObject(apiKeysFile, 'api-keys.json');
  const existingSettings = readJsonObject(settingsFile, 'settings.json');
  const existingConfig = readJsonObject(configFile, 'config/config.json');

  const provider = providerForGroup(group);
  const modelKey = modelAliasKey(group, model);
  const entryKeys = Array.from(new Set([modelKey, stripProviderPrefix(modelKey, provider)].filter((k): k is string => !!k)));
  const fingerprint = modelFingerprint(group, model, key);
  const values: Record<string, string> = {
    UNI_AGENT_BASE_URL: url,
    UNI_AGENT_API_KEY: key,
    UNI_AGENT_PROVIDER: provider,
    UNI_AGENT_MODEL: modelKey,
    UNI_AGENT_SMALL_FAST_MODEL: modelKey,
  };

  const mergedKeys = mergeApiKeys(existingKeys, values);
  // 上限写在 config 条目里；保留该键会触发 uni-agent 把输出上限重算成 32K
  delete (mergedKeys as Record<string, unknown>).UNI_AGENT_MODEL_CONTEXT_WINDOW;
  const mergedSettings = { ...existingSettings, modelSelection: 'customKey' };
  const mergedConfig = mergeConfigJson(existingConfig, provider, entryKeys.map(k => ({
    key: k,
    apiId: model.id,
    displayName: modelKey,
    model,
  })));

  writeJsonFile(apiKeysFile, mergedKeys, 0o600);
  writeJsonFile(settingsFile, mergedSettings);
  writeJsonFile(configFile, mergedConfig);
  writeJsonFile(aliasJsonFile, {
    provider,
    modelKeys: entryKeys,
    apiId: model.id,
    displayName: modelKey,
  });
  writeTextFileIfChanged(aliasPluginFile, ALIAS_PLUGIN_SOURCE);

  return {
    dir,
    provider,
    modelId: model.id,
    modelKey,
    files: ['api-keys.json', 'settings.json', 'uni-agent/config/config.json', 'uni-agent/config/custom-endpoint-alias.json', 'uni-agent/config/plugin/custom-endpoint-alias.js'],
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
      if (typeof entry.name === 'string' && entry.name.trim()) state.active.displayName = entry.name.trim();
    }
    if (entry && typeof entry === 'object' && apiKey) {
      const limit = entry.limit && typeof entry.limit === 'object' ? entry.limit : {};
      const apiId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : modelId;
      const fakeGroup: EndpointGroup = {
        id: '',
        name: provider,
        apiType: provider === 'anthropic' ? 'messages' : 'chat-completions',
        baseUrl,
        models: [],
      };
      const fakeModel: EndpointModel = {
        id: apiId,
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
