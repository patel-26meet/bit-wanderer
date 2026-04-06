import type { HookEvent } from './hooks/HookServer';

export type CharacterState =
  | 'idle'        // row 1: subtle idle movement, wandering normally
  | 'thinking'    // row 0: walk — Claude is streaming a response
  | 'needs-input' // row 7: push — waiting/blocked for user input
  | 'celebrating' // row 2: run — quick task completion
  | 'jumping'     // row 3: jump — milestone / big win
  | 'working'     // row 4: attack1 — actively running tool calls
  | 'sprinting'   // row 5: attack2 — rapid multi-tool execution
  | 'navigating'  // row 6: climb — file opened / editor scroll
  | 'deploying'   // row 8: throw — terminal command running
  | 'shocked'     // row 9: hurt — error / test failure
  | 'sleeping';   // row 10: death — idle for 5+ minutes

// Extension Host -> Webview
export type HostToWebviewMessage =
  | { type: 'addCharacter'; id: string; x: number; y: number; label: string }
  | { type: 'removeCharacter'; id: string }
  | { type: 'updateSettings'; characterSize: 'small' | 'medium' | 'large' }
  | { type: 'setEnabled'; enabled: boolean }
  | { type: 'setCharacterState'; id: string; state: CharacterState }
  | { type: 'showThoughtBubble'; id: string; message: string; quip: string; attempt: number }
  | { type: 'hideThoughtBubble'; id: string }
  | { type: 'setSurfaces'; layout: SurfaceLayout };

// Webview -> Extension Host
export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string };

// Overlay process -> Extension Host (via child process stdout JSON lines)
export type OverlayToHostMessage =
  | { type: 'characterClicked'; id: string }
  | { type: 'displayBounds'; width: number; height: number };

// Cross-window IPC messages (Unix socket / named pipe JSON lines)
export type WindowIpcMessage =
  | { type: 'hookEvent'; event: HookEvent }
  | { type: 'reattach' }
  | { type: 'ping' };

// Character size in pixels (sprite render size)
export const CHARACTER_SIZES = {
  small: 32,
  medium: 48,
  large: 64,
} as const;

export type CharacterSize = keyof typeof CHARACTER_SIZES;

export interface SurfaceLayout {
  canvasWidth: number;
  canvasHeight: number;
  tabBarY: number;       // Y where characters stand on the tab bar surface
  tabBarHeight: number;  // height of the tab bar (used to define the surface Y)
  terminalTopY: number;  // Y where characters stand on the terminal panel surface
  terminalOpen: boolean; // whether terminal surface should be active
}

export type SurfaceKind = 'horizontal' | 'vertical-left' | 'vertical-right';

export interface Surface {
  kind: SurfaceKind;
  // For horizontal surfaces: fixed Y, character walks along X
  y?: number;
  xMin?: number;
  xMax?: number;
  // For vertical surfaces: fixed X, character walks along Y
  x?: number;
  yMin?: number;
  yMax?: number;
}
