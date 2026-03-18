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
  animator = new Animator(canvas, ctx, spritePath as string);
  resizeCanvas();
  animator.start();
});

// Receive character commands from extension host
ipcRenderer.on('bw-msg', (_event, data: unknown) => {
  if (!animator) {
    return;
  }
  const msg = data as HostToWebviewMessage;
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
      animator.setCharacterState(msg.id, msg.state);
      break;
    case 'showThoughtBubble':
      animator.showThoughtBubble(msg.id, msg.message, msg.quip, msg.attempt);
      break;
    case 'hideThoughtBubble':
      animator.hideThoughtBubble(msg.id);
      break;
  }
});

// Mousemove hit-test: toggle click-through based on whether cursor is over a character sprite
// or thought bubble. When over either: disable click-through so click events are captured.
// When not over either: enable click-through with forwarding so mousemove continues to arrive.
canvas.addEventListener('mousemove', (e: MouseEvent) => {
  const bubbleHitId = animator?.hitTestBubble(e.clientX, e.clientY) ?? null;
  const hitId = animator?.hitTest(e.clientX, e.clientY) ?? null;
  if (bubbleHitId || hitId) {
    ipcRenderer.send('set-ignore-mouse-events', false);
  } else {
    ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
  }
});

// Click handler: check thought bubble hit first (same action: focus CC tab), then character sprite.
canvas.addEventListener('click', (e: MouseEvent) => {
  // Check thought bubble hit first — same action (focus CC tab)
  const bubbleHitId = animator?.hitTestBubble(e.clientX, e.clientY) ?? null;
  if (bubbleHitId) {
    ipcRenderer.send('character-clicked', bubbleHitId);
    return;
  }
  // Then character sprite
  const hitId = animator?.hitTest(e.clientX, e.clientY) ?? null;
  if (hitId) {
    ipcRenderer.send('character-clicked', hitId);
  }
});
