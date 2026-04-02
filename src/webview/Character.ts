import { getFrame, drawCharacter, FRAME_COUNT, STATE_FRAME_COUNT, STATE_ROW } from './spriteUtils';
import { CHARACTER_SIZES, CharacterSize, CharacterState } from '../messages';

export type CharacterMode = 'entering' | 'wandering' | 'exiting';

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

  private _mode: CharacterMode = 'wandering';
  private _state: CharacterState = 'idle';
  private _label: string = '';
  private _exitCallback: (() => void) | null = null;

  // Animation: 8 fps for pixel art feel
  private static readonly FRAME_DURATION = 125; // ms per frame
  private static readonly BASE_SPEED = 30; // pixels per second (wandering)
  private static readonly SPEED_VARIANCE = 15;
  private static readonly ENTER_EXIT_SPEED = 200; // pixels per second (walk-in/walk-out)

  private static readonly STATE_SPEED_MULT: Record<CharacterState, number> = {
    'idle': 0.4,
    'thinking': 3.5,
    'needs-input': 0.0,
    'celebrating': 2.5,
  };

  constructor(
    id: string,
    x: number,
    y: number,
    size: CharacterSize = 'medium',
    label: string = '',
    mode: CharacterMode = 'wandering',
    canvasWidth: number = 1920,
    canvasHeight: number = 1080
  ) {
    this.id = id;
    this.x = x;
    this.y = y;
    this._size = CHARACTER_SIZES[size];
    this._label = label;
    this._mode = mode;

    // Random interval for direction changes: 2-5 seconds
    this._directionInterval = 2000 + Math.random() * 3000;

    if (mode === 'entering') {
      // Compute angle from spawn position toward canvas center, add random ±30° arc
      const baseAngle = Math.atan2(canvasHeight / 2 - y, canvasWidth / 2 - x);
      const arc = (Math.random() - 0.5) * (Math.PI / 3); // ±30°
      const angle = baseAngle + arc;
      const speed = Character.ENTER_EXIT_SPEED;
      this._vx = Math.cos(angle) * speed;
      this._vy = Math.sin(angle) * speed;
      this._facingLeft = this._vx < 0;
    } else {
      // Default wandering: random initial velocity
      this._facingLeft = Math.random() > 0.5;
      const angle = Math.random() * Math.PI * 2;
      const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
      this._vx = Math.cos(angle) * speed;
      this._vy = Math.sin(angle) * speed;
      this._facingLeft = this._vx < 0;
    }
  }

  public setSize(size: CharacterSize): void {
    this._size = CHARACTER_SIZES[size];
  }

  public setState(state: CharacterState): void {
    // Reset frame animation when the sprite row changes
    if (STATE_ROW[state] !== STATE_ROW[this._state]) {
      this._frameIndex = 0;
      this._frameTimer = 0;
    }
    this._state = state;
    if (state === 'needs-input') {
      this._vx = 0;
      this._vy = 0;
    } else if (state === 'celebrating') {
      // Burst in a random direction — speed mult 2.5x will amplify this
      const angle = Math.random() * Math.PI * 2;
      const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
      this._vx = Math.cos(angle) * speed;
      this._vy = Math.sin(angle) * speed;
      this._facingLeft = this._vx < 0;
    }
  }

  public get state(): CharacterState {
    return this._state;
  }

  public get renderSize(): number {
    return this._size;
  }

  public get mode(): CharacterMode {
    return this._mode;
  }

  public startExit(callback: () => void, canvasWidth: number, canvasHeight: number): void {
    this._mode = 'exiting';
    this._exitCallback = callback;
    // Find nearest edge
    const toLeft = this.x;
    const toRight = canvasWidth - this.x - this._size;
    const toTop = this.y;
    const toBottom = canvasHeight - this.y - this._size;
    const minDist = Math.min(toLeft, toRight, toTop, toBottom);
    if (minDist === toLeft) {
      this._vx = -Character.ENTER_EXIT_SPEED; this._vy = 0;
    } else if (minDist === toRight) {
      this._vx = Character.ENTER_EXIT_SPEED; this._vy = 0;
    } else if (minDist === toTop) {
      this._vx = 0; this._vy = -Character.ENTER_EXIT_SPEED;
    } else {
      this._vx = 0; this._vy = Character.ENTER_EXIT_SPEED;
    }
    this._facingLeft = this._vx < 0;
  }

  public getHitBox(): { x: number; y: number; w: number; h: number } {
    return {
      x: this.x - 4,
      y: this.y - 4,
      w: this._size + 8,
      h: this._size + 8,
    };
  }

  public update(deltaMs: number, canvasWidth: number, canvasHeight: number): void {
    // Advance frame animation
    this._frameTimer += deltaMs;
    if (this._frameTimer >= Character.FRAME_DURATION) {
      this._frameIndex = (this._frameIndex + 1) % STATE_FRAME_COUNT[this._state];
      this._frameTimer -= Character.FRAME_DURATION;
    }

    // Periodic random direction change only in wandering mode AND active states
    if (this._mode === 'wandering' && (this._state === 'idle' || this._state === 'thinking')) {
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
    }

    // Move — entering/exiting modes ignore state speed multipliers (always full speed)
    const deltaSec = deltaMs / 1000;
    const speedMult = this._mode === 'wandering' ? Character.STATE_SPEED_MULT[this._state] : 1.0;
    this.x += this._vx * deltaSec * speedMult;
    this.y += this._vy * deltaSec * speedMult;

    // Mode-specific edge handling
    if (this._mode === 'wandering') {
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
    } else if (this._mode === 'entering') {
      // Check if fully inside — switch to wandering
      if (
        this.x >= 0 &&
        this.x + this._size <= canvasWidth &&
        this.y >= 0 &&
        this.y + this._size <= canvasHeight
      ) {
        this._mode = 'wandering';
        // Reset direction timer to get natural wandering behavior
        this._directionTimer = this._directionInterval;
      }
    } else if (this._mode === 'exiting') {
      // Check if fully outside
      if (
        this.x + this._size < 0 ||
        this.x > canvasWidth ||
        this.y + this._size < 0 ||
        this.y > canvasHeight
      ) {
        this._exitCallback?.();
        this._exitCallback = null;
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D, spriteSheet: HTMLImageElement): void {
    const frame = getFrame(this._frameIndex, this._state);
    drawCharacter(ctx, spriteSheet, frame, this.x, this.y, this._size, this._facingLeft);

    // Label pill — always visible
    if (this._label) {
      ctx.save();
      const labelY = this.y + this._size + 8; // 8px below sprite bottom
      const cx = this.x + this._size / 2;
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const textW = ctx.measureText(this._label).width;
      const pillW = textW + 16; // 8px padding each side
      const pillH = 18;
      const pillX = cx - pillW / 2;
      // Background pill
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.beginPath();
      ctx.roundRect(pillX, labelY, pillW, pillH, 4);
      ctx.fill();
      // Border
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // Text
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.fillText(this._label, cx, labelY + pillH / 2);
      ctx.restore();
    }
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
