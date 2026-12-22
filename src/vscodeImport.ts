import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ActiveSelection, ApiType, EndpointGroup, EndpointModel, ImportResult } from './types';
import { readStateValue } from './secrets';

export interface ParsedVSCodeGroup {
  name: string;
  apiType: ApiType;
  secretKey?: string;
  models: EndpointModel[];
}

function toBool(v: unknown): boolean {
  return v === true || v === 'true';
}

function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function parseVSCodeProviders(rawJson: unknown): ParsedVSCodeGroup[] {
  if (!Array.isArray(rawJson)) return [];
  const result: ParsedVSCodeGroup[] = [];
  for (const entry of rawJson) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const g = entry as Record<string, unknown>;
    if (g.vendor !== 'customendpoint') continue;
    const name = typeof g.name === 'string' ? g.name.trim() : '';
    if (!name) continue;

    const apiType: ApiType = g.apiType === 'messages' ? 'messages' : 'chat-completions';
    let secretKey: string | undefined;
    if (typeof g.apiKey === 'string') {
      const match = /^\$\{input:chat\.lm\.secret\.(.+)\}$/.exec(g.apiKey.trim());
      if (match) secretKey = match[1];
    }

    const models: EndpointModel[] = [];
    if (Array.isArray(g.models)) {
      for (const item of g.models) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const m = item as Record<string, unknown>;
        const id = typeof m.id === 'string' ? m.id.trim() : '';
        if (!id) continue;
        models.push({
          id,
          name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id,
          url: typeof m.url === 'string' ? m.url.trim() : '',
          maxInputTokens: toNumber(m.maxInputTokens),
          maxOutputTokens: toNumber(m.maxOutputTokens),
          vision: toBool(m.vision),
          toolCalling: toBool(m.toolCalling),
          thinking: toBool(m.thinking),
        });
      }
    }

    const parsed: ParsedVSCodeGroup = { name, apiType, models };
    if (secretKey) parsed.secretKey = secretKey;
    result.push(parsed);
  }
  return result;
}

export function readChatLanguageModels(userDir: string): unknown {
  const file = path.join(userDir, 'chatLanguageModels.json');
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

export function readSelectedModelIds(stateDbPath: string): string[] {
  const ids: string[] = [];
  for (const key of ['chat.currentLanguageModel.panel', 'chat.currentLanguageModel.editor']) {
    try {
      const value = readStateValue(stateDbPath, key);
      if (value) ids.push(value);
    } catch {
      // ignore missing/invalid state db
    }
  }
  return ids;
}

export function findActiveSelection(groups: EndpointGroup[], modelIds: string[]): ActiveSelection | undefined {
  for (const raw of modelIds) {
    const parts = String(raw).split('/');
    if (parts.length < 3 || parts[0] !== 'customendpoint') continue;
    const groupName = parts[1];
    const modelId = parts.slice(2).join('/');
    const group = groups.find(g => g.name === groupName);
    if (!group) continue;
    if (!group.models.some(m => m.id === modelId)) continue;
    return { groupId: group.id, modelId };
  }
  return undefined;
}

export interface ImportOptions {
  vscodeUserDir: string;
  existingGroups: EndpointGroup[];
  readSecret?: (secretKey: string) => string | undefined | Promise<string | undefined>;
  activeModelIds?: string[];
}

export async function importVSCodeGroups(options: ImportOptions): Promise<ImportResult> {
  const parsed = parseVSCodeProviders(readChatLanguageModels(options.vscodeUserDir));
  const groups = options.existingGroups.map(g => ({ ...g, models: g.models.map(m => ({ ...m })) }));
  const keys: Record<string, string> = {};
  const warnings: string[] = [];
  let importedCount = 0;

  for (const pg of parsed) {
    if (pg.models.length === 0) {
      warnings.push(`已跳过没有模型的端点组：${pg.name}`);
      continue;
    }

    const existingIndex = groups.findIndex(g => g.name === pg.name);
    let group: EndpointGroup;
    if (existingIndex >= 0) {
      group = groups[existingIndex];
      group.apiType = pg.apiType;
      group.models = pg.models;
    } else {
      group = { id: randomUUID(), name: pg.name, apiType: pg.apiType, models: pg.models };
      groups.push(group);
    }

    if (pg.secretKey && options.readSecret) {
      try {
        const key = await options.readSecret(pg.secretKey);
        if (typeof key === 'string' && key.trim()) keys[group.id] = key.trim();
        else warnings.push(`未能获取端点组的 API Key：${pg.name}`);
      } catch (e) {
        warnings.push(`解密端点组 API Key 失败：${pg.name}（${e instanceof Error ? e.message : String(e)}）`);
      }
    } else if (!pg.secretKey) {
      warnings.push(`端点组没有可识别的 API Key：${pg.name}`);
    }

    importedCount++;
  }

  const active = findActiveSelection(groups, options.activeModelIds ?? []);
  const result: ImportResult = { groups, keys, warnings, importedCount };
  if (active) result.active = active;
  return result;
}
