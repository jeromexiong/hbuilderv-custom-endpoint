export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'importVSCode' }
  | { type: 'saveGroup'; group: unknown; apiKey?: string }
  | { type: 'deleteGroup'; groupId: string }
  | { type: 'activateModel'; groupId: string; modelId: string };

export type ParseResult =
  | { ok: true; message: WebviewMessage }
  | { ok: false; error: string };

const SAFE_GROUP_ID = /^[A-Za-z0-9._-]{1,200}$/;

function isValidGroupId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_GROUP_ID.test(value);
}

function isValidModelId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 300;
}

export function parseWebviewMessage(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '消息格式无效' };
  }
  const msg = raw as Record<string, unknown>;
  const type = msg.type;
  if (typeof type !== 'string') return { ok: false, error: '缺少消息类型' };

  switch (type) {
    case 'ready':
    case 'refresh':
    case 'importVSCode':
      return { ok: true, message: { type } };

    case 'saveGroup': {
      if (!msg.group || typeof msg.group !== 'object' || Array.isArray(msg.group)) {
        return { ok: false, error: '端点组数据无效' };
      }
      if (msg.apiKey !== undefined && typeof msg.apiKey !== 'string') {
        return { ok: false, error: 'API Key 格式无效' };
      }
      const group = msg.group as Record<string, unknown>;
      if (group.id !== undefined && !isValidGroupId(group.id)) {
        return { ok: false, error: '端点组 ID 无效' };
      }
      const message: WebviewMessage = { type: 'saveGroup', group: msg.group };
      if (typeof msg.apiKey === 'string') message.apiKey = msg.apiKey;
      return { ok: true, message };
    }

    case 'deleteGroup': {
      if (!isValidGroupId(msg.groupId)) return { ok: false, error: '端点组 ID 无效' };
      return { ok: true, message: { type: 'deleteGroup', groupId: msg.groupId } };
    }

    case 'activateModel': {
      if (!isValidGroupId(msg.groupId)) return { ok: false, error: '端点组 ID 无效' };
      if (!isValidModelId(msg.modelId)) return { ok: false, error: '模型 ID 无效' };
      return { ok: true, message: { type: 'activateModel', groupId: msg.groupId, modelId: msg.modelId } };
    }

    default:
      return { ok: false, error: `未知消息类型：${type}` };
  }
}
