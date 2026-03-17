import { getFrame, drawCharacter, FRAME_COUNT } from './spriteUtils';
import { CHARACTER_SIZES, CharacterSize } from '../messages';

export class Character {
  public id: string;
  public x: number;
  public y: number;

  private _vx: number; // velocity x (pixels per second)
  private _vy: number; // velocity y (pixels per second)
  private _facingLeft: boolean;
  private _frameIndex: number = 0;
  private _frameTimer: number = 0;
  private _directionTimer: number = 0;
  private _directionInterval: number; // ms until next direction change
  private _size: number;

  // Animation: 8 fps for pixel art feel
  private static readonly FRAME_DURATION = 125; // ms per frame
  private static readonly BASE_SPEED = 30; // pixels per second
  private static readonly SPEED_VARIANCE = 15;

  constructor(id: string, x: number, y: number, size: CharacterSize = 'medium') {
    this.id = id;
    this.x = x;
    this.y = y;
    this._size = CHARACTER_SIZES[size];
    this._facingLeft = Math.random() > 0.5;

    // Random initial velocity
    const angle = Math.random() * Math.PI * 2;
    const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
    this._vx = Math.cos(angle) * speed;
    this._vy = Math.sin(angle) * speed;
    this._facingLeft = this._vx < 0;

    // Random interval for direction changes: 2-5 seconds
    this._directionInterval = 2000 + Math.random() * 3000;
  }

  public setSize(size: CharacterSize): void {
    this._size = CHARACTER_SIZES[size];
  }

  public get renderSize(): number {
    return this._size;
  }

  public update(deltaMs: number, canvasWidth: number, canvasHeight: number): void {
    // Advance frame animation
    this._frameTimer += deltaMs;
    if (this._frameTimer >= Character.FRAME_DURATION) {
      this._frameIndex = (this._frameIndex + 1) % FRAME_COUNT;
      this._frameTimer -= Character.FRAME_DURATION;
    }

    // Periodic random direction change for natural wandering
    this._directionTimer += deltaMs;
    if (this._directionTimer >= this._directionInterval) {
      this._directionTimer = 0;
      this._directionInterval = 2000 + Math.random() * 3000;
      const angle = Math.random() * Math.PI * 2;
      const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
      this._vx = Math.cos(angle) * speed;
      this._vy = Math.sin(angle) * speed;
      this._facingLeft = this._vx < 0;
    }

    // Move
    const deltaSec = deltaMs / 1000;
    this.x += this._vx * deltaSec;
    this.y += this._vy * deltaSec;

    // Bounce off edges (keep within bounds)
    if (this.x < 0) {
      this.x = 0;
      this._vx = Math.abs(this._vx);
      this._facingLeft = false;
    } else if (this.x + this._size > canvasWidth) {
      this.x = canvasWidth - this._size;
      this._vx = -Math.abs(this._vx);
      this._facingLeft = true;
    }

    if (this.y < 0) {
      this.y = 0;
      this._vy = Math.abs(this._vy);
    } else if (this.y + this._size > canvasHeight) {
      this.y = canvasHeight - this._size;
      this._vy = -Math.abs(this._vy);
    }
  }

  public render(ctx: CanvasRenderingContext2D, spriteSheet: HTMLImageElement): void {
    const frame = getFrame(this._frameIndex);
    drawCharacter(ctx, spriteSheet, frame, this.x, this.y, this._size, this._facingLeft);
  }

  // Reposition within new bounds (for canvas resize)
  public clampToBounds(canvasWidth: number, canvasHeight: number): void {
    if (this.x + this._size > canvasWidth) {
      this.x = Math.max(0, canvasWidth - this._size);
    }
    if (this.y + this._size > canvasHeight) {
      this.y = Math.max(0, canvasHeight - this._size);
    }
  }
}
