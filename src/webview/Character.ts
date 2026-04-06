import { getFrame, drawCharacter, STATE_FRAME_COUNT, STATE_ROW } from './spriteUtils';
import { CHARACTER_SIZES, CharacterSize, CharacterState, Surface } from '../messages';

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
  private _size: number;

  private _mode: CharacterMode = 'wandering';
  private _state: CharacterState = 'idle';
  private _label: string = '';
  private _exitCallback: (() => void) | null = null;

  private _variant: number = 0; // 0=Pink, 1=Owlet, 2=Dude

  // Surface-following state
  private _currentSurface: Surface | null = null;
  private _falling: boolean = false;
  private _fallVy: number = 0;  // vertical velocity during fall

  // Animation: 8 fps for pixel art feel
  private static readonly FRAME_DURATION = 125; // ms per frame
  private static readonly BASE_SPEED = 30; // pixels per second (wandering)
  private static readonly SPEED_VARIANCE = 15;
  private static readonly ENTER_EXIT_SPEED = 200; // pixels per second (walk-in/walk-out)

  private static readonly STATE_SPEED_MULT: Record<CharacterState, number> = {
    'idle':         0.4,
    'thinking':     3.5,
    'needs-input':  0.0,
    'celebrating':  2.5,
    'jumping':      3.0,
    'working':      2.0,
    'sprinting':    4.0,
    'navigating':   1.5,
    'deploying':    2.0,
    'shocked':      0.2,
    'sleeping':     0.0,
  };

  constructor(
    id: string,
    x: number,
    y: number,
    size: CharacterSize = 'medium',
    label: string = '',
    mode: CharacterMode = 'wandering',
    canvasWidth: number = 1920,
    canvasHeight: number = 1080,
    variant?: number
  ) {
    this.id = id;
    this.x = x;
    this.y = y;
    this._size = CHARACTER_SIZES[size];
    this._label = label;
    this._mode = mode;
    this._variant = variant ?? Math.floor(Math.random() * 3);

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
      // Default wandering: start with a horizontal velocity
      this._facingLeft = Math.random() > 0.5;
      const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
      this._vx = this._facingLeft ? -speed : speed;
      this._vy = 0;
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
      // Burst along the current surface axis
      const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
      if (this._currentSurface?.kind === 'vertical-left' || this._currentSurface?.kind === 'vertical-right') {
        this._vx = 0;
        this._vy = (Math.random() > 0.5 ? 1 : -1) * speed;
      } else {
        this._vx = (this._facingLeft ? -1 : 1) * speed;
        this._vy = 0;
      }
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

  /**
   * Assign this character to the nearest surface at or below its feet.
   * Called when transitioning from entering to wandering, and on surface layout update.
   */
  public assignToSurface(surfaces: Surface[]): void {
    const feetY = this.y + this._size;
    let best: Surface | null = null;
    let bestDist = Infinity;
    for (const s of surfaces) {
      if (s.kind === 'horizontal' && s.y !== undefined) {
        const dist = s.y - feetY;
        if (dist >= -this._size && dist < bestDist) {  // allow slight above tolerance
          best = s;
          bestDist = dist;
        }
      }
    }
    if (best && best.y !== undefined) {
      this._currentSurface = best;
      this.y = best.y - this._size;  // snap feet to surface
      this._falling = false;
      this._fallVy = 0;
    }
  }

  /**
   * Reverse the character's velocity (used by collision detection in Animator).
   */
  public reverseVelocity(): void {
    this._vx = -this._vx;
    this._vy = -this._vy;
    this._facingLeft = this._vx < 0 || (this._vx === 0 && this._vy > 0);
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

  public update(deltaMs: number, canvasWidth: number, canvasHeight: number, surfaces?: Surface[]): void {
    const surfaceList = surfaces ?? [];

    // Advance frame animation
    this._frameTimer += deltaMs;
    if (this._frameTimer >= Character.FRAME_DURATION) {
      this._frameIndex = (this._frameIndex + 1) % STATE_FRAME_COUNT[this._state];
      this._frameTimer -= Character.FRAME_DURATION;
    }

    const deltaSec = deltaMs / 1000;

    if (this._mode === 'entering') {
      // Walk at full speed toward canvas center
      this.x += this._vx * deltaSec;
      this.y += this._vy * deltaSec;

      // Check if fully inside — switch to wandering
      if (
        this.x >= 0 &&
        this.x + this._size <= canvasWidth &&
        this.y >= 0 &&
        this.y + this._size <= canvasHeight
      ) {
        this._mode = 'wandering';
        this.assignToSurface(surfaceList);
        // Set initial velocity along surface axis
        const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
        if (this._currentSurface?.kind === 'horizontal') {
          this._vx = this._facingLeft ? -speed : speed;
          this._vy = 0;
        } else if (
          this._currentSurface?.kind === 'vertical-left' ||
          this._currentSurface?.kind === 'vertical-right'
        ) {
          this._vx = 0;
          this._vy = (Math.random() > 0.5 ? 1 : -1) * speed;
        } else {
          // No surface found — keep horizontal movement
          this._vx = this._facingLeft ? -speed : speed;
          this._vy = 0;
        }
      }
      return;
    }

    if (this._mode === 'exiting') {
      this.x += this._vx * deltaSec;
      this.y += this._vy * deltaSec;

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
      return;
    }

    // === wandering mode ===
    if (this._falling) {
      // Falling between surfaces — simple gravity simulation
      const FALL_GRAVITY = 400; // pixels/s^2
      this._fallVy += FALL_GRAVITY * deltaSec;
      this.y += this._fallVy * deltaSec;

      // Check if we've reached or passed a surface below
      for (const s of surfaceList) {
        if (s.kind === 'horizontal' && s.y !== undefined) {
          if (this.y + this._size >= s.y && this._fallVy > 0) {
            // Check if we're within the surface's horizontal extent
            const withinX = s.xMin === undefined && s.xMax === undefined
              ? true
              : (s.xMin !== undefined && s.xMax !== undefined &&
                 this.x + this._size > s.xMin && this.x < s.xMax);
            if (withinX) {
              // Land on this surface
              this.y = s.y - this._size;
              this._falling = false;
              this._fallVy = 0;

              this._currentSurface = s;
              // Resume walking in current direction
              const speed = Character.BASE_SPEED + (Math.random() - 0.5) * Character.SPEED_VARIANCE * 2;
              this._vx = this._facingLeft ? -speed : speed;
              this._vy = 0;
              break;
            }
          }
        }
      }

      // If fallen off bottom of canvas, wrap to top and fall again
      if (this.y > canvasHeight + 50) {
        this.y = -this._size;
        this._fallVy = 0;
      }
      return;
    }

    // On a surface
    if (!this._currentSurface) {
      // No surface — fall or just do simple horizontal movement with edge bouncing
      if (surfaceList.length > 0) {
        this._falling = true;
        this._fallVy = 0;
      } else {
        // Legacy: no surfaces — simple bounce
        const speedMult = Character.STATE_SPEED_MULT[this._state];
        this.x += this._vx * deltaSec * speedMult;
        this.y += this._vy * deltaSec * speedMult;
        if (this.x < 0) { this.x = 0; this._vx = Math.abs(this._vx); this._facingLeft = false; }
        else if (this.x + this._size > canvasWidth) { this.x = canvasWidth - this._size; this._vx = -Math.abs(this._vx); this._facingLeft = true; }
        if (this.y < 0) { this.y = 0; this._vy = Math.abs(this._vy); }
        else if (this.y + this._size > canvasHeight) { this.y = canvasHeight - this._size; this._vy = -Math.abs(this._vy); }
      }
      return;
    }

    const speedMult = Character.STATE_SPEED_MULT[this._state];

    if (this._currentSurface.kind === 'horizontal') {
      this.x += this._vx * deltaSec * speedMult;
      this.y = this._currentSurface.y! - this._size; // stay locked to surface Y

      // Update facing based on velocity direction
      if (this._vx !== 0) {
        this._facingLeft = this._vx < 0;
      }

      // Check endpoint reached
      const xMin = this._currentSurface.xMin;
      const xMax = this._currentSurface.xMax;

      if (xMin !== undefined && this.x <= xMin) {
        this.x = xMin;
        this._onSurfaceEndReached(surfaceList);
      } else if (xMax !== undefined && this.x + this._size >= xMax) {
        this.x = xMax - this._size;
        this._onSurfaceEndReached(surfaceList);
      }
    } else if (
      this._currentSurface.kind === 'vertical-left' ||
      this._currentSurface.kind === 'vertical-right'
    ) {
      this.y += this._vy * deltaSec * speedMult;
      // Lock to wall X position
      this.x = this._currentSurface.x!;

      // Check endpoint reached
      const yMin = this._currentSurface.yMin;
      const yMax = this._currentSurface.yMax;

      if (yMin !== undefined && this.y <= yMin) {
        this.y = yMin;
        this._onSurfaceEndReached(surfaceList);
      } else if (yMax !== undefined && this.y + this._size >= yMax) {
        this.y = yMax - this._size;
        this._onSurfaceEndReached(surfaceList);
      }
    }
  }

  /**
   * Called when a character reaches the end of a surface.
   * Randomly reverses direction, connects to an adjacent surface, or drops.
   */
  private _onSurfaceEndReached(surfaces: Surface[]): void {
    const roll = Math.random();
    if (roll < 0.4) {
      // Reverse direction (40%)
      this._vx = -this._vx;
      this._vy = -this._vy;
      this._facingLeft = this._vx < 0 || (this._vx === 0 && this._vy > 0);
    } else if (roll < 0.7) {
      // Try to find a connecting surface at this endpoint (30%)
      const connected = this._findConnectedSurface(surfaces);
      if (connected) {
        this._currentSurface = connected;
        // Set velocity along the new surface
        const speed = Math.abs(this._vx) || Math.abs(this._vy) || Character.BASE_SPEED;
        if (connected.kind === 'horizontal') {
          this._vx = (Math.random() > 0.5 ? 1 : -1) * speed;
          this._vy = 0;
          this.y = connected.y! - this._size;
          this._facingLeft = this._vx < 0;
        } else {
          this._vx = 0;
          this._vy = (Math.random() > 0.5 ? 1 : -1) * speed;
          this._facingLeft = this._vy > 0;  // convention for vertical
        }
      } else {
        // No connecting surface — reverse instead
        this._vx = -this._vx;
        this._vy = -this._vy;
        this._facingLeft = this._vx < 0;
      }
    } else {
      // Drop to next surface below (30%) — only for horizontal surfaces
      if (this._currentSurface?.kind === 'horizontal') {
        this._falling = true;
        this._fallVy = 0;
        this._currentSurface = null;
      } else {
        // Vertical wall — reverse instead of drop
        this._vy = -this._vy;
        this._facingLeft = this._vy > 0;
      }
    }
  }

  /**
   * Find a surface that shares an endpoint with the current surface.
   * Tolerance: 2 * sprite size.
   */
  private _findConnectedSurface(surfaces: Surface[]): Surface | null {
    if (!this._currentSurface) { return null; }
    const tolerance = this._size * 2;
    const cur = this._currentSurface;

    for (const s of surfaces) {
      if (s === cur) { continue; }

      if (cur.kind === 'horizontal') {
        // Check if a vertical surface starts near the left or right end of this surface
        if (s.kind === 'vertical-left' || s.kind === 'vertical-right') {
          // Vertical surface's yMin or yMax should be near our surface's y
          const nearY = s.yMin !== undefined && Math.abs(s.yMin - (cur.y ?? 0)) < tolerance;
          const nearYMax = s.yMax !== undefined && Math.abs(s.yMax - (cur.y ?? 0)) < tolerance;
          if (nearY || nearYMax) {
            // Also check horizontal alignment: near xMin or xMax of current surface
            const nearXMin = cur.xMin !== undefined && s.x !== undefined &&
              Math.abs(s.x - cur.xMin) < tolerance;
            const nearXMax = cur.xMax !== undefined && s.x !== undefined &&
              Math.abs(s.x - cur.xMax) < tolerance;
            if (nearXMin || nearXMax) {
              return s;
            }
          }
        }
        // Check horizontal surface below at a connecting point
        if (s.kind === 'horizontal' && s.y !== undefined && cur.y !== undefined && s.y > cur.y) {
          const overlap = Math.min(s.xMax ?? Infinity, cur.xMax ?? Infinity) -
                          Math.max(s.xMin ?? 0, cur.xMin ?? 0);
          if (overlap > this._size) {
            return s;
          }
        }
      } else {
        // Current is vertical — look for a horizontal surface near yMin or yMax
        if (s.kind === 'horizontal') {
          const nearTop = cur.yMin !== undefined && s.y !== undefined &&
            Math.abs(s.y - cur.yMin) < tolerance;
          const nearBot = cur.yMax !== undefined && s.y !== undefined &&
            Math.abs(s.y - cur.yMax) < tolerance;
          if (nearTop || nearBot) {
            return s;
          }
        }
      }
    }
    return null;
  }

  public render(ctx: CanvasRenderingContext2D, spriteSheet: HTMLImageElement): void {
    const frame = getFrame(this._frameIndex, this._state, this._variant);

    if (
      this._currentSurface?.kind === 'vertical-left' ||
      this._currentSurface?.kind === 'vertical-right'
    ) {
      // Rotate sprite 90° for vertical wall walking
      ctx.save();
      ctx.translate(this.x + this._size / 2, this.y + this._size / 2);
      const rotation = this._vy > 0 ? Math.PI / 2 : -Math.PI / 2;
      ctx.rotate(rotation);
      ctx.translate(-this._size / 2, -this._size / 2);
      drawCharacter(ctx, spriteSheet, frame, 0, 0, this._size, false);
      ctx.restore();
    } else {
      drawCharacter(ctx, spriteSheet, frame, this.x, this.y, this._size, this._facingLeft);
    }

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
  public clampToBounds(canvasWidth: number, canvasHeight: number, surfaces?: Surface[]): void {
    if (this.x + this._size > canvasWidth) {
      this.x = Math.max(0, canvasWidth - this._size);
    }
    if (this.y + this._size > canvasHeight) {
      this.y = Math.max(0, canvasHeight - this._size);
    }
    if (surfaces && surfaces.length > 0 && this._mode === 'wandering') {
      this.assignToSurface(surfaces);
    }
  }
}
