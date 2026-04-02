import { CharacterState } from '../messages';

export interface SpriteFrame {
  sx: number; // source x on sprite sheet
  sy: number; // source y on sprite sheet
  sw: number; // source width
  sh: number; // source height
}

// Sprite sheet layout: 4 columns x 3 rows, each frame 32x32
// Row 0: walk (thinking), Row 1: idle/needs-input, Row 2: celebrate
const FRAME_WIDTH = 32;
const FRAME_HEIGHT = 32;

// Max frame count across all rows — used by entering/exiting modes
const FRAME_COUNT = 4;

export const STATE_ROW: Record<CharacterState, number> = {
  idle:          1,
  thinking:      0,  // walk row (character is active/moving fast)
  'needs-input': 1,  // idle row (character is stationary)
  celebrating:   2,
};

export const STATE_FRAME_COUNT: Record<CharacterState, number> = {
  idle:          3,
  thinking:      4,
  'needs-input': 3,
  celebrating:   4,
};

export function getFrame(frameIndex: number, state?: CharacterState): SpriteFrame {
  const row = state ? STATE_ROW[state] : 0;  // default row 0 (walk) if no state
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
