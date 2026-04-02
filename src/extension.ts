import * as vscode from 'vscode';
import * as fs from 'fs';
import { OverlayManager } from './overlay/OverlayManager';
import { CharacterSize, CharacterState, SurfaceLayout } from './messages';
import { HookServer, HookEvent } from './hooks/HookServer';
import { WindowCoordinator } from './hooks/WindowCoordinator';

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

// Quip pool — 3 escalation tiers: playful (attempt 1), impatient (attempt 2), dramatic (attempt 3)
const QUIPS_PLAYFUL = [
  "psst, they need you!",
  "hey human, got a sec?",
  "incoming question!",
  "your agent has a question",
  "little help here?",
  "knock knock... it's your agent",
  "you've got mail! (sort of)",
  "brain needed over here",
  "quick question for ya",
  "attention required, friend!",
];

const QUIPS_IMPATIENT = [
  "still waiting on you...",
  "hello? anyone there?",
  "the agent's getting restless",
  "don't leave them hanging!",
  "tick tock, human",
  "your input is needed. like, now.",
  "paging the human...",
  "agent says: hurry up please",
  "they asked nicely the first time",
  "this won't answer itself",
];

const QUIPS_DRAMATIC = [
  "HELLO?? EMERGENCY!!",
  "the agent is DYING over here",
  "LAST CALL! FINAL ANSWER!",
  "S.O.S. from your agent!",
  "this is NOT a drill!",
  "DEFCON 1: input required",
  "the agent has given up hope",
  "mayday mayday, human needed",
  "I can't hold them off much longer!",
  "this is my FINAL plea!",
];

function pickQuip(attempt: number): string {
  const pool = attempt <= 1 ? QUIPS_PLAYFUL : attempt === 2 ? QUIPS_IMPATIENT : QUIPS_DRAMATIC;
  return pool[Math.floor(Math.random() * pool.length)];
}

class SessionTracker {
  // Parallel arrays: _ids[i] is the character for the CC tab with last-known label _labels[i]
  private _ids: string[] = [];
  private _labels: string[] = [];
  // Map viewColumn -> charId (best-effort; updated during _sync)
  private _colToId: Map<number, string> = new Map();
  private _counter = 0;
  private _overlay: OverlayManager;
  private _onRemove: ((id: string) => void) | undefined;
  // Display bounds received from Electron screen API — fallback until first IPC message
  private _displayBounds: { width: number; height: number } = { width: 1920, height: 1080 };

  constructor(overlay: OverlayManager, onRemove?: (id: string) => void) {
    this._overlay = overlay;
    this._onRemove = onRemove;
  }

  public setDisplayBounds(width: number, height: number): void {
    this._displayBounds = { width, height };
  }

  public hasCharacter(id: string): boolean {
    return this._ids.includes(id);
  }

  public getFirstCharacterId(): string | undefined {
    return this._ids[0];
  }

