import * as net from 'net';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { HookServer, HookEvent } from './HookServer';
import { WindowIpcMessage } from '../messages';
import {
  WindowRegistryEntry,
  getWindowId,
  getIpcPath,
  getRegistryFilePath,
  writeRegistryEntry,
  removeRegistryEntry,
  readAllRegistryEntries,
  cleanStaleEntries,
  findWindowForCwd,
} from './WindowRegistry';

export class WindowCoordinator {
  private _windowId: string;
  private _ipcPath: string;
  private _role: 'primary' | 'secondary' | 'none';
  private _ipcServer: net.Server | null;
  private _hookServer: HookServer;
  private _hookPort: number;
  private _onLocalHookEvent: (event: HookEvent) => void;
  private _onReattach: () => void;
  private _getWorkspacePaths: () => string[];
  private _registryWatcher: fs.FSWatcher | null;
  private _cachedEntries: WindowRegistryEntry[];
  private _cacheIsDirty: boolean;
  private _disposed: boolean;
  private _knownRegistryIds: Set<string>;
  private _lastRefreshTime: number;

  public get role(): string {
    return this._role;
  }

  public get windowId(): string {
    return this._windowId;
  }

  constructor(
    hookServer: HookServer,
    onLocalHookEvent: (event: HookEvent) => void,
    onReattach: () => void,
    getWorkspacePaths: () => string[],
  ) {
    this._hookServer = hookServer;
    this._onLocalHookEvent = onLocalHookEvent;
    this._onReattach = onReattach;
    this._getWorkspacePaths = getWorkspacePaths;
    this._windowId = getWindowId();
    this._ipcPath = getIpcPath(this._windowId);
    this._role = 'none';
    this._ipcServer = null;
    this._hookPort = 0;
    this._registryWatcher = null;
    this._cachedEntries = [];
    this._cacheIsDirty = false;
    this._disposed = false;
    this._knownRegistryIds = new Set();
    this._lastRefreshTime = 0;
  }

  public async start(port: number): Promise<void> {
    this._hookPort = port;

    // Clean stale registry entries from previous sessions
    cleanStaleEntries();

    // Start per-window IPC socket server before writing registry entry
    this._startIpcServer();

    // Write registry entry (IPC server is listening — safe to register now)
    writeRegistryEntry({
      windowId: this._windowId,
      ipcPath: this._ipcPath,
      workspacePaths: this._getWorkspacePaths(),
      pid: process.pid,
      ts: Date.now(),
    });

    // Attempt primary election: first-to-bind wins
    try {
      await this._hookServer.start(port);
      this._becomePrimary();
    } catch (err: unknown) {
      const nodeErr = err as NodeJS.ErrnoException;
      if (nodeErr.code === 'EADDRINUSE') {
        this._becomeSecondary();
      } else {
        throw err;
      }
    }

    // Start watching registry for changes (routing table refresh + failover)
    this._watchRegistry();
  }

