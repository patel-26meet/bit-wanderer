import { Animator } from '../webview/Animator';
import { HostToWebviewMessage } from '../messages';

// Electron provides require() in renderer processes with nodeIntegration: true
declare const require: (module: string) => {
  ipcRenderer: {
    on(channel: string, listener: (event: unknown, data: unknown) => void): void;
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
  }
});
