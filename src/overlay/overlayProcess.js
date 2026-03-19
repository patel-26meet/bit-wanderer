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

  // Send display bounds to the extension host so spawn coordinates can be dynamic
  function sendDisplayBounds() {
    const wa = getTargetWorkArea();
    process.stdout.write(JSON.stringify({ type: 'displayBounds', width: wa.width, height: wa.height }) + '\n');
  }

  sendDisplayBounds();

  // Re-send when the display configuration changes (resolution, scaling, arrangement)
  screen.on('display-metrics-changed', () => {
    sendDisplayBounds();
  });

  // Re-assert always-on-top when other windows steal focus
  overlayWin.on('blur', () => {
    if (!overlayWin.isDestroyed()) {
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
    }
  });

  // IPC: renderer requests selective click-through toggling.
  // focusable stays false permanently — on macOS a non-activating panel (focusable:false)
  // still receives mousedown via setIgnoreMouseEvents(false), but never steals keyboard
  // focus from VSCode. Previously toggling focusable=true caused the overlay to become
  // the key window on click, preventing VSCode from receiving the subsequent focusTab command.
  ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setIgnoreMouseEvents(ignore, options || {});
    }
  });

  // IPC: renderer reports a character was clicked; forward to extension host via stdout
  ipcMain.on('character-clicked', (_event, id) => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      // Restore click-through immediately so: (a) the pending mouseup passes through
      // to VSCode harmlessly rather than being swallowed, and (b) the user can interact
      // with the CC panel as soon as focusTab() completes.
      overlayWin.setIgnoreMouseEvents(true, { forward: true });
    }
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
      if (!overlayWin || overlayWin.isDestroyed()) {
        continue;
      }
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
