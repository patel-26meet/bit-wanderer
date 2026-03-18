import * as vscode from 'vscode';
import { OverlayManager } from './overlay/OverlayManager';
import { CharacterSize } from './messages';

// --- Session Tracker -----------------------------------------------------------

function isClaudeCodeTab(tab: vscode.Tab): boolean {
  return (
    tab.input instanceof vscode.TabInputWebview &&
    (tab.input as vscode.TabInputWebview).viewType === 'claudeVSCodePanel'
  );
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Computes the label string for a Claude Code tab based on the
 * bitwanderer.characterLabel setting.
 */
function resolveLabel(
  tab: vscode.Tab,
  sequentialNumber: number,
  labelMode: string
): string {
  switch (labelMode) {
    case 'workspace': {
      const folderName = vscode.workspace.workspaceFolders?.[0]?.name ?? 'ws';
      return folderName.length > 12 ? folderName.slice(0, 12) + '...' : folderName;
    }
    case 'chatTitle': {
      const title = tab.label ?? 'Claude Code';
      return title.length > 16 ? title.slice(0, 16) + '...' : title;
    }
    case 'number':
    default:
      return String(sequentialNumber);
  }
}

class SessionTracker {
  // Maps character id -> { tab, viewColumn } for focus-on-click
  private _sessions: Map<string, { tab: vscode.Tab; viewColumn: number | undefined }> =
    new Map();
  // Maps tab key (label + col) -> character id for deduplication
  private _tabKeys: Map<string, string> = new Map();
  private _counter = 0;
  private _overlay: OverlayManager;

  constructor(overlay: OverlayManager) {
    this._overlay = overlay;
  }

  /** Scan already-open tabs at activation time */
  public scanExisting(): void {
    const labelMode =
      vscode.workspace.getConfiguration('bitwanderer').get<string>('characterLabel', 'number');
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (isClaudeCodeTab(tab)) {
          this._spawnCharacter(tab, labelMode);
        }
      }
    }
  }

  public handleTabChange(event: vscode.TabChangeEvent): void {
    const labelMode =
      vscode.workspace.getConfiguration('bitwanderer').get<string>('characterLabel', 'number');

    for (const tab of event.opened) {
      if (isClaudeCodeTab(tab)) {
        this._spawnCharacter(tab, labelMode);
      }
    }

    for (const tab of event.closed) {
      const key = this._tabKey(tab);
      const id = this._tabKeys.get(key);
      if (id) {
        this._tabKeys.delete(key);
        this._sessions.delete(id);
        this._overlay.removeSessionCharacter(id);
      }
    }
  }

  public focusTab(id: string): void {
    const session = this._sessions.get(id);
    if (!session) return;
    const col = session.viewColumn;
    if (col !== undefined) {
      // focusNthEditorGroup uses 0-based index; viewColumn is 1-based
      vscode.commands.executeCommand('workbench.action.focusNthEditorGroup', col - 1);
    }
  }

  private _spawnCharacter(tab: vscode.Tab, labelMode: string): void {
    const key = this._tabKey(tab);
    // Deduplicate — onDidChangeTabs fires 2-3x per operation
    if (this._tabKeys.has(key)) return;

    this._counter += 1;
    const id = generateId();
    const label = resolveLabel(tab, this._counter, labelMode);

    // Spawn just off-screen at a random edge
    const { x, y } = this._randomEdgeSpawn();

    this._tabKeys.set(key, id);
    this._sessions.set(id, { tab, viewColumn: tab.group.viewColumn });
    this._overlay.addSessionCharacter(id, x, y, label);
  }

  private _tabKey(tab: vscode.Tab): string {
    // Composite key: label + viewColumn — stable enough for deduplication
    return `${tab.label}:${tab.group.viewColumn ?? 0}`;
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