  public getActiveCharacterId(): string | undefined {
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.isActive && isClaudeCodeTab(tab)) {
          const col = tab.group.viewColumn;
          if (col !== undefined) { return this._colToId.get(col); }
        }
      }
    }
    return undefined;
  }

  public getCharacterByColumn(col: number): string | undefined {
    return this._colToId.get(col);
  }

  public getColumnByCharacter(id: string): number | undefined {
    for (const [col, cid] of this._colToId) {
      if (cid === id) { return col; }
    }
    return undefined;
  }

  public scanExisting(): void { this._sync(); }

  public handleTabChange(_event: vscode.TabChangeEvent): void { this._sync(); }

  public focusTab(id: string): void {
    // Collect all CC tabs in tab-bar order — this matches the order in _ids.
    const allCCTabs: vscode.Tab[] = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (isClaudeCodeTab(tab)) { allCCTabs.push(tab); }
      }
    }

    const idx = this._ids.indexOf(id);
    const targetTab = idx >= 0 && idx < allCCTabs.length ? allCCTabs[idx] : undefined;

    // Resolve column: prefer live tab lookup, fall back to cached _colToId.
    let col: number | undefined = targetTab?.group.viewColumn;
    if (col === undefined) { col = this.getColumnByCharacter(id); }
    if (col !== undefined) { this._colToId.set(col, id); } // keep cache fresh

    // Index of the target tab within its group (0-based, for openEditorAtIndex).
    const posInGroup = targetTab ? targetTab.group.tabs.indexOf(targetTab) : -1;


    if (col === undefined) {
      this._sync();
      return;
    }

    const groupCmds: Record<number, string> = {
      1: 'workbench.action.focusFirstEditorGroup',
      2: 'workbench.action.focusSecondEditorGroup',
      3: 'workbench.action.focusThirdEditorGroup',
      4: 'workbench.action.focusFourthEditorGroup',
      5: 'workbench.action.focusFifthEditorGroup',
    };
    const focusGroupCmd = groupCmds[col] ?? 'workbench.action.focusFirstEditorGroup';

    vscode.commands.executeCommand(focusGroupCmd).then(() => {
      // After focusing the group, switch to the specific CC tab within it.
      // openEditorAtIndex uses 0-based index matching the tab-bar position.
      if (posInGroup >= 0) {
        return vscode.commands.executeCommand('workbench.action.openEditorAtIndex', posInGroup);
      }
    }).then(undefined, (err: unknown) => {
      void err;
      this._sync();
    });
  }

  private _sync(): void {
    // Collect current CC tabs in tab-bar order
    const currentTabs: vscode.Tab[] = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (isClaudeCodeTab(tab)) { currentTabs.push(tab); }
      }
    }
    const currentLabels = currentTabs.map(t => t.label);
    const target = currentLabels.length;
    const current = this._ids.length;

    if (target === current) {
      // Same count — just refresh labels (conversations may have been renamed)
      this._labels = currentLabels.slice();
      // Refresh colToId mapping
      this._colToId.clear();
      for (let i = 0; i < currentTabs.length; i++) {
        const col = currentTabs[i].group.viewColumn;
        if (col !== undefined && this._ids[i]) {
          this._colToId.set(col, this._ids[i]);
        }
      }
      return;
    }

    const labelMode = vscode.workspace
      .getConfiguration('bitwanderer')
      .get<string>('characterLabel', 'number');

    if (target > current) {
      // If going from zero characters to some, reattach overlay to the display
      // the cursor is currently on — better signal than cursor position at spawn time.
      if (current === 0) {
        this._overlay.reattachToCurrentDisplay();
      }
      // New tabs — spawn one character per extra tab
      for (let i = 0; i < target - current; i++) {
        this._counter++;
        const id = generateId();
        const charLabel = labelMode === 'workspace'
          ? (() => { const n = vscode.workspace.workspaceFolders?.[0]?.name ?? 'ws'; return n.length > 12 ? n.slice(0, 12) + '...' : n; })()
          : String(this._counter);
        const { x, y } = this._randomEdgeSpawn();
        this._ids.push(id);
        this._labels.push(currentLabels[current + i]);
        const col = currentTabs[current + i].group.viewColumn;
        if (col !== undefined) { this._colToId.set(col, id); }
        this._overlay.addSessionCharacter(id, x, y, charLabel);
      }
    } else {
      // Tabs removed — diff old label sequence vs new to find which positions disappeared
      const removedIndices = this._diffRemovedIndices(this._labels, currentLabels);
      // Remove in reverse so splicing doesn't shift remaining indices
      for (const i of removedIndices.slice().reverse()) {
        const id = this._ids.splice(i, 1)[0];
        this._labels.splice(i, 1);
        if (id) {
          // Remove from colToId
          for (const [col, cid] of this._colToId) {
            if (cid === id) { this._colToId.delete(col); break; }
          }
          this._overlay.removeSessionCharacter(id);
          this._onRemove?.(id);
        }
      }
      if (this._ids.length === 0) { this._counter = 0; }
    }
  }

  /**
   * Greedy LCS diff: find indices in oldLabels that are absent from newLabels.
   * Works correctly when labels are unique; falls back to first-match for duplicates.
   */
  private _diffRemovedIndices(oldLabels: string[], newLabels: string[]): number[] {
    const removed: number[] = [];
    let j = 0;
    for (let i = 0; i < oldLabels.length; i++) {
      if (j < newLabels.length && oldLabels[i] === newLabels[j]) {
        j++; // matched — this slot survived
      } else {
        removed.push(i); // this slot was removed
      }
    }
    return removed;
  }

  private _randomEdgeSpawn(): { x: number; y: number } {
    const w = this._displayBounds.width;
    const h = this._displayBounds.height;
    const margin = 24;
    const edge = Math.floor(Math.random() * 4);
    switch (edge) {
      case 0: return { x: -margin, y: Math.random() * (h - 200) };           // left
      case 1: return { x: w + margin, y: Math.random() * (h - 200) };        // right
      case 2: return { x: Math.random() * (w - 300), y: -margin };           // top
      default: return { x: Math.random() * (w - 300), y: h + margin };       // bottom
    }
  }
}

