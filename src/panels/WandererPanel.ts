import * as vscode from 'vscode';
import { HostToWebviewMessage, WebviewToHostMessage, CHARACTER_SIZES, CharacterSize } from '../messages';

export class WandererPanel {
  public static currentPanel: WandererPanel | undefined;
  private static readonly viewType = 'bitwanderer.wandererPanel';

  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];
  private _webviewReady = false;
  private _messageQueue: HostToWebviewMessage[] = [];

  /**
   * Creates or reveals the WandererPanel editor tab.
   */
  public static createOrShow(extensionUri: vscode.Uri): WandererPanel {
    if (WandererPanel.currentPanel) {
      WandererPanel.currentPanel._panel.reveal(vscode.ViewColumn.Two);
      return WandererPanel.currentPanel;
    }

    const panel = vscode.window.createWebviewPanel(
      WandererPanel.viewType,
      'BitWanderer',
      vscode.ViewColumn.Two,
      {
        enableScripts: true,
        retainContextWhenHidden: false,
        localResourceRoots: [
          vscode.Uri.joinPath(extensionUri, 'dist'),
          vscode.Uri.joinPath(extensionUri, 'media'),
        ],
      }
    );

    WandererPanel.currentPanel = new WandererPanel(panel, extensionUri);
    return WandererPanel.currentPanel;
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._panel.webview.html = this._getHtmlForWebview(this._panel.webview);

    // Listen for dispose
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    // Listen for messages from webview
    this._panel.webview.onDidReceiveMessage(
      (msg: WebviewToHostMessage) => {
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
      },
      null,
      this._disposables
    );
  }

  /**
   * Post a message to the webview. Queues if webview not yet ready.
   */
  public postMessage(msg: HostToWebviewMessage): void {
    if (this._webviewReady) {
      this._panel.webview.postMessage(msg);
    } else {
      this._messageQueue.push(msg);
    }
  }

  /**
   * Pre-seed 2 demo characters at random positions.
   */
  private _seedCharacters(): void {
    this.postMessage({ type: 'addCharacter', id: 'demo-1', x: 100, y: 100 });
    this.postMessage({ type: 'addCharacter', id: 'demo-2', x: 250, y: 150 });
    // Also send current size setting
    const config = vscode.workspace.getConfiguration('bitwanderer');
    const size = config.get<CharacterSize>('characterSize', 'medium');
    this.postMessage({ type: 'updateSettings', characterSize: size });
  }

  private _flushQueue(): void {
    for (const msg of this._messageQueue) {
      this._panel.webview.postMessage(msg);
    }
    this._messageQueue = [];
  }

  public dispose(): void {
    WandererPanel.currentPanel = undefined;
    this._panel.dispose();
    while (this._disposables.length) {
      const d = this._disposables.pop();
      if (d) {
        d.dispose();
      }
    }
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

    // Generate a nonce for CSP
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
