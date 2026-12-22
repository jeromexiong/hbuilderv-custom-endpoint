import type { ActiveSelection, EndpointGroup, EndpointModel, GroupView } from './types';

export interface MementoLike {
  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): PromiseLike<void> | void;
}

export interface SecretStorageLike {
  get(key: string): PromiseLike<string | undefined> | string | undefined;
  store(key: string, value: string): PromiseLike<void> | void;
  delete(key: string): PromiseLike<void> | void;
}

interface StoredState {
  groups: EndpointGroup[];
  active?: ActiveSelection;
}

const STATE_KEY = 'customEndpoints.v1';
const SECRET_PREFIX = 'customEndpoints.apiKey.';

function sanitizeModel(raw: any): EndpointModel | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return undefined;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    url: typeof raw.url === 'string' ? raw.url.trim() : '',
    maxInputTokens: typeof raw.maxInputTokens === 'number' && raw.maxInputTokens >= 0 ? raw.maxInputTokens : 0,
    maxOutputTokens: typeof raw.maxOutputTokens === 'number' && raw.maxOutputTokens >= 0 ? raw.maxOutputTokens : 0,
    vision: raw.vision === true,
    toolCalling: raw.toolCalling === true,
    thinking: raw.thinking === true,
  };
}

function sanitizeStored(raw: unknown): StoredState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { groups: [] };
  const data = raw as any;
  const groups: EndpointGroup[] = [];
  if (Array.isArray(data.groups)) {
    for (const g of data.groups) {
      if (!g || typeof g !== 'object') continue;
      if (typeof g.id !== 'string' || !g.id.trim() || typeof g.name !== 'string' || !g.name.trim()) continue;
      if (!Array.isArray(g.models)) continue;
      const models = g.models.map(sanitizeModel).filter((m: EndpointModel | undefined): m is EndpointModel => !!m);
      const group: EndpointGroup = {
        id: g.id,
        name: g.name,
        apiType: g.apiType === 'messages' ? 'messages' : 'chat-completions',
        models,
      };
      if (typeof g.baseUrl === 'string' && g.baseUrl.trim()) group.baseUrl = g.baseUrl.trim();
      groups.push(group);
    }
  }
  const state: StoredState = { groups };
  if (data.active && typeof data.active === 'object'
    && typeof data.active.groupId === 'string' && typeof data.active.modelId === 'string') {
    state.active = { groupId: data.active.groupId, modelId: data.active.modelId };
    if (typeof data.active.fingerprint === 'string') state.active.fingerprint = data.active.fingerprint;
  }
  return state;
}

export class Store {
  constructor(private readonly deps: { memento: MementoLike; secrets: SecretStorageLike }) {}

  private readState(): StoredState {
    const raw = this.deps.memento.get<unknown>(STATE_KEY);
    return sanitizeStored(raw);
  }

  private async writeState(state: StoredState): Promise<void> {
    await this.deps.memento.update(STATE_KEY, state);
  }

  async listGroups(): Promise<EndpointGroup[]> {
    return this.readState().groups;
  }

  async getGroup(id: string): Promise<EndpointGroup | undefined> {
    return this.readState().groups.find(g => g.id === id);
  }

  async saveGroup(group: EndpointGroup, apiKey?: string): Promise<void> {
    const state = this.readState();
    const index = state.groups.findIndex(g => g.id === group.id);
    if (index >= 0) state.groups[index] = group;
    else state.groups.push(group);
    await this.writeState(state);

    if (apiKey !== undefined) {
      if (apiKey.trim()) await this.deps.secrets.store(SECRET_PREFIX + group.id, apiKey);
      else await this.deps.secrets.delete(SECRET_PREFIX + group.id);
    }
  }

  async deleteGroup(id: string): Promise<void> {
    const state = this.readState();
    state.groups = state.groups.filter(g => g.id !== id);
    if (state.active?.groupId === id) delete state.active;
    await this.writeState(state);
    await this.deps.secrets.delete(SECRET_PREFIX + id);
  }

  async getApiKey(groupId: string): Promise<string | undefined> {
    const value = await this.deps.secrets.get(SECRET_PREFIX + groupId);
    return typeof value === 'string' && value.trim() ? value : undefined;
  }

  async setApiKey(groupId: string, apiKey: string): Promise<void> {
    if (apiKey.trim()) await this.deps.secrets.store(SECRET_PREFIX + groupId, apiKey);
    else await this.deps.secrets.delete(SECRET_PREFIX + groupId);
  }

  async getActive(): Promise<ActiveSelection | undefined> {
    return this.readState().active;
  }

  async setActive(active: ActiveSelection): Promise<void> {
    const state = this.readState();
    state.active = active;
    await this.writeState(state);
  }

  async clearActive(): Promise<void> {
    const state = this.readState();
    delete state.active;
    await this.writeState(state);
  }

  async getGroupViews(): Promise<GroupView[]> {
    const groups = await this.listGroups();
    const views: GroupView[] = [];
    for (const group of groups) {
      const key = await this.getApiKey(group.id);
      const view: GroupView = {
        id: group.id,
        name: group.name,
        apiType: group.apiType,
        hasApiKey: !!key,
        models: group.models,
      };
      if (group.baseUrl) view.baseUrl = group.baseUrl;
      views.push(view);
    }
    return views;
  }
}
