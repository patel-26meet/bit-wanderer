import { CharacterState } from '../messages';

export interface SpriteFrame {
  sx: number; // source x on sprite sheet
  sy: number; // source y on sprite sheet
  sw: number; // source width
  sh: number; // source height
}

// Sprite sheet layout: 192x288 atlas — 6 columns x 9 rows, each frame 32x32
// 3 characters (Pink, Owlet, Dude), each with 3 animation rows (walk, idle, run)
// Row 0/3/6: walk (thinking) — 6 frames
// Row 1/4/7: idle/needs-input — 4 frames (cols 4-5 transparent)
// Row 2/5/8: run/celebrate — 6 frames
const FRAME_WIDTH = 32;
const FRAME_HEIGHT = 32;

// Max frame count across all rows — used by entering/exiting modes
const FRAME_COUNT = 6;

// Rows within a single character block (variant offset applied separately)
export const STATE_ROW: Record<CharacterState, number> = {
  idle:          1,
  thinking:      0,  // walk row
  'needs-input': 1,  // idle row (stationary)
  celebrating:   2,  // run row
};

export const STATE_FRAME_COUNT: Record<CharacterState, number> = {
  idle:          4,
  thinking:      6,
  'needs-input': 4,
  celebrating:   6,
};

// 3 character variants: 0 = Pink Monster, 1 = Owlet Monster, 2 = Dude Monster
export const VARIANT_COUNT = 3;
export const ROWS_PER_VARIANT = 3;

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
