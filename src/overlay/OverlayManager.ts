import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import { HostToWebviewMessage, CharacterState, OverlayToHostMessage, SurfaceLayout } from '../messages';

export class OverlayManager {
  private _child: cp.ChildProcess | undefined;
  private readonly _extensionPath: string;
  private _visible = true;
  private _onClickCharacter: ((id: string) => void) | undefined;
  private _onDisplayBounds: ((width: number, height: number) => void) | undefined;

  constructor(
    extensionUri: vscode.Uri,
    onClickCharacter?: (id: string) => void,
    onDisplayBounds?: (width: number, height: number) => void
  ) {
    this._extensionPath = extensionUri.fsPath;
    this._onClickCharacter = onClickCharacter;
    this._onDisplayBounds = onDisplayBounds;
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

    // Pass cursor position at spawn time so the overlay lands on the correct display.
    // The extension host fires this earlier than app.whenReady() in the child, making
    // it a better signal for which VSCode window the user is interacting with.
    let cursorArg = '';
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { screen } = require('electron') as { screen: { getCursorScreenPoint(): { x: number; y: number } } };
      const pt = screen.getCursorScreenPoint();
      cursorArg = `${pt.x},${pt.y}`;
    } catch {
      // Not available in some environments — overlay will fall back to its own detection
    }

    this._child = cp.spawn(electronBin, [overlayScript, this._extensionPath, cursorArg], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });

    let stderrBuf = '';
    this._child.stderr?.on('data', (d) => {
      stderrBuf += (d as Buffer).toString();
    });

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

    // Listen for JSON-line messages from the overlay process stdout
    // (e.g. characterClicked events forwarded from the renderer via ipcMain)
    let stdoutBuf = '';
    this._child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as OverlayToHostMessage;
          if (msg.type === 'characterClicked') {
            this._onClickCharacter?.(msg.id);
          } else if (msg.type === 'displayBounds') {
            this._onDisplayBounds?.(msg.width, msg.height);
          }
        } catch { /* ignore malformed */ }
      }
    });
  }

  public toggle(): void {
    this._visible = !this._visible;
    this._send({ type: this._visible ? '_show' : '_hide' } as unknown as HostToWebviewMessage);
  }

  /** Move the overlay window to the display the cursor is currently on. */
  public reattachToCurrentDisplay(): void {
    this._send({ type: '_reattach' } as unknown as HostToWebviewMessage);
  }

  public postMessage(msg: HostToWebviewMessage): void {
    this._send(msg);
  }

  public addSessionCharacter(id: string, x: number, y: number, label: string): void {
    this._send({ type: 'addCharacter', id, x, y, label });
  }

  public removeSessionCharacter(id: string): void {
    this._send({ type: 'removeCharacter', id });
  }

  public setCharacterState(id: string, state: CharacterState): void {
    this._send({ type: 'setCharacterState', id, state });
  }

  public showThoughtBubble(id: string, message: string, quip: string, attempt: number): void {
    this._send({ type: 'showThoughtBubble', id, message, quip, attempt });
  }

  public hideThoughtBubble(id: string): void {
    this._send({ type: 'hideThoughtBubble', id });
  }

  public sendSurfaceLayout(layout: SurfaceLayout): void {
    this._send({ type: 'setSurfaces', layout });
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
