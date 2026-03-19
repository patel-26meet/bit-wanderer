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
// Optional second argument: "x,y" cursor hint passed from the extension host at spawn time
const extensionPath = process.argv[2];
const cursorHint = process.argv[3] || '';
let overlayWin = null;

function getTargetWorkArea() {
  // Prefer the cursor hint from the extension host (better timing than app.whenReady).
  // Fall back to reading cursor position now if no hint was provided.
  let refPoint;
  if (cursorHint) {
    const parts = cursorHint.split(',');
    refPoint = { x: parseInt(parts[0], 10), y: parseInt(parts[1], 10) };
  } else {
    refPoint = screen.getCursorScreenPoint();
  }
  return screen.getDisplayNearestPoint(refPoint).workArea;
}

app.whenReady().then(() => {
  const workArea = getTargetWorkArea();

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

  // IPC: renderer requests selective click-through toggling.
  // Also dynamically toggle focusable — on macOS, focusable:false prevents mousedown/click
  // from being delivered even when setIgnoreMouseEvents(false) is set.
  ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setIgnoreMouseEvents(ignore, options || {});
      // When capturing mouse events (cursor over character), allow window to receive clicks.
      // When passing through, restore non-focusable state so we don't steal focus.
      overlayWin.setFocusable(!ignore);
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
      } else if (msg.type === '_reattach') {
        // Move overlay to the display the cursor is currently on
        const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
        overlayWin.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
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
