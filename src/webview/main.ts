import { HostToWebviewMessage, WebviewToHostMessage } from '../messages';
import { Animator } from './Animator';

// VSCode webview global — injected by the VSCode webview runtime
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscodeApi = acquireVsCodeApi();

function postToHost(msg: WebviewToHostMessage): void {
  vscodeApi.postMessage(msg);
}

const canvas = document.getElementById('wanderer-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

// Read sprite sheet URI from data attribute set by the extension host
const spriteUri = canvas.dataset.spriteUri ?? '';

// Create animator with canvas and sprite sheet URI
const animator = new Animator(canvas, ctx, spriteUri);

// Handle HiDPI and notify animator of new bounds
function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  animator.onResize();
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// Start the animation loop
animator.start();

// Listen for messages from extension host
window.addEventListener('message', (event) => {
  const msg = event.data as HostToWebviewMessage;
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
    case 'setSurfaces':
      // TODO(05-02): wire surface layout to Animator when Plan 02 implements it
      break;
    default: {
      const _exhaustive: never = msg;
      void _exhaustive;
    }
  }
});

// Signal ready to host after setup
postToHost({ type: 'ready' });
