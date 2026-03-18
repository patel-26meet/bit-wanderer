import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import { HostToWebviewMessage, CharacterSize } from '../messages';

export class OverlayManager {
  private _child: cp.ChildProcess | undefined;
  private readonly _extensionPath: string;
  private _visible = true;

  constructor(extensionUri: vscode.Uri) {
    this._extensionPath = extensionUri.fsPath;
  }

  public create(): void {
    const overlayScript = path.join(this._extensionPath, 'dist', 'overlayProcess.js');

    // Derive the electron binary path from the npm package's path.txt.
    // We can't use require('electron') directly because inside VSCode (an Electron app)
    // it returns the module object, not the binary path string.
    const electronPkgDir = path.dirname(
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require.resolve('electron/package.json')
    );
    const electronRelPath = fs.readFileSync(path.join(electronPkgDir, 'path.txt'), 'utf8').trim();
    const electronBin = path.join(electronPkgDir, 'dist', electronRelPath);

    // Remove ELECTRON_RUN_AS_NODE so child runs as a real Electron app, not Node.js
    const env = { ...process.env };
    delete env['ELECTRON_RUN_AS_NODE'];

    this._child = cp.spawn(electronBin, [overlayScript, this._extensionPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });

    let stderrBuf = '';
    this._child.stderr?.on('data', (d) => { stderrBuf += d.toString(); });

    this._child.on('error', (err) => {
      vscode.window.showErrorMessage(`BitWanderer spawn error: ${err.message}`);
    });

    this._child.on('exit', (code) => {
      if (code !== 0) {
        vscode.window.showErrorMessage(
          `BitWanderer overlay crashed (code ${code}): ${stderrBuf.slice(0, 300)}`
        );
      }
      this._child = undefined;
    });

    // Give the overlay window a moment to load, then seed characters
    setTimeout(() => this._seedCharacters(), 1500);
  }

  public toggle(): void {
    this._visible = !this._visible;
    this._send({ type: this._visible ? '_show' : '_hide' } as unknown as HostToWebviewMessage);
  }

  public postMessage(msg: HostToWebviewMessage): void {
    this._send(msg);
  }

  private _seedCharacters(): void {
    this.postMessage({ type: 'addCharacter', id: 'demo-1', x: 100, y: 100, label: '1' });
    this.postMessage({ type: 'addCharacter', id: 'demo-2', x: 250, y: 150, label: '2' });
    const config = vscode.workspace.getConfiguration('bitwanderer');
    const size = config.get<CharacterSize>('characterSize', 'medium');
    this.postMessage({ type: 'updateSettings', characterSize: size });
  }

  private _send(msg: HostToWebviewMessage): void {
    if (!this._child?.stdin) {
      return;
    }
    try {
      this._child.stdin.write(JSON.stringify(msg) + '\n');
    } catch {
      // stdin may be closed if child crashed
    }
  }

  public dispose(): void {
    this._child?.kill();
    this._child = undefined;
  }
}
