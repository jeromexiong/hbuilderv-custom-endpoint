export type ApiType = 'chat-completions' | 'messages';

export interface EndpointModel {
  id: string;
  name: string;
  url: string;
  maxInputTokens: number;
  maxOutputTokens: number;
  vision: boolean;
  toolCalling: boolean;
  thinking: boolean;
}

export interface EndpointGroup {
  id: string;
  name: string;
  apiType: ApiType;
  baseUrl?: string;
  models: EndpointModel[];
}

export interface ActiveSelection {
  groupId: string;
  modelId: string;
  fingerprint?: string;
}

export interface GroupView {
  id: string;
  name: string;
  apiType: ApiType;
  baseUrl?: string;
  hasApiKey: boolean;
  models: EndpointModel[];
}

export interface ImportResult {
  groups: EndpointGroup[];
  keys: Record<string, string>;
  active?: ActiveSelection;
  warnings: string[];
  importedCount: number;
}

export interface UniAgentState {
  modelSelection?: string;
  active?: {
    provider: string;
    modelId: string;
    baseUrl?: string;
    contextWindow?: number;
    maxOutput?: number;
    displayName?: string;
  };
  hasApiKeys: boolean;
  fingerprint?: string;
}

export interface ActivationResult {
  dir: string;
  provider: string;
  modelId: string;
  modelKey: string;
  files: string[];
  fingerprint: string;
}
