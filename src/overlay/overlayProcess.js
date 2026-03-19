// Electron main process — spawned by OverlayManager as a child process.
// Receives JSON-line messages from the extension host via stdin.
// Creates a transparent, click-through, always-on-top BrowserWindow.

const { app, BrowserWindow, screen, ipcMain } = require('electron');
const path = require('path');

// Hide from Dock and Mission Control on macOS
if (process.platform === 'darwin') {
  app.setActivationPolicy('accessory');
}

// Extension path is passed as first CLI argument
const extensionPath = process.argv[2];
let overlayWin = null;

app.whenReady().then(() => {
  // Target the display the cursor is on at launch — matches whichever window just opened
  const cursorPos = screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(cursorPos);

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

  overlayWin.setIgnoreMouseEvents(true, { forward: true });

  const htmlPath = path.join(extensionPath, 'media', 'overlay.html');
  overlayWin.loadFile(htmlPath);

  const spritePath =
    'file://' + path.join(extensionPath, 'media', 'sprite.png').replace(/\\/g, '/');

  overlayWin.webContents.once('did-finish-load', () => {
    overlayWin.webContents.send('bw-init', spritePath);
  });

  // Re-assert setIgnoreMouseEvents after every page load (Electron bug #15376:
  // forwarding state is reset on renderer reload)
  overlayWin.webContents.on('did-finish-load', () => {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
  });

  // Re-assert always-on-top when other windows steal focus
  setInterval(() => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
    }
  }, 2000);

  // IPC: renderer requests selective click-through toggling
  ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setIgnoreMouseEvents(ignore, options || {});
    }
  });

  // IPC: renderer reports a character was clicked; forward to extension host via stdout
  ipcMain.on('character-clicked', (event, id) => {
    process.stdout.write(JSON.stringify({ type: 'characterClicked', id }) + '\n');
  });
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
