import type { HookEvent } from './hooks/HookServer';

export type CharacterState = 'idle' | 'thinking' | 'needs-input' | 'celebrating';

// Extension Host -> Webview
export type HostToWebviewMessage =
  | { type: 'addCharacter'; id: string; x: number; y: number; label: string }
  | { type: 'removeCharacter'; id: string }
  | { type: 'updateSettings'; characterSize: 'small' | 'medium' | 'large' }
  | { type: 'setEnabled'; enabled: boolean }
  | { type: 'setCharacterState'; id: string; state: CharacterState }
  | { type: 'showThoughtBubble'; id: string; message: string; quip: string; attempt: number }
  | { type: 'hideThoughtBubble'; id: string };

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
