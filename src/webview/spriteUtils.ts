import { CharacterState } from '../messages';

export interface SpriteFrame {
  sx: number; // source x on sprite sheet
  sy: number; // source y on sprite sheet
  sw: number; // source width
  sh: number; // source height
}

// Sprite sheet layout: 256x1760 atlas — 8 columns x 55 rows, each frame 32x32
// 5 characters (dog, wizard, blob, pc, red-b), each with 11 animation rows
// Row layout per character block:
//   0: walk (thinking, 6f)   1: idle (idle/needs-input proxy, 4f)  2: run (celebrating, 6f)
//   3: jump (jumping, 8f)    4: attack1 (working, 4f)              5: attack2 (sprinting, 6f)
//   6: climb (navigating,4f) 7: push (needs-input, 6f)             8: throw (deploying, 4f)
//   9: hurt (shocked, 4f)   10: death/sleep (sleeping, 8f)
const FRAME_WIDTH = 32;
const FRAME_HEIGHT = 32;

// Max frame count across all rows — used by entering/exiting modes
const FRAME_COUNT = 8;

// Row index within a single character block (11 rows per variant)
export const STATE_ROW: Record<CharacterState, number> = {
  thinking:   0,
  idle:       1,
  celebrating:2,
  jumping:    3,
  working:    4,
  sprinting:  5,
  navigating: 6,
  'needs-input': 7,
  deploying:  8,
  shocked:    9,
  sleeping:   10,
};

export const STATE_FRAME_COUNT: Record<CharacterState, number> = {
  thinking:      6,
  idle:          4,
  celebrating:   6,
  jumping:       8,
  working:       4,
  sprinting:     6,
  navigating:    4,
  'needs-input': 6,
  deploying:     4,
  shocked:       4,
  sleeping:      8,
};

// 5 character variants: 0=dog, 1=wizard, 2=blob, 3=pc, 4=red-b
export const VARIANT_COUNT = 5;
export const ROWS_PER_VARIANT = 11;

export function getFrame(frameIndex: number, state?: CharacterState, variant?: number): SpriteFrame {
  const stateRow = state ? STATE_ROW[state] : 0;
  const variantOffset = (variant ?? 0) * ROWS_PER_VARIANT;
  const row = variantOffset + stateRow;
  const count = state ? STATE_FRAME_COUNT[state] : FRAME_COUNT;
  const col = frameIndex % count;
  return {
    sx: col * FRAME_WIDTH,
    sy: row * FRAME_HEIGHT,
    sw: FRAME_WIDTH,
    sh: FRAME_HEIGHT,
  };
}

export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  spriteSheet: HTMLImageElement,
  frame: SpriteFrame,
  x: number,
  y: number,
  size: number,
  facingLeft: boolean
): void {
  ctx.save();
  if (facingLeft) {
    // Flip horizontally: translate to x + size, scale x by -1
    ctx.translate(x + size, y);
    ctx.scale(-1, 1);
    ctx.drawImage(
      spriteSheet,
      frame.sx, frame.sy, frame.sw, frame.sh,
      0, 0, size, size
    );
  } else {
    ctx.drawImage(
      spriteSheet,
      frame.sx, frame.sy, frame.sw, frame.sh,
      x, y, size, size
    );
  }
  ctx.restore();
}

export { FRAME_COUNT, FRAME_WIDTH, FRAME_HEIGHT };
