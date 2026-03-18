import * as vscode from 'vscode';
import { OverlayManager } from './overlay/OverlayManager';
import { CharacterSize, CharacterState } from './messages';
import { HookServer, HookEvent } from './hooks/HookServer';

// --- Session Tracker -----------------------------------------------------------

function isClaudeCodeTab(tab: vscode.Tab): boolean {
  return (
    tab.input instanceof vscode.TabInputWebview &&
    (tab.input as vscode.TabInputWebview).viewType === 'mainThreadWebview-claudeVSCodePanel'
  );
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}


class SessionTracker {
  // Ordered list of active character IDs — index 0 = oldest
  private _ids: string[] = [];
  private _counter = 0;
  private _overlay: OverlayManager;
  private _onRemove: ((id: string) => void) | undefined;

  constructor(overlay: OverlayManager, onRemove?: (id: string) => void) {
    this._overlay = overlay;
    this._onRemove = onRemove;
  }

  public hasCharacter(id: string): boolean {
    return this._ids.includes(id);
  }

  public getFirstCharacterId(): string | undefined {
    return this._ids[0];
  }

  public scanExisting(): void { this._sync(); }

  public handleTabChange(event: vscode.TabChangeEvent): void {
    const openedInfo = event.opened.map(t => {
      const vt = t.input instanceof vscode.TabInputWebview ? (t.input as vscode.TabInputWebview).viewType : '?';
      return `"${t.label}"(col=${t.group.viewColumn},vt=${vt})`;
    });
    const closedInfo = event.closed.map(t => {
      const vt = t.input instanceof vscode.TabInputWebview ? (t.input as vscode.TabInputWebview).viewType : '?';
      return `"${t.label}"(col=${t.group.viewColumn},vt=${vt})`;
    });
    console.log(`[BW] onDidChangeTabs opened=[${openedInfo}] closed=[${closedInfo}]`);
    this._sync();
  }

  public focusTab(_id: string): void {
    // All CC tabs share one editor group — focus it
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (isClaudeCodeTab(tab)) {
          vscode.commands.executeCommand(
            'workbench.action.focusNthEditorGroup',
            (group.viewColumn ?? 1) - 1
          );
          return;
        }
      }
    }
  }

  /** Count live CC tabs and grow/shrink character list to match. */
  private _sync(): void {
    let target = 0;
    const tabInfo: string[] = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const isCC = isClaudeCodeTab(tab);
        const vt = tab.input instanceof vscode.TabInputWebview
          ? (tab.input as vscode.TabInputWebview).viewType : '?';
        tabInfo.push(`[col=${group.viewColumn} label="${tab.label}" vt=${vt} isCC=${isCC}]`);
        if (isCC) { target++; }
      }
    }
    console.log(`[BW] sync: target=${target} current=${this._ids.length} tabs=${tabInfo.join(' ')}`);

    const current = this._ids.length;
    if (target === current) { return; }

    const labelMode = vscode.workspace
      .getConfiguration('bitwanderer')
      .get<string>('characterLabel', 'number');

    if (target > current) {
      // Spawn one character per new tab
      for (let i = 0; i < target - current; i++) {
        this._counter++;
        const id = generateId();
        const label = labelMode === 'workspace'
          ? (() => { const n = vscode.workspace.workspaceFolders?.[0]?.name ?? 'ws'; return n.length > 12 ? n.slice(0, 12) + '...' : n; })()
          : String(this._counter);
        const { x, y } = this._randomEdgeSpawn();
        this._ids.push(id);
        this._overlay.addSessionCharacter(id, x, y, label);
      }
    } else {
      // Remove most-recently-spawned characters first (LIFO)
      for (let i = 0; i < current - target; i++) {
        const id = this._ids.pop();
        if (id) {
          this._overlay.removeSessionCharacter(id);
          this._onRemove?.(id);
        }
      }
      // Reset counter when all tabs gone so next session starts from 1
      if (this._ids.length === 0) { this._counter = 0; }
    }
  }

  private _randomEdgeSpawn(): { x: number; y: number } {
    // Pick a random off-screen edge position. These coordinates are reliably
    // outside any typical display; Character entering mode walks inward.
    //   left edge: x = -24, y = random 0..800
    //   right edge: x = 1920+24, y = random 0..800
    //   top edge: x = random 0..1600, y = -24
    //   bottom edge: x = random 0..1600, y = 1080+24
    const edge = Math.floor(Math.random() * 4);
    switch (edge) {
      case 0: return { x: -24, y: Math.random() * 800 };         // left
      case 1: return { x: 1920 + 24, y: Math.random() * 800 };   // right
      case 2: return { x: Math.random() * 1600, y: -24 };        // top
      default: return { x: Math.random() * 1600, y: 1080 + 24 }; // bottom
    }
  }
}

