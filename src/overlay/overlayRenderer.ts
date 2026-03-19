import { Animator } from '../webview/Animator';
import { HostToWebviewMessage } from '../messages';

// Electron provides require() in renderer processes with nodeIntegration: true
declare const require: (module: string) => {
  ipcRenderer: {
    on(channel: string, listener: (event: unknown, data: unknown) => void): void;
    send(channel: string, ...args: unknown[]): void;
  };
};

const { ipcRenderer } = require('electron');

const canvas = document.getElementById('wanderer-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
let animator: Animator | null = null;

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  animator?.onResize();
}

window.addEventListener('resize', resizeCanvas);

// Receive sprite path from extension host, then start animation
ipcRenderer.on('bw-init', (_event, spritePath: unknown) => {
  console.log('[BW/renderer] bw-init received, starting animator');
  animator = new Animator(canvas, ctx, spritePath as string);
  resizeCanvas();
  animator.start();
});

// Receive character commands from extension host
ipcRenderer.on('bw-msg', (_event, data: unknown) => {
  const msg = data as HostToWebviewMessage;
  console.log(`[BW/renderer] bw-msg: ${msg.type} animator=${!!animator}`);
  if (!animator) {
    return;
  }
  switch (msg.type) {
    case 'addCharacter':
      animator.addCharacter(msg.id, msg.x, msg.y, msg.label);
      break;
    case 'removeCharacter':
      animator.removeCharacter(msg.id);
      break;
    case 'updateSettings':
      animator.setCharacterSize(msg.characterSize);
      break;
    case 'setEnabled':
      animator.setEnabled(msg.enabled);
      break;
    case 'setCharacterState':
      console.log(`[BW/renderer] setCharacterState ${msg.id} → ${(msg as { state: string }).state}`);
      animator.setCharacterState(msg.id, msg.state);
      break;
    case 'showThoughtBubble':
      console.log(`[BW/renderer] showThoughtBubble ${msg.id}`);
      animator.showThoughtBubble(msg.id, msg.message, msg.quip, msg.attempt);
      break;
    case 'hideThoughtBubble':
      console.log(`[BW/renderer] hideThoughtBubble ${msg.id}`);
      animator.hideThoughtBubble(msg.id);
      break;
    default: {
      const _exhaustive: never = msg;
      void _exhaustive;
    }
  }
});

// Guard flag: set to true for CLICK_SUPPRESS_MS after a character click is sent.
// While true, mousemove will NOT re-enable mouse capture even if the cursor is still
// over the sprite. This prevents the rapid mousemove → set-ignore-mouse-events(false)
// cycle that re-enables focusable=true before the extension host's focusTab() resolves,
// which was causing: (a) multiple character-clicked events per physical click, and
// (b) the overlay window stealing focus back immediately after executeCommand fires.
const CLICK_SUPPRESS_MS = 500;
let _clickPending = false;
let _clickPendingTimer: ReturnType<typeof setTimeout> | null = null;

function _startClickSuppress(): void {
  _clickPending = true;
  if (_clickPendingTimer !== null) { clearTimeout(_clickPendingTimer); }
  _clickPendingTimer = setTimeout(() => {
    _clickPendingTimer = null;
    _clickPending = false;
  }, CLICK_SUPPRESS_MS);
}

// Mousemove hit-test: toggle click-through based on whether cursor is over a character sprite
// or thought bubble. When over either: disable click-through so click events are captured.
// When not over either: enable click-through with forwarding so mousemove continues to arrive.
// While _clickPending is true, stay in capture mode IF cursor is still over a hit area — this
// keeps the overlay opaque so the pending mouseup cannot fall through to VSCode and re-activate
// the wrong tab before focusTab() completes. If the cursor leaves the hit area during suppress,
// restore transparency so the user can interact with VSCode normally.
canvas.addEventListener('mousemove', (e: MouseEvent) => {
  const bubbleHitId = animator?.hitTestBubble(e.clientX, e.clientY) ?? null;
  const hitId = animator?.hitTest(e.clientX, e.clientY) ?? null;
  if (bubbleHitId || hitId) {
    if (!_clickPending) {
      ipcRenderer.send('set-ignore-mouse-events', false);
    }
    // else: _clickPending=true + still over hit — keep current capture mode, do not send
  } else {
    ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
  }
});

// Mousedown handler: focus the CC tab when clicking a character sprite or thought bubble.
// Using mousedown (not click) — on macOS, mousedown is delivered reliably to the renderer
// once setIgnoreMouseEvents(false) + setFocusable(true) are in effect (set by mousemove above).
canvas.addEventListener('mousedown', (e: MouseEvent) => {
  const bubbleId = animator?.hitTestBubble(e.clientX, e.clientY) ?? null;
  const spriteId = animator?.hitTest(e.clientX, e.clientY) ?? null;
  const id = bubbleId ?? spriteId;
  console.log(`[BW/renderer] mousedown x=${e.clientX} y=${e.clientY} bubbleHit=${bubbleId} spriteHit=${spriteId}`);
  if (id && !_clickPending) {
    console.log(`[BW/renderer] sending character-clicked id=${id}`);
    // Start suppress window: while _clickPending=true, mousemove will NOT restore
    // transparency if the cursor is still over the hit area, so the overlay stays
    // in capture mode. This prevents the pending mouseup from falling through to
    // VSCode and re-activating the wrong tab before focusTab() completes.
    // Also blocks repeat mousedown events for the suppress duration.
    _startClickSuppress();
    // Do NOT send set-ignore-mouse-events(true) here — keep the overlay in capture
    // mode so mouseup is consumed by us, not forwarded to VSCode.
    ipcRenderer.send('character-clicked', id);
  }
});
