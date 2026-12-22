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
const DIALOG_VIEW_TYPE = 'customEndpoints.dialog';

interface WebviewDialogLike {
  readonly webview: vscode.Webview;
  readonly onDidDispose: vscode.Event<void>;
  dispose(): void;
}

interface OpenWebviewDialogOptions {
  readonly viewType: string;
  readonly title: string;
  readonly size?: { readonly width: number; readonly height: number };
  readonly closeOnClickOutside?: boolean;
  readonly allowMoveToMainWindow?: false;
  readonly webviewOptions?: vscode.WebviewOptions;
}

type OpenWebviewDialog = (options: OpenWebviewDialogOptions) => Thenable<WebviewDialogLike>;

function getOpenWebviewDialog(): OpenWebviewDialog | undefined {
  const fn = (vscode.window as unknown as { openWebviewDialog?: OpenWebviewDialog }).openWebviewDialog;
  return typeof fn === 'function' ? fn.bind(vscode.window) : undefined;
}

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

class CustomEndpointDialog {
  static current: CustomEndpointDialog | undefined;

  private disposed = false;
  private readonly disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly controller: PanelController,
    private readonly webview: vscode.Webview,
    private readonly closeSurface: () => void,
  ) {
    this.disposables.push(
      webview.onDidReceiveMessage((message: unknown) => {
        void this.controller.handleMessage(message);
      }),
    );
  }

  static async open(context: vscode.ExtensionContext, controller: PanelController): Promise<void> {
    const existing = CustomEndpointDialog.current;
    if (existing && !existing.disposed) {
      void controller.sendState();
      return;
    }

    const mediaRoot = vscode.Uri.joinPath(context.extensionUri, 'media');
    const openDialog = getOpenWebviewDialog();
    let webview: vscode.Webview;
    let closeSurface: () => void;
    let subscribeDispose: (listener: () => void) => void;

    if (openDialog) {
      const dialog = await openDialog({
        viewType: DIALOG_VIEW_TYPE,
        title: '自定义模型',
        size: { width: 1040, height: 760 },
        closeOnClickOutside: true,
        allowMoveToMainWindow: false,
        webviewOptions: {
          enableScripts: true,
          localResourceRoots: [mediaRoot],
        },
      });
      webview = dialog.webview;
      closeSurface = () => dialog.dispose();
      subscribeDispose = (listener) => dialog.onDidDispose(listener);
    } else {
      const panel = vscode.window.createWebviewPanel(
        PANEL_VIEW_TYPE,
        '自定义模型',
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true },
      );
      webview = panel.webview;
      closeSurface = () => panel.dispose();
      subscribeDispose = (listener) => panel.onDidDispose(listener);
    }

    webview.options = {
      enableScripts: true,
      localResourceRoots: [mediaRoot],
    };

    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'main.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'style.css'));
    webview.html = renderHtml(
      createNonce(),
      webview.cspSource,
      scriptUri.toString(),
      styleUri.toString(),
    );

    const instance = new CustomEndpointDialog(controller, webview, closeSurface);
    CustomEndpointDialog.current = instance;
    subscribeDispose(() => instance.cleanup());
    void controller.sendState();
  }

  postMessage(message: unknown): void {
    if (this.disposed) return;
    void this.webview.postMessage(message);
  }

  private cleanup(): void {
    if (this.disposed) return;
    this.disposed = true;
    while (this.disposables.length) this.disposables.pop()?.dispose();
    if (CustomEndpointDialog.current === this) CustomEndpointDialog.current = undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.cleanup();
    try {
      this.closeSurface();
    } catch {
      // host may already have disposed the surface
    }
  }
}

class CustomEndpointLauncherProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private opening = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly openDialog: () => Promise<void>) {}

  dispose(): void {
    while (this.disposables.length) this.disposables.pop()?.dispose();
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    webviewView.webview.options = { enableScripts: false };
    webviewView.webview.html = '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body></body></html>';

    // 点击活动栏图标时视图变为可见；立即打开模态弹框并收起侧栏，避免闪屏。
    const trigger = () => {
      if (!webviewView.visible) return;
      void this.trigger();
    };
    this.disposables.push(webviewView.onDidChangeVisibility(trigger));
    trigger();
  }

  private async trigger(): Promise<void> {
    if (this.opening) return;
    this.opening = true;
    try {
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      await this.openDialog();
    } finally {
      this.opening = false;
    }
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
    refreshUniAgent: async () => {
      await context.globalState.update('customEndpoints.reopenAfterRefresh', true);
      await vscode.commands.executeCommand('workbench.action.restartExtensionHost');
      // 走到这里说明扩展宿主没有真正重启（如被 onWillStop 拦截），撤销标记并提示手动重载
      await context.globalState.update('customEndpoints.reopenAfterRefresh', false);
      throw new Error('自动刷新被拦截，请手动重载 HBuilderV 窗口');
    },
    postMessage: (message) => CustomEndpointDialog.current?.postMessage(message),
  });

  const openDialog = () => CustomEndpointDialog.open(context, controller);
  const launcher = new CustomEndpointLauncherProvider(openDialog);

  const reopenAfterRefresh = context.globalState.get<boolean>('customEndpoints.reopenAfterRefresh');
  if (reopenAfterRefresh) {
    void context.globalState.update('customEndpoints.reopenAfterRefresh', false);
    setTimeout(() => {
      void openDialog();
    }, 900);
  }

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, launcher),
    vscode.commands.registerCommand('customEndpoints.open', () => openDialog()),
    vscode.commands.registerCommand('customEndpoints.refresh', async () => {
      await openDialog();
      await controller.sendState();
    }),
    vscode.commands.registerCommand('customEndpoints.importVSCode', async () => {
      await openDialog();
      await controller.handleMessage({ type: 'importVSCode' });
    }),
    vscode.commands.registerCommand('customEndpoints.addGroup', async () => {
      await openDialog();
      CustomEndpointDialog.current?.postMessage({ type: 'openAddGroup' });
    }),
    { dispose: () => CustomEndpointDialog.current?.dispose() },
  );
}

export function deactivate(): void {}
