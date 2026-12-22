import * as crypto from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createPanelController, type PanelController } from './panel';
import { decryptMacVSCodeSecret } from './secrets';
import { Store } from './store';
import { activateModel, getUniAgentDir, readUniAgentState } from './uniAgent';
import { renderHtml } from './webviewHtml';
import { importVSCodeGroups, readSelectedModelIds } from './vscodeImport';

const VIEW_ID = 'customEndpoints.view';
const PANEL_VIEW_TYPE = 'customEndpoints.panel';

function getVSCodeUserDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === 'darwin') {
    return path.join(env.HOME || os.homedir(), 'Library', 'Application Support', 'Code', 'User');
  }
  if (platform === 'win32') {
    return path.win32.join(
      env.APPDATA || path.win32.join(env.USERPROFILE || os.homedir(), 'AppData', 'Roaming'),
      'Code',
      'User',
    );
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(env.HOME || os.homedir(), '.config'), 'Code', 'User');
}

function createNonce(): string {
  return crypto.randomBytes(16).toString('base64');
}

class CustomEndpointPanel {
  static current: CustomEndpointPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly context: vscode.ExtensionContext,
    private readonly controller: PanelController,
  ) {
    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
    };
    this.panel.webview.html = this.html();
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((message: unknown) => {
        void this.controller.handleMessage(message);
      }),
      this.panel.onDidDispose(() => this.dispose()),
    );
    void this.controller.sendState();
  }

  static show(context: vscode.ExtensionContext, controller: PanelController): CustomEndpointPanel {
    if (CustomEndpointPanel.current) {
      CustomEndpointPanel.current.panel.reveal();
      void controller.sendState();
      return CustomEndpointPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(
      PANEL_VIEW_TYPE,
      '自定义模型',
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    CustomEndpointPanel.current = new CustomEndpointPanel(panel, context, controller);
    return CustomEndpointPanel.current;
  }

  private html(): string {
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const scriptUri = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'main.js'));
    const styleUri = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'style.css'));
    return renderHtml(
      createNonce(),
      this.panel.webview.cspSource,
      scriptUri.toString(),
      styleUri.toString(),
    );
  }

  postMessage(message: unknown): void {
    void this.panel.webview.postMessage(message);
  }

  private dispose(): void {
    CustomEndpointPanel.current = undefined;
    while (this.disposables.length) this.disposables.pop()?.dispose();
  }
}

class CustomEndpointLauncherProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly openPanel: () => void,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    const nonce = createNonce();
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };
    webviewView.webview.html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  html, body { margin: 0; padding: 0; background: #0a0d11; }
  body { display: none; }
  .boot { display: flex; align-items: center; justify-content: center; height: 120px; color: #586674; font: 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
</style></head>
<body>
  <div class="boot">正在打开自定义模型面板…</div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    vscode.postMessage({ type: 'openFull' });
  </script>
</body></html>`;
    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      if (message && typeof message === 'object' && (message as { type?: string }).type === 'openFull') {
        this.openPanel();
        void vscode.commands.executeCommand('workbench.action.closeSidebar');
      }
    });
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const store = new Store({
    memento: context.globalState,
    secrets: context.secrets,
  });

  const platform = process.platform;
  const vscodeUserDir = getVSCodeUserDir(platform);
  const stateDbPath = path.join(vscodeUserDir, 'globalStorage', 'state.vscdb');
  const uniAgentDir = getUniAgentDir(platform);

  let panel: CustomEndpointPanel | undefined;

  const controller = createPanelController({
    store,
    importFromVSCode: async () => {
      const existingGroups = await store.listGroups();
      const activeModelIds = readSelectedModelIds(stateDbPath);
      return importVSCodeGroups({
        vscodeUserDir,
        existingGroups,
        activeModelIds,
        readSecret: (secretKey) => {
          if (platform !== 'darwin') {
            throw new Error('当前平台暂不支持自动解密 VS Code API Key，请手动填写');
          }
          return decryptMacVSCodeSecret(stateDbPath, secretKey);
        },
      });
    },
    activate: async (group, model, apiKey) => activateModel(uniAgentDir, group, model, apiKey),
    readUniAgentState: async () => readUniAgentState(uniAgentDir),
    postMessage: (message) => panel?.postMessage(message),
  });

  const openPanel = () => {
    panel = CustomEndpointPanel.show(context, controller);
  };

  const launcher = new CustomEndpointLauncherProvider(context, openPanel);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, launcher),
    vscode.commands.registerCommand('customEndpoints.open', () => openPanel()),
    vscode.commands.registerCommand('customEndpoints.refresh', async () => {
      openPanel();
      await controller.sendState();
    }),
    vscode.commands.registerCommand('customEndpoints.importVSCode', async () => {
      openPanel();
      await controller.handleMessage({ type: 'importVSCode' });
    }),
    vscode.commands.registerCommand('customEndpoints.addGroup', async () => {
      openPanel();
      panel?.postMessage({ type: 'openAddGroup' });
    }),
  );
}

export function deactivate(): void {}