// --- State Controller ---------------------------------------------------------

class StateController {
  private _overlay: OverlayManager;
  private _tracker: SessionTracker;

  // Map cwd -> character id (resolved on first hook event per session)
  private _cwdToCharId: Map<string, string> = new Map();

  // character id -> debounce timer (thinking -> idle transition)
  private _debounceTimers: Map<string, NodeJS.Timeout> = new Map();

  // character id -> celebration timer (celebrating -> idle)
  private _celebrationTimers: Map<string, NodeJS.Timeout> = new Map();

  // character id -> current state
  private _states: Map<string, CharacterState> = new Map();

  private static readonly DEBOUNCE_MS = 7000;    // 7s — thinking stays active 7s after last activity
  private static readonly CELEBRATION_MS = 2500; // 2.5s — celebrate then return to idle

  constructor(overlay: OverlayManager, tracker: SessionTracker) {
    this._overlay = overlay;
    this._tracker = tracker;
  }

  public onHookEvent(event: HookEvent): void {
    const charId = this._resolveCharId(event.cwd);
    if (!charId) {
      console.log('[BW] StateController: no character found for cwd:', event.cwd);
      return;
    }

    switch (event.hook_event_name) {
      case 'UserPromptSubmit':
        this._setThinking(charId);
        break;

      case 'PreToolUse':
        // Extend thinking — reset debounce timer
        this._setThinking(charId);
        break;

      case 'Stop':
        // Stop fires on every response turn (not just completion).
        // Start debounce: if no PreToolUse/UserPromptSubmit follows within DEBOUNCE_MS,
        // transition to idle.
        this._startDebounce(charId, event);
        break;

      case 'TaskCompleted':
        this._setCelebrating(charId);
        break;
    }
  }

  private _setThinking(charId: string): void {
    this._clearDebounce(charId);
    this._clearCelebration(charId);
    if (this._states.get(charId) !== 'thinking') {
      this._states.set(charId, 'thinking');
      this._overlay.setCharacterState(charId, 'thinking');
    }
  }

  private _startDebounce(charId: string, _event: HookEvent): void {
    this._clearDebounce(charId);
    // After DEBOUNCE_MS with no new activity -> transition to idle.
    this._debounceTimers.set(charId, setTimeout(() => {
      this._debounceTimers.delete(charId);
      this._states.set(charId, 'idle');
      this._overlay.setCharacterState(charId, 'idle');
    }, StateController.DEBOUNCE_MS));
  }

  private _setCelebrating(charId: string): void {
    this._clearDebounce(charId);
    this._clearCelebration(charId);
    this._states.set(charId, 'celebrating');
    this._overlay.setCharacterState(charId, 'celebrating');
    // Auto-return to idle after CELEBRATION_MS
    this._celebrationTimers.set(charId, setTimeout(() => {
      this._celebrationTimers.delete(charId);
      this._states.set(charId, 'idle');
      this._overlay.setCharacterState(charId, 'idle');
    }, StateController.CELEBRATION_MS));
  }

  private _clearDebounce(charId: string): void {
    const timer = this._debounceTimers.get(charId);
    if (timer) { clearTimeout(timer); this._debounceTimers.delete(charId); }
  }

