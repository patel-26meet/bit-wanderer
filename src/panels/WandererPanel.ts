import * as vscode from 'vscode';
import { HostToWebviewMessage, WebviewToHostMessage, CharacterSize } from '../messages';

export class WandererPanel implements vscode.WebviewViewProvider {
  public static readonly viewType = 'bitwanderer.wandererView';
  public static instance: WandererPanel | undefined;

  private _view: vscode.WebviewView | undefined;
  private readonly _extensionUri: vscode.Uri;
  private _webviewReady = false;
  private _messageQueue: HostToWebviewMessage[] = [];
  private _enabled = true;

  constructor(extensionUri: vscode.Uri) {
    this._extensionUri = extensionUri;
    WandererPanel.instance = this;
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;
    this._webviewReady = false;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this._extensionUri, 'dist'),
        vscode.Uri.joinPath(this._extensionUri, 'media'),
      ],
    };

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: WebviewToHostMessage) => {
      switch (msg.type) {
        case 'ready':
          this._webviewReady = true;
          this._flushQueue();
          this._seedCharacters();
          break;
        case 'error':
          console.error('[BitWanderer] Webview error:', msg.message);
          break;
      }
    });

    // Re-seed when view becomes visible again after being hidden
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible && this._webviewReady) {
        this._seedCharacters();
      }
    });
  }

  public postMessage(msg: HostToWebviewMessage): void {
    if (this._view && this._webviewReady) {
      this._view.webview.postMessage(msg);
    } else {
      this._messageQueue.push(msg);
    }
  }

  public toggle(): void {
    if (!this._view) {
      return;
    }
    this._enabled = !this._enabled;
    // Show or hide by focusing/unfocusing the panel
    if (this._enabled) {
      this._view.show(true);
    } else {
      vscode.commands.executeCommand('workbench.action.closePanel');
    }
  }

  private _seedCharacters(): void {
    this.postMessage({ type: 'addCharacter', id: 'demo-1', x: 100, y: 100, label: '1' });
    this.postMessage({ type: 'addCharacter', id: 'demo-2', x: 250, y: 150, label: '2' });
    const config = vscode.workspace.getConfiguration('bitwanderer');
    const size = config.get<CharacterSize>('characterSize', 'medium');
    this.postMessage({ type: 'updateSettings', characterSize: size });
  }

  private _flushQueue(): void {
    for (const msg of this._messageQueue) {
      this._view!.webview.postMessage(msg);
    }
    this._messageQueue = [];
  }

  private _getHtmlForWebview(webview: vscode.Webview): string {
    const webviewJsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'dist', 'webview.js')
    );
    const webviewCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'webview.css')
    );
    const spriteUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, 'media', 'sprite.png')
    );
    const nonce = this._generateNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data: blob:;">
  <link rel="stylesheet" href="${webviewCssUri}">
  <title>BitWanderer</title>
</head>
<body>
  <canvas id="wanderer-canvas" data-sprite-uri="${spriteUri}"></canvas>
  <script nonce="${nonce}" src="${webviewJsUri}"></script>
</body>
</html>`;
  }

  private _generateNonce(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let nonce = '';
    for (let i = 0; i < 32; i++) {
      nonce += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return nonce;
  }
}