  private _startIpcServer(): void {
    // Clean up stale socket file if it exists
    try {
      fs.unlinkSync(this._ipcPath);
    } catch {
      // file doesn't exist or can't be removed — that's fine
    }

    this._ipcServer = net.createServer((socket) => {
      let buf = '';
      socket.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) {
            continue;
          }
          try {
            const msg = JSON.parse(line) as WindowIpcMessage;
            if (msg.type === 'hookEvent') {
              this._onLocalHookEvent(msg.event);
            } else if (msg.type === 'reattach') {
              this._onReattach();
            } else if (msg.type === 'ping') {
              // no-op: connection health check
            }
          } catch {
            // ignore malformed lines
          }
        }
      });
    });

    this._ipcServer.listen(this._ipcPath, () => {
      console.log('[BW] WindowCoordinator: IPC server listening on', this._ipcPath);
    });
  }

  private _becomePrimary(): void {
    this._role = 'primary';
    console.log('[BW] WindowCoordinator: became PRIMARY on port', this._hookPort);
  }

  private _becomeSecondary(): void {
    this._role = 'secondary';
    console.log('[BW] WindowCoordinator: became SECONDARY (port', this._hookPort, 'in use)');
  }

  /**
   * Route a hook event to the correct window.
   * Called by the HookServer's onEvent callback in extension.ts.
   * Primary windows route to local or remote; secondaries deliver locally.
   */
  public routeHookEvent(event: HookEvent): void {
    if (this._role !== 'primary') {
      // Secondary — just deliver locally
      this._onLocalHookEvent(event);
      return;
    }

    // Refresh cached entries if the routing table is dirty
    if (this._cacheIsDirty) {
      this._cachedEntries = readAllRegistryEntries();
      this._knownRegistryIds = new Set(this._cachedEntries.map((e) => e.windowId));
      this._cacheIsDirty = false;
    }

    const target = findWindowForCwd(event.cwd, this._cachedEntries);

    if (target === null || target.windowId === this._windowId) {
      // No match or this window is the target — deliver locally
      this._onLocalHookEvent(event);
    } else {
      // Deliver to remote window via IPC
      this._sendToWindow(target.ipcPath, { type: 'hookEvent', event });
    }
  }

  /**
   * Broadcast a reattach message to all other windows.
   * Also calls the local onReattach callback.
   */
  public broadcastReattach(): void {
    // Use cached entries (or refresh if dirty)
    if (this._cacheIsDirty) {
      this._cachedEntries = readAllRegistryEntries();
      this._knownRegistryIds = new Set(this._cachedEntries.map((e) => e.windowId));
      this._cacheIsDirty = false;
    }

    for (const entry of this._cachedEntries) {
      if (entry.windowId !== this._windowId) {
        this._sendToWindow(entry.ipcPath, { type: 'reattach' });
      }
    }

    // Also handle locally
    this._onReattach();
  }

  private _sendToWindow(ipcPath: string, msg: WindowIpcMessage): void {
    const socket = net.connect(ipcPath);
    socket.once('connect', () => {
      socket.write(JSON.stringify(msg) + '\n');
      socket.end();
    });
    socket.on('error', (err: Error) => {
      console.log('[BW] WindowCoordinator: IPC send failed to ' + ipcPath + ': ' + err.message);
    });
  }

  private _watchRegistry(): void {
    const tmpdir = os.tmpdir();
    const DEBOUNCE_MS = 500;

    try {
      this._registryWatcher = fs.watch(tmpdir, (_event, filename) => {
        if (!filename || !filename.startsWith('bw-reg-') || !filename.endsWith('.json')) {
          return;
        }

        const now = Date.now();
        if (now - this._lastRefreshTime < DEBOUNCE_MS) {
          return;
        }
        this._lastRefreshTime = now;

        // Always mark routing table as dirty for all roles
        this._cacheIsDirty = true;

        // Failover trigger: secondary only
        if (this._role === 'secondary') {
          const filePath = path.join(tmpdir, filename);
          if (!fs.existsSync(filePath)) {
            // File was deleted — extract windowId from filename
            const deletedWindowId = filename.replace('bw-reg-', '').replace('.json', '');

            // Only trigger if we knew about this window (real window, not stale parse)
            if (this._knownRegistryIds.has(deletedWindowId)) {
              console.log(
                '[BW] WindowCoordinator: registry entry removed for',
                deletedWindowId,
                '— attempting failover',
              );
              this.attemptFailover().catch((err: Error) => {
                console.log('[BW] WindowCoordinator: failover error:', err.message);
              });
            }
          }
        }

        // Refresh cache and update known IDs
        this._cachedEntries = readAllRegistryEntries();
        this._knownRegistryIds = new Set(this._cachedEntries.map((e) => e.windowId));
        this._cacheIsDirty = false;
      });
    } catch (err: unknown) {
      const nodeErr = err as Error;
      console.log('[BW] WindowCoordinator: fs.watch failed:', nodeErr.message);
    }
  }

  /**
   * Attempt to claim the hook port and become primary.
   * Called automatically from _watchRegistry when a registry entry disappears.
   * Returns true if this window won the election, false otherwise.
   */
  public async attemptFailover(): Promise<boolean> {
    if (this._role !== 'secondary') {
      return false;
    }
    if (this._disposed) {
      return false;
    }

    // Random jitter to reduce simultaneous-bind races
    await new Promise<void>((r) => setTimeout(r, Math.random() * 200));

    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (this._disposed) {
        return false;
      }
      try {
        await this._hookServer.start(this._hookPort);
        this._becomePrimary();
        return true;
      } catch (err: unknown) {
        const nodeErr = err as NodeJS.ErrnoException;
        if (nodeErr.code !== 'EADDRINUSE') {
          throw err;
        }
        // Another window won this round
        if (attempt < maxAttempts - 1) {
          await new Promise<void>((r) => setTimeout(r, 50 * (attempt + 1)));
        }
      }
    }

    return false;
  }

  /**
   * Update the registry entry with current workspace paths.
   * Call this when vscode.workspace.onDidChangeWorkspaceFolders fires.
   */
  public updateWorkspacePaths(): void {
    writeRegistryEntry({
      windowId: this._windowId,
      ipcPath: this._ipcPath,
      workspacePaths: this._getWorkspacePaths(),
      pid: process.pid,
      ts: Date.now(),
    });
  }

  public dispose(): void {
    this._disposed = true;
    this._ipcServer?.close();
    try {
      fs.unlinkSync(this._ipcPath);
    } catch {
      // already gone
    }
    removeRegistryEntry(this._windowId);
    this._registryWatcher?.close();
    console.log('[BW] WindowCoordinator: disposed');
  }
}
