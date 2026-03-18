import { Character } from './Character';
import { CharacterSize, CharacterState } from '../messages';

export class Animator {
  private _canvas: HTMLCanvasElement;
  private _ctx: CanvasRenderingContext2D;
  private _characters: Map<string, Character> = new Map();
  private _exitingCharacters: Map<string, Character> = new Map();
  private _spriteSheet: HTMLImageElement;
  private _spriteLoaded = false;
  private _lastTimestamp = 0;
  private _animationId: number | null = null;
  private _enabled = true;
  private _currentSize: CharacterSize = 'medium';

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, spriteSheetSrc: string) {
    this._canvas = canvas;
    this._ctx = ctx;
    this._spriteSheet = new Image();
    this._spriteSheet.onload = () => {
      this._spriteLoaded = true;
    };
    this._spriteSheet.src = spriteSheetSrc;
  }

  // Logical canvas dimensions (before DPR scaling)
  private get _logicalWidth(): number {
    return this._canvas.getBoundingClientRect().width;
  }

  private get _logicalHeight(): number {
    return this._canvas.getBoundingClientRect().height;
  }

  public start(): void {
    if (this._animationId !== null) return;
    this._lastTimestamp = performance.now();
    this._animationId = requestAnimationFrame((t) => this._tick(t));
  }

  public stop(): void {
    if (this._animationId !== null) {
      cancelAnimationFrame(this._animationId);
      this._animationId = null;
    }
  }

  public addCharacter(id: string, x: number, y: number, label: string): void {
    // Deduplicate: if an exiting character with same ID exists, cancel its exit
    if (this._exitingCharacters.has(id)) {
      this._exitingCharacters.delete(id);
    }
    // Guard against duplicate spawn
    if (this._characters.has(id)) return;
    const char = new Character(
      id,
      x,
      y,
      this._currentSize,
      label,
      'entering',
      this._logicalWidth,
      this._logicalHeight
    );
    this._characters.set(id, char);
  }

  public removeCharacter(id: string): void {
    const char = this._characters.get(id);
    if (!char) return;
    // Move from active to exiting map to prevent re-spawn collision
    this._characters.delete(id);
    this._exitingCharacters.set(id, char);
    char.startExit(
      () => { this._exitingCharacters.delete(id); },
      this._logicalWidth,
      this._logicalHeight
    );
  }

  public hitTest(x: number, y: number): string | null {
    for (const [id, char] of this._characters) {
      const hb = char.getHitBox();
      if (x >= hb.x && x <= hb.x + hb.w && y >= hb.y && y <= hb.y + hb.h) {
        return id;
      }
    }
    return null;
  }

  public setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    if (enabled) {
      this.start();
    } else {
      this.stop();
      this._clearCanvas();
    }
  }

  public setCharacterState(id: string, state: CharacterState): void {
    const char = this._characters.get(id);
    if (char) {
      char.setState(state);
    }
  }

  public setCharacterSize(size: CharacterSize): void {
    this._currentSize = size;
    for (const char of this._characters.values()) {
      char.setSize(size);
    }
    for (const char of this._exitingCharacters.values()) {
      char.setSize(size);
    }
  }

  public onResize(): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;
    for (const char of this._characters.values()) {
      char.clampToBounds(w, h);
    }
    // Note: do NOT clamp exiting characters — let them walk off-screen naturally
  }

  private _tick(timestamp: DOMHighResTimeStamp): void {
    if (!this._enabled) return;

    const delta = Math.min(timestamp - this._lastTimestamp, 100); // cap at 100ms
    this._lastTimestamp = timestamp;

    this._update(delta);
    this._render();

    this._animationId = requestAnimationFrame((t) => this._tick(t));
  }

  private _update(deltaMs: number): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;
    for (const char of this._characters.values()) {
      char.update(deltaMs, w, h);
    }
    for (const char of this._exitingCharacters.values()) {
      char.update(deltaMs, w, h);
    }
  }

  private _render(): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;

    this._ctx.clearRect(0, 0, w, h);

    if (!this._spriteLoaded) return;

    for (const char of this._characters.values()) {
      char.render(this._ctx, this._spriteSheet);
    }
    for (const char of this._exitingCharacters.values()) {
      char.render(this._ctx, this._spriteSheet);
    }
  }

  private _clearCanvas(): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;
    this._ctx.clearRect(0, 0, w, h);
  }
}

