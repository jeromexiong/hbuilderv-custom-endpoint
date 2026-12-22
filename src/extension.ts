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

class CustomEndpointPanelProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly controller: PanelController,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const scriptUri = webviewView.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'main.js'));
    const styleUri = webviewView.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'style.css'));
    const nonce = crypto.randomBytes(16).toString('base64');

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [mediaRoot],
    };

    webviewView.webview.html = renderHtml(
      nonce,
      webviewView.webview.cspSource,
      scriptUri.toString(),
      styleUri.toString(),
    );

    const sub = webviewView.webview.onDidReceiveMessage((message: unknown) => {
      void this.controller.handleMessage(message);
    });
    webviewView.onDidDispose(() => sub.dispose());
  }

  postMessage(message: unknown): void {
    void this.view?.webview.postMessage(message);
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

  let provider: CustomEndpointPanelProvider | undefined;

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
    postMessage: (message) => provider?.postMessage(message),
  });

  const viewProvider = new CustomEndpointPanelProvider(context, controller);
  provider = viewProvider;

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, viewProvider),
    vscode.commands.registerCommand('customEndpoints.refresh', async () => {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      await controller.sendState();
    }),
    vscode.commands.registerCommand('customEndpoints.importVSCode', async () => {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      await controller.handleMessage({ type: 'importVSCode' });
    }),
    vscode.commands.registerCommand('customEndpoints.addGroup', async () => {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      viewProvider.postMessage({ type: 'openAddGroup' });
    }),
  );
}

export function deactivate(): void {}
