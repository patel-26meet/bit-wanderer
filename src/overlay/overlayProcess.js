// Electron main process — spawned by OverlayManager as a child process.
// Receives JSON-line messages from the extension host via stdin.
// Creates a transparent, click-through, always-on-top BrowserWindow.

const { app, BrowserWindow, screen } = require('electron');
const path = require('path');

// Hide from Dock and Mission Control on macOS
if (process.platform === 'darwin') {
  app.setActivationPolicy('accessory');
}

// Extension path is passed as first CLI argument
const extensionPath = process.argv[2];
let overlayWin = null;

app.whenReady().then(() => {
  const { workArea } = screen.getPrimaryDisplay();

  overlayWin = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  overlayWin.setIgnoreMouseEvents(true);

  const htmlPath = path.join(extensionPath, 'media', 'overlay.html');
  overlayWin.loadFile(htmlPath);

  const spritePath =
    'file://' + path.join(extensionPath, 'media', 'sprite.png').replace(/\\/g, '/');

  overlayWin.webContents.once('did-finish-load', () => {
    overlayWin.webContents.send('bw-init', spritePath);
  });

  // Re-assert always-on-top when other windows steal focus
  setInterval(() => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
    }
  }, 2000);
});

// Forward stdin messages to the renderer
let stdinBuf = '';
process.stdin.on('data', (chunk) => {
  stdinBuf += chunk.toString();
  const lines = stdinBuf.split('\n');
  stdinBuf = lines.pop() ?? '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const msg = JSON.parse(trimmed);
      if (!overlayWin || overlayWin.isDestroyed()) continue;
      if (msg.type === '_show') {
        overlayWin.show();
      } else if (msg.type === '_hide') {
        overlayWin.hide();
      } else {
        overlayWin.webContents.send('bw-msg', msg);
      }
    } catch {
      // ignore malformed lines
    }
  }
});

// Exit when the extension host closes stdin
process.stdin.on('end', () => app.quit());

// Prevent default quit-on-all-windows-closed behavior
app.on('window-all-closed', () => {});
