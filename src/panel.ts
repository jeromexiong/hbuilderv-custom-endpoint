import type { ActivationResult, EndpointGroup, EndpointModel, ImportResult, UniAgentState } from './types';
import type { Store } from './store';
import { parseWebviewMessage } from './webviewMessage';
import { validateGroupInput } from './validation';
import { modelFingerprint } from './uniAgent';

export interface PanelDeps {
  store: Store;
  importFromVSCode: () => Promise<ImportResult>;
  activate: (group: EndpointGroup, model: EndpointModel, apiKey: string) => Promise<ActivationResult>;
  readUniAgentState: () => Promise<UniAgentState | undefined>;
  refreshUniAgent?: () => Promise<void> | void;
  postMessage: (message: unknown) => void;
}

export interface PanelController {
  handleMessage(raw: unknown): Promise<void>;
  sendState(): Promise<void>;
}

export function createPanelController(deps: PanelDeps): PanelController {
  async function sendState(): Promise<void> {
    const groups = await deps.store.getGroupViews();
    const active = await deps.store.getActive();
    let uniAgent: UniAgentState | undefined;
    try {
      uniAgent = await deps.readUniAgentState();
    } catch {
      uniAgent = undefined;
    }
    let stale = false;
    if (active) {
      const group = await deps.store.getGroup(active.groupId);
      const model = group?.models.find(m => m.id === active.modelId);
      const apiKey = await deps.store.getApiKey(active.groupId);
      if (!group || !model || !apiKey) {
        stale = true;
      } else {
        const currentFp = modelFingerprint(group, model, apiKey);
        if (active.fingerprint && active.fingerprint !== currentFp) stale = true;
        if (uniAgent?.fingerprint && uniAgent.fingerprint !== currentFp) stale = true;
      }
    }
    deps.postMessage({ type: 'state', groups, active, uniAgent, stale });
  }

  async function handleMessage(raw: unknown): Promise<void> {
    const parsed = parseWebviewMessage(raw);
    if (!parsed.ok) {
      deps.postMessage({ type: 'toast', level: 'error', message: parsed.error });
      return;
    }
    const msg = parsed.message;

    try {
      switch (msg.type) {
        case 'ready':
        case 'refresh':
          await sendState();
          return;

        case 'importVSCode': {
          const result = await deps.importFromVSCode();
          for (const group of result.groups) {
            await deps.store.saveGroup(group, result.keys[group.id]);
          }
          if (result.active) await deps.store.setActive(result.active);
          const warnings = result.warnings.length ? `；${result.warnings.join('；')}` : '';
          deps.postMessage({
            type: 'toast',
            level: result.warnings.length ? 'warning' : 'success',
            message: `已从 VS Code 导入 ${result.importedCount} 个端点组${warnings}`,
          });
          await sendState();
          return;
        }

        case 'saveGroup': {
          const validated = validateGroupInput(msg.group);
          if (!validated.ok) {
            deps.postMessage({ type: 'toast', level: 'error', message: validated.error });
            return;
          }
          await deps.store.saveGroup(validated.value, msg.apiKey);
          deps.postMessage({ type: 'toast', level: 'success', message: '端点组已保存' });
          deps.postMessage({ type: 'groupSaved', groupId: validated.value.id });
          await sendState();
          return;
        }

        case 'deleteGroup': {
          const before = await deps.store.getActive();
          await deps.store.deleteGroup(msg.groupId);
          deps.postMessage({
            type: 'toast',
            level: before?.groupId === msg.groupId ? 'warning' : 'success',
            message: before?.groupId === msg.groupId
              ? '已删除当前激活的端点组，请重新选择模型并激活'
              : '端点组已删除',
          });
          await sendState();
          return;
        }

        case 'activateModel': {
          const group = await deps.store.getGroup(msg.groupId);
          const model = group?.models.find(m => m.id === msg.modelId);
          if (!group || !model) {
            deps.postMessage({ type: 'toast', level: 'error', message: '未找到对应的端点组或模型' });
            return;
          }
          const apiKey = await deps.store.getApiKey(group.id);
          if (!apiKey) {
            deps.postMessage({ type: 'toast', level: 'error', message: '请先为该端点组设置 API Key' });
            return;
          }
          const result = await deps.activate(group, model, apiKey);
          await deps.store.setActive({ groupId: group.id, modelId: model.id, fingerprint: result.fingerprint });
          deps.postMessage({
            type: 'toast',
            level: 'success',
            message: `已切换到 ${group.name}/${model.name || model.id}，正在刷新 uni-agent…`,
          });
          await sendState();
          if (deps.refreshUniAgent) {
            try {
              await deps.refreshUniAgent();
            } catch (e) {
              deps.postMessage({
                type: 'toast',
                level: 'warning',
                message: `已写入配置，但自动刷新失败：${e instanceof Error ? e.message : String(e)}，请手动重载 HBuilderV 窗口`,
              });
            }
          }
          return;
        }
      }
    } catch (e) {
      deps.postMessage({
        type: 'toast',
        level: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return { handleMessage, sendState };
}