  private _clearCelebration(charId: string): void {
    const timer = this._celebrationTimers.get(charId);
    if (timer) { clearTimeout(timer); this._celebrationTimers.delete(charId); }
  }

  /**
   * Resolve cwd from hook event to a character ID.
   * Falls back to the first tracked character (common case: one workspace, one CC session).
   */
  private _resolveCharId(cwd: string): string | undefined {
    // Check cache first
    const cached = this._cwdToCharId.get(cwd);
    if (cached && this._tracker.hasCharacter(cached)) {
      return cached;
    }

    const charId = this._tracker.getFirstCharacterId();
    if (charId) {
      this._cwdToCharId.set(cwd, charId);
      return charId;
    }
    return undefined;
  }

  /** Clean up all timers for a removed character. */
  public onCharacterRemoved(charId: string): void {
    this._clearDebounce(charId);
    this._clearCelebration(charId);
    this._states.delete(charId);
    // Clean cwd cache entries pointing to this character
    for (const [cwd, id] of this._cwdToCharId) {
      if (id === charId) { this._cwdToCharId.delete(cwd); }
    }
  }

  public dispose(): void {
    for (const timer of this._debounceTimers.values()) { clearTimeout(timer); }
    for (const timer of this._celebrationTimers.values()) { clearTimeout(timer); }
    this._debounceTimers.clear();
    this._celebrationTimers.clear();
  }
}

// --- Activation ---------------------------------------------------------------

export function activate(context: vscode.ExtensionContext) {
  let tracker: SessionTracker | undefined;

  const overlay = new OverlayManager(context.extensionUri, (id: string) => {
    tracker?.focusTab(id);
  });

  overlay.create();

  // Use late-binding so tracker's onRemove callback can reference stateController
  // before it is assigned (JavaScript closure captures the variable, not the value).
  let stateController: StateController;
  tracker = new SessionTracker(overlay, (id) => stateController?.onCharacterRemoved(id));
  stateController = new StateController(overlay, tracker);

  // Spawn characters for any CC tabs already open when the extension activates
  tracker.scanExisting();

  // --- Hook Server ---
  const hookPort = vscode.workspace.getConfiguration('bitwanderer').get<number>('hookPort', 58732);
  const hookServer = new HookServer((event) => {
    stateController.onHookEvent(event);
  });
  hookServer.start(hookPort).then((port) => {
    console.log(`[BW] HookServer ready on port ${port}`);
  }).catch((err: Error) => {
    vscode.window.showErrorMessage(`BitWanderer: Failed to start hook server on port ${hookPort}: ${err.message}`);
  });

  context.subscriptions.push({ dispose: () => hookServer.dispose() });
  context.subscriptions.push({ dispose: () => stateController.dispose() });

  context.subscriptions.push(
    vscode.commands.registerCommand('bitwanderer.setupHooks', async () => {
      const port = vscode.workspace.getConfiguration('bitwanderer').get<number>('hookPort', 58732);
      const snippet = JSON.stringify({
        hooks: {
          UserPromptSubmit: [
            { matcher: '', hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook` }] }
          ],
          PreToolUse: [
            { matcher: '', hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook` }] }
          ],
          Stop: [
            { matcher: '', hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook` }] }
          ],
          TaskCompleted: [
            { matcher: '', hooks: [{ type: 'http', url: `http://127.0.0.1:${port}/hook` }] }
          ]
        }
      }, null, 2);
      const doc = await vscode.workspace.openTextDocument({ content: snippet, language: 'json' });
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage(
        'Copy this JSON into ~/.claude/settings.json (merge with existing hooks if any).'
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('bitwanderer.toggle', () => {
      overlay.toggle();
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('bitwanderer.characterSize')) {
        const config = vscode.workspace.getConfiguration('bitwanderer');
        const size = config.get<CharacterSize>('characterSize', 'medium');
        overlay.postMessage({ type: 'updateSettings', characterSize: size });
      }
    })
  );

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs((event) => {
      tracker?.handleTabChange(event);
    })
  );

  context.subscriptions.push({ dispose: () => overlay.dispose() });
}

export function deactivate() {}
