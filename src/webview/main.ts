import { HostToWebviewMessage, WebviewToHostMessage, CHARACTER_SIZES } from '../messages';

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

// Handle HiDPI
function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// Placeholder render -- draw a simple colored background to prove canvas works
ctx.fillStyle = '#1e1e1e';
ctx.fillRect(0, 0, canvas.width, canvas.height);

// Signal ready
postToHost({ type: 'ready' });

// Listen for messages
window.addEventListener('message', (event) => {
  const msg = event.data as HostToWebviewMessage;
  // Message handling will be expanded in Plan 02
  console.log('[BitWanderer] Received:', msg.type);
});
