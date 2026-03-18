import * as vscode from 'vscode';
import { OverlayManager } from './overlay/OverlayManager';
import { CharacterSize } from './messages';
import { HookServer } from './hooks/HookServer';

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

  constructor(overlay: OverlayManager) {
    this._overlay = overlay;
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
        if (id) { this._overlay.removeSessionCharacter(id); }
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

// --- Activation ---------------------------------------------------------------

export function activate(context: vscode.ExtensionContext) {
  let tracker: SessionTracker | undefined;

  const overlay = new OverlayManager(context.extensionUri, (id: string) => {
    tracker?.focusTab(id);
  });

  overlay.create();

  tracker = new SessionTracker(overlay);

  // Spawn characters for any CC tabs already open when the extension activates
  tracker.scanExisting();

  // --- Hook Server ---
  const hookPort = vscode.workspace.getConfiguration('bitwanderer').get<number>('hookPort', 58732);
  const hookServer = new HookServer((event) => {
    console.log('[BW] hook event:', event.hook_event_name, 'session:', event.session_id);
  });
  hookServer.start(hookPort).then((port) => {
    console.log(`[BW] HookServer ready on port ${port}`);
  }).catch((err: Error) => {
    vscode.window.showErrorMessage(`BitWanderer: Failed to start hook server on port ${hookPort}: ${err.message}`);
  });

  context.subscriptions.push({ dispose: () => hookServer.dispose() });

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