// --- State Controller ---------------------------------------------------------

class StateController {
  private _overlay: OverlayManager;
  private _tracker: SessionTracker | undefined;

  // Map session_id -> character id (resolved on first hook event per session)
  private _sessionToCharId: Map<string, string> = new Map();

  // character id -> debounce timer (thinking -> idle transition)
  private _debounceTimers: Map<string, NodeJS.Timeout> = new Map();

  // character id -> celebration timer (celebrating -> idle)
  private _celebrationTimers: Map<string, NodeJS.Timeout> = new Map();

  // character id -> current state
  private _states: Map<string, CharacterState> = new Map();

  // Characters currently waiting for an AskUserQuestion tool result.
  // Set when AskUserQuestion PreToolUse fires; cleared in _setThinking.
  // Allows the next Stop event to break out of needs-input (normally guarded).
  private _awaitingToolResult: Set<string> = new Set();

  // Re-notification timers (30s cycle)
  private _renotifyTimers: Map<string, NodeJS.Timeout> = new Map();
  // Current attempt count per character (1-3)
  private _attempts: Map<string, number> = new Map();
  // Bubble auto-dismiss timers
  private _bubbleDismissTimers: Map<string, NodeJS.Timeout> = new Map();
  // Generation counter per character — incremented each time a new bubble is shown.
  // Dismiss callbacks capture their generation at creation time and no-op if stale.
  private _bubbleGen: Map<string, number> = new Map();
  // Last transcript path from Stop event per character
  private _lastTranscriptPath: Map<string, string> = new Map();

  private static readonly DEBOUNCE_MS = 7000;    // 7s — thinking stays active 7s after last activity
  private static readonly CELEBRATION_MS = 2500; // 2.5s — celebrate then return to idle
  private static readonly INITIAL_BUBBLE_MS = 20000;   // 20s
  private static readonly RENOTIFY_DELAY_MS = 30000;   // 30s
  private static readonly RENOTIFY_BUBBLE_MS = 5000;   // 5s for re-notification bubbles
  private static readonly MAX_ATTEMPTS = 3;

  constructor(overlay: OverlayManager) {
    this._overlay = overlay;
  }

  public setSessionTracker(tracker: SessionTracker): void {
    this._tracker = tracker;
  }

