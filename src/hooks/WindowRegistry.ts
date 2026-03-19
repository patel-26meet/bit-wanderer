import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

export interface WindowRegistryEntry {
  windowId: string;         // 8-char hex, matches IPC socket name
  ipcPath: string;          // full path to this window's IPC socket
  workspacePaths: string[]; // vscode.workspace.workspaceFolders[*].uri.fsPath
  pid: number;              // process.pid, for stale entry detection
  ts: number;               // Date.now() at registration
}

// Generate window ID once at module load and cache it
const _windowId: string = crypto.randomBytes(4).toString('hex');

export function getWindowId(): string {
  return _windowId;
}

export function getIpcPath(windowId: string): string {
  if (process.platform === 'win32') {
    return '\\\\.\\pipe\\bitwanderer-' + windowId;
  }
  // Keep path short — macOS limit is 103 bytes for sun_path
  return path.join(os.tmpdir(), 'bw-' + windowId + '.sock');
}

export function getRegistryFilePath(windowId: string): string {
  return path.join(os.tmpdir(), 'bw-reg-' + windowId + '.json');
}

export function writeRegistryEntry(entry: WindowRegistryEntry): void {
  fs.writeFileSync(getRegistryFilePath(entry.windowId), JSON.stringify(entry), 'utf8');
}

export function removeRegistryEntry(windowId: string): void {
  try {
    fs.unlinkSync(getRegistryFilePath(windowId));
  } catch {
    // already gone
  }
}

export function readAllRegistryEntries(): WindowRegistryEntry[] {
  const tmpdir = os.tmpdir();
  let files: string[];
  try {
    files = fs.readdirSync(tmpdir);
  } catch {
    return [];
  }
  const entries: WindowRegistryEntry[] = [];
  for (const filename of files) {
    if (filename.startsWith('bw-reg-') && filename.endsWith('.json')) {
      try {
        const raw = fs.readFileSync(path.join(tmpdir, filename), 'utf8');
        const entry = JSON.parse(raw) as WindowRegistryEntry;
        entries.push(entry);
      } catch {
        // ignore malformed or missing file
      }
    }
  }
  return entries;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false; // ESRCH = no such process
  }
}

export function cleanStaleEntries(): void {
  const entries = readAllRegistryEntries();
  for (const entry of entries) {
    if (!isProcessAlive(entry.pid)) {
      removeRegistryEntry(entry.windowId);
    }
  }
}

export function findWindowForCwd(cwd: string, entries: WindowRegistryEntry[]): WindowRegistryEntry | null {
  let best: WindowRegistryEntry | null = null;
  let bestLen = -1;
  for (const entry of entries) {
    for (const wp of entry.workspacePaths) {
      // Normalize: ensure workspace path ends with path.sep for boundary check
      const normalizedWp = wp.endsWith(path.sep) ? wp : wp + path.sep;
      if (cwd === wp || cwd.startsWith(normalizedWp)) {
        if (wp.length > bestLen) {
          bestLen = wp.length;
          best = entry;
        }
      }
    }
  }
  return best;
}
