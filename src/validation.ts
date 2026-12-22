import { randomUUID } from 'node:crypto';
import type { ApiType, EndpointGroup, EndpointModel } from './types';

export type ValidationResult =
  | { ok: true; value: EndpointGroup }
  | { ok: false; error: string };

function toBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1' || value === 1) return true;
  if (value === 'false' || value === '0' || value === 0 || value === undefined || value === null || value === '') return false;
  return undefined;
}

function toNonNegInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.floor(n);
}

export function isValidHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  return /^https?:\/\/\S+/i.test(url.trim());
}

export function validateGroupInput(input: unknown): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '请求数据格式无效' };
  }
  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return { ok: false, error: '端点名称不能为空' };

  const apiType = raw.apiType;
  if (apiType !== 'chat-completions' && apiType !== 'messages') {
    return { ok: false, error: 'API 类型无效' };
  }

  const baseUrlRaw = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
  let baseUrl: string | undefined;
  if (baseUrlRaw) {
    if (!isValidHttpUrl(baseUrlRaw)) {
      return { ok: false, error: 'Base URL 必须以 http:// 或 https:// 开头' };
    }
    baseUrl = baseUrlRaw;
  }

  if (!Array.isArray(raw.models) || raw.models.length === 0) {
    return { ok: false, error: '至少需要一个模型' };
  }

  const seen = new Set<string>();
  const models: EndpointModel[] = [];
  for (let i = 0; i < raw.models.length; i++) {
    const item = raw.models[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `第 ${i + 1} 个模型格式无效` };
    }
    const m = item as Record<string, unknown>;
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id) return { ok: false, error: `第 ${i + 1} 个模型缺少 ID` };
    if (seen.has(id)) return { ok: false, error: `模型 ID 重复：${id}` };
    seen.add(id);

    const modelName = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id;
    const rawUrl = typeof m.url === 'string' ? m.url.trim() : '';
    const url = rawUrl || baseUrl || '';
    if (!isValidHttpUrl(url)) {
      return { ok: false, error: `模型 ${id} 的 URL 必须以 http:// 或 https:// 开头` };
    }

    const maxInputTokens = toNonNegInt(m.maxInputTokens);
    if (maxInputTokens === undefined) return { ok: false, error: `模型 ${id} 的上下文长度无效` };
    const maxOutputTokens = toNonNegInt(m.maxOutputTokens);
    if (maxOutputTokens === undefined) return { ok: false, error: `模型 ${id} 的最大输出长度无效` };

    const vision = toBool(m.vision);
    const toolCalling = toBool(m.toolCalling);
    const thinking = toBool(m.thinking);
    if (vision === undefined || toolCalling === undefined || thinking === undefined) {
      return { ok: false, error: `模型 ${id} 的能力字段必须为布尔值` };
    }

    models.push({
      id,
      name: modelName,
      url,
      maxInputTokens,
      maxOutputTokens,
      vision,
      toolCalling,
      thinking,
    });
  }

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : randomUUID();
  const value: EndpointGroup = {
    id,
    name,
    apiType: apiType as ApiType,
    models,
  };
  if (baseUrl) value.baseUrl = baseUrl;
  return { ok: true, value };
}
