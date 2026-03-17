export interface SpriteFrame {
  sx: number; // source x on sprite sheet
  sy: number; // source y on sprite sheet
  sw: number; // source width
  sh: number; // source height
}

// Sprite sheet layout: 4 columns (walk frames) x 1 row, each frame 32x32
const FRAME_WIDTH = 32;
const FRAME_HEIGHT = 32;
const FRAME_COUNT = 4;

export function getFrame(frameIndex: number): SpriteFrame {
  const col = frameIndex % FRAME_COUNT;
  return {
    sx: col * FRAME_WIDTH,
    sy: 0,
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