  public onHookEvent(event: HookEvent): void {
    const charId = this._resolveCharId(event.session_id);
    if (!charId) {
      return;
    }

    switch (event.hook_event_name) {
      case 'UserPromptSubmit':
        this._setThinking(charId);
        break;

      case 'PreToolUse':
        if (event.tool_name === 'AskUserQuestion') {
          const ti = event.tool_input ?? {};
          // questions[] array (Claude Code's AskUserQuestion schema)
          const firstQ = Array.isArray(ti['questions']) && ti['questions'].length > 0
            ? (ti['questions'][0] as Record<string, unknown>)
            : null;
          const question = (
            typeof firstQ?.['question'] === 'string' ? firstQ['question'] :
            typeof ti['question'] === 'string' ? ti['question'] :
            typeof ti['prompt'] === 'string' ? ti['prompt'] :
            'Your agent has a question'
          );
          // Mark that we are waiting for a tool result so the next Stop event
          // can transition out of needs-input (normally guarded).
          this._awaitingToolResult.add(charId);
          this._setNeedsInputWithMessage(charId, question);
        } else {
          // Any other tool use — extend thinking, reset debounce
          this._setThinking(charId);
        }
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
    this._clearBubbleDismiss(charId);
    this._clearRenotify(charId);
    this._attempts.delete(charId);
    this._awaitingToolResult.delete(charId);
    this._overlay.hideThoughtBubble(charId);
    if (this._states.get(charId) !== 'thinking') {
      this._states.set(charId, 'thinking');
      this._overlay.setCharacterState(charId, 'thinking');
    }
  }

  private _startDebounce(charId: string, event: HookEvent): void {
    // If already needs-input AND we are NOT waiting for an AskUserQuestion tool result,
    // a new Stop doesn't restart the debounce — only UserPromptSubmit/PreToolUse does.
    // When _awaitingToolResult is set the user has just answered an AskUserQuestion, so
    // we must transition to thinking instead of staying stuck in needs-input.
    const currentState = this._states.get(charId);
    if (currentState === 'needs-input') {
      if (this._awaitingToolResult.has(charId)) {
        // User answered the AskUserQuestion — Claude is now processing the result.
        // Transition immediately to thinking so the bubble clears.
        this._setThinking(charId);
      }
      return;
    }

    this._clearDebounce(charId);

    // Store transcript_path if Stop event (used for bubble content)
    if (event.hook_event_name === 'Stop' && 'transcript_path' in event) {
      this._lastTranscriptPath.set(charId, event.transcript_path);
    }

    // After DEBOUNCE_MS with no new activity -> transition to needs-input.
    this._debounceTimers.set(charId, setTimeout(() => {
      this._debounceTimers.delete(charId);
      this._setNeedsInput(charId);
    }, StateController.DEBOUNCE_MS));
  }

  private _setCelebrating(charId: string): void {
    this._clearDebounce(charId);
    this._clearCelebration(charId);
    this._clearBubbleDismiss(charId);
    this._clearRenotify(charId);
    this._attempts.delete(charId);
    this._states.set(charId, 'celebrating');
    this._overlay.setCharacterState(charId, 'celebrating');
    // Show a brief celebration bubble for the duration
    const celebQuips = ['nailed it!', 'task complete!', "we did it!", 'mission accomplished!', 'let\'s gooo!'];
    const quip = celebQuips[Math.floor(Math.random() * celebQuips.length)];
    this._overlay.showThoughtBubble(charId, 'Task complete ✓', quip, 0);
    // Auto-return to idle after CELEBRATION_MS
    this._celebrationTimers.set(charId, setTimeout(() => {
      this._celebrationTimers.delete(charId);
      this._overlay.hideThoughtBubble(charId);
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

  private _clearBubbleDismiss(charId: string): void {
    const timer = this._bubbleDismissTimers.get(charId);
    if (timer) { clearTimeout(timer); this._bubbleDismissTimers.delete(charId); }
    // Bump generation so any already-queued callback becomes a no-op
    this._bubbleGen.set(charId, (this._bubbleGen.get(charId) ?? 0) + 1);
  }

  private _clearRenotify(charId: string): void {
    const timer = this._renotifyTimers.get(charId);
    if (timer) { clearTimeout(timer); this._renotifyTimers.delete(charId); }
  }

  private async _setNeedsInput(charId: string): Promise<void> {
    this._states.set(charId, 'needs-input');
    this._overlay.setCharacterState(charId, 'needs-input');

    // Read last assistant message from transcript for bubble content
    let message = 'Your agent needs input';
    const transcriptPath = this._lastTranscriptPath.get(charId);
    if (transcriptPath) {
      try {
        const content = await this._readLastAssistantMessage(transcriptPath);
        if (content) {
          message = content.length > 100 ? content.slice(0, 97) + '...' : content;
        }
      } catch {
        // Use default message if transcript read fails
      }
    }

    // Start bubble notification cycle
    this._attempts.set(charId, 1);
    this._showBubble(charId, message, 1, StateController.INITIAL_BUBBLE_MS);
  }

  private _setNeedsInputWithMessage(charId: string, message: string): void {
    // Already in needs-input and bubble is showing — don't restart cycle
    if (this._states.get(charId) === 'needs-input') { return; }

    this._clearDebounce(charId);
    this._clearCelebration(charId);
    this._clearBubbleDismiss(charId);
    this._clearRenotify(charId);
    this._states.set(charId, 'needs-input');
    this._overlay.setCharacterState(charId, 'needs-input');

    const truncated = message.length > 100 ? message.slice(0, 97) + '...' : message;
    this._attempts.set(charId, 1);
    this._showBubble(charId, truncated, 1, StateController.INITIAL_BUBBLE_MS);
  }

  private _showBubble(charId: string, message: string, attempt: number, duration: number): void {
    const quip = pickQuip(attempt);
    // Bump generation so any already-queued stale dismiss callbacks become no-ops.
    // Do NOT call _clearBubbleDismiss here — that would bump gen again and invalidate
    // the timer we're about to create. Clear the old timer directly instead.
    const gen = (this._bubbleGen.get(charId) ?? 0) + 1;
    this._bubbleGen.set(charId, gen);
    const oldTimer = this._bubbleDismissTimers.get(charId);
    if (oldTimer) { clearTimeout(oldTimer); this._bubbleDismissTimers.delete(charId); }

    this._overlay.showThoughtBubble(charId, message, quip, attempt);

    // Auto-dismiss after duration
    this._bubbleDismissTimers.set(charId, setTimeout(() => {
      this._bubbleDismissTimers.delete(charId);
      // Guard: if a newer bubble was shown since this timer was set, skip
      if ((this._bubbleGen.get(charId) ?? 0) !== gen) { return; }
      this._overlay.hideThoughtBubble(charId);

      // Schedule re-notification if under max attempts and still in needs-input
      if (attempt < StateController.MAX_ATTEMPTS && this._states.get(charId) === 'needs-input') {
        this._clearRenotify(charId);
        this._renotifyTimers.set(charId, setTimeout(() => {
          this._renotifyTimers.delete(charId);
          if (this._states.get(charId) === 'needs-input') {
            const nextAttempt = attempt + 1;
            this._attempts.set(charId, nextAttempt);
            this._showBubble(charId, message, nextAttempt, StateController.RENOTIFY_BUBBLE_MS);
          }
        }, StateController.RENOTIFY_DELAY_MS));
      }
    }, duration));
  }

  private async _readLastAssistantMessage(transcriptPath: string): Promise<string | null> {
    try {
      const content = fs.readFileSync(transcriptPath, 'utf8');
      const lines = content.trim().split('\n');
      // Read from the end to find the last assistant message
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const record = JSON.parse(lines[i]);
          if (record.type === 'assistant' && record.message?.content) {
            // Extract text from content (may be array of blocks or string)
            const contentBlocks = Array.isArray(record.message.content) ? record.message.content : [record.message.content];
            for (const block of contentBlocks) {
              if (typeof block === 'string') { return block; }
              if (block.type === 'text' && typeof block.text === 'string') { return block.text; }
            }
          }
        } catch { /* skip malformed line */ }
      }
    } catch { /* file read failed */ }
    return null;
  }

  public onChatTabFocused(charId: string): void {
    // Stop re-notification cycle — user is looking at the CC window.
    // Do NOT hide the bubble here: the dialog/question is still showing and the user
    // hasn't responded yet. The bubble helps them know what to answer.
    // UserPromptSubmit will fire when they actually respond → _setThinking clears everything.
    if (this._states.get(charId) === 'needs-input') {
      this._clearRenotify(charId);
      this._attempts.delete(charId);
    }
  }

  /** Called when the user clicks the character sprite or its thought bubble. */
  public onCharacterClicked(charId: string): void {
    // If a thought bubble is showing (needs-input), dismiss it and return to thinking.
    // This lets the user acknowledge the notification without having to open the CC tab.
    if (this._states.get(charId) === 'needs-input') {
      this._setThinking(charId);
    }
  }

  /**
   * Resolve session_id from hook event to a character ID.
   * On first event for a session, maps to the currently active CC tab's character
   * so that multiple sessions in the same workspace get distinct characters.
   */
  private _resolveCharId(sessionId: string): string | undefined {
    if (!this._tracker) { return undefined; }

    // Check cache first
    const cached = this._sessionToCharId.get(sessionId);
    if (cached && this._tracker.hasCharacter(cached)) {
      return cached;
    }

    // New session: prefer the active CC tab, fall back to first character
    const charId = this._tracker.getActiveCharacterId() ?? this._tracker.getFirstCharacterId();
    if (charId) {
      this._sessionToCharId.set(sessionId, charId);
      return charId;
    }
    return undefined;
  }

  /** Clean up all timers for a removed character. */
  public onCharacterRemoved(charId: string): void {
    this._clearDebounce(charId);
    this._clearCelebration(charId);
    this._clearBubbleDismiss(charId);
    this._clearRenotify(charId);
    this._attempts.delete(charId);
    this._awaitingToolResult.delete(charId);
    this._bubbleGen.delete(charId);
    this._lastTranscriptPath.delete(charId);
    this._states.delete(charId);
    // Clean session cache entries pointing to this character
    for (const [sessionId, id] of this._sessionToCharId) {
      if (id === charId) { this._sessionToCharId.delete(sessionId); }
    }
  }

  public dispose(): void {
    for (const timer of this._debounceTimers.values()) { clearTimeout(timer); }
    for (const timer of this._celebrationTimers.values()) { clearTimeout(timer); }
    for (const timer of this._renotifyTimers.values()) { clearTimeout(timer); }
    for (const timer of this._bubbleDismissTimers.values()) { clearTimeout(timer); }
    this._debounceTimers.clear();
    this._celebrationTimers.clear();
    this._renotifyTimers.clear();
    this._bubbleDismissTimers.clear();
  }
}

// --- Surface Layout -----------------------------------------------------------

function computeSurfaceLayout(displayBounds: { width: number; height: number }): SurfaceLayout {
  const canvasWidth = displayBounds.width;
  const canvasHeight = displayBounds.height;

  const TAB_BAR_HEIGHT = 35; // VSCode default --tab-height CSS variable

  // Detect compact density mode
  const density = vscode.workspace.getConfiguration('window').get<string>('density.editorTabHeight');
  const tabBarHeight = density === 'compact' ? 22 : TAB_BAR_HEIGHT;

  // Terminal detection: use activeTerminal as proxy for panel visibility
  const terminalOpen = vscode.window.activeTerminal != null;

  return {
    canvasWidth,
    canvasHeight,
    tabBarY: tabBarHeight,
    tabBarHeight,
    terminalTopY: canvasHeight - 200, // default terminal height estimate
    terminalOpen,
  };
}

// --- Activation ---------------------------------------------------------------

export function activate(context: vscode.ExtensionContext) {
  let tracker: SessionTracker | undefined;

  const overlay = new OverlayManager(
    context.extensionUri,
    (id: string) => {
      stateController?.onCharacterClicked(id);
      tracker?.focusTab(id);
    },
    (width: number, height: number) => {
      tracker?.setDisplayBounds(width, height);
    }
  );

  overlay.create();

  // Send initial surface layout after a short delay (overlay needs to init first)
  setTimeout(() => {
    if (tracker) {
      overlay.sendSurfaceLayout(computeSurfaceLayout(tracker['_displayBounds']));
    }
  }, 500);

  const stateController = new StateController(overlay);
  tracker = new SessionTracker(overlay, (id) => stateController.onCharacterRemoved(id));
  stateController.setSessionTracker(tracker);

  // Spawn characters for any CC tabs already open when the extension activates
  tracker.scanExisting();

  // --- Hook Server + Window Coordinator ---
  const hookPort = vscode.workspace.getConfiguration('bitwanderer').get<number>('hookPort', 58732);

  const hookServer = new HookServer((event) => {
    coordinator.routeHookEvent(event);
  });

  const coordinator = new WindowCoordinator(
    hookServer,
    (event) => stateController.onHookEvent(event),   // onLocalHookEvent
    () => overlay.reattachToCurrentDisplay(),          // onReattach
    () => (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath)  // getWorkspacePaths
  );

  coordinator.start(hookPort).catch((err: Error) => {
    vscode.window.showErrorMessage(`BitWanderer: Failed to start coordinator on port ${hookPort}: ${err.message}`);
  });

  context.subscriptions.push({ dispose: () => coordinator.dispose() });
  context.subscriptions.push({ dispose: () => hookServer.dispose() });
  context.subscriptions.push({ dispose: () => stateController.dispose() });

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      coordinator.updateWorkspacePaths();
    })
  );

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
    vscode.commands.registerCommand('bitwanderer.reattachOverlay', () => {
      coordinator.broadcastReattach();
      vscode.window.showInformationMessage('BitWanderer: overlay reattached on all windows.');
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('bitwanderer.characterSize')) {
        const config = vscode.workspace.getConfiguration('bitwanderer');
        const size = config.get<CharacterSize>('characterSize', 'medium');
        overlay.postMessage({ type: 'updateSettings', characterSize: size });
      }
      if (e.affectsConfiguration('window.density.editorTabHeight') && tracker) {
        overlay.sendSurfaceLayout(computeSurfaceLayout(tracker['_displayBounds']));
      }
    })
  );

  // Terminal open/close changes the set of active surfaces — resend layout
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTerminal(() => {
      if (tracker) {
        overlay.sendSurfaceLayout(computeSurfaceLayout(tracker['_displayBounds']));
      }
    })
  );

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs((event) => {
      tracker?.handleTabChange(event);
    })
  );

  // Tab focus detection: when a CC chat tab becomes active, stop re-notification cycle
  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs((event) => {
      for (const tab of event.changed) {
        if (tab.isActive && isClaudeCodeTab(tab)) {
          // This CC tab just became active — find its character
          const col = tab.group.viewColumn;
          const charId = tracker?.getCharacterByColumn(col);
          if (charId) {
            stateController.onChatTabFocused(charId);
          }
        }
      }
    })
  );

  context.subscriptions.push({ dispose: () => overlay.dispose() });
}

export function deactivate() {}
