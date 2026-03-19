import { Character } from './Character';
import { CharacterSize, CharacterState } from '../messages';

export class Animator {
  private _canvas: HTMLCanvasElement;
  private _ctx: CanvasRenderingContext2D;
  private _characters: Map<string, Character> = new Map();
  private _exitingCharacters: Map<string, Character> = new Map();
  private _bubbles: Map<string, {
    message: string;
    quip: string;
    attempt: number;
    bounds: { x: number; y: number; w: number; h: number };
  }> = new Map();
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
    this._bubbles.delete(id);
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

  public showThoughtBubble(id: string, message: string, quip: string, attempt: number): void {
    const char = this._characters.get(id);
    const bounds = char
      ? this._computeBubbleBounds(char, message, quip)
      : { x: 0, y: 0, w: 0, h: 0 };
    this._bubbles.set(id, { message, quip, attempt, bounds });
  }

  public hideThoughtBubble(id: string): void {
    this._bubbles.delete(id);
  }

  public hitTestBubble(x: number, y: number): string | null {
    for (const [id, bubble] of this._bubbles) {
      if (!this._characters.get(id)) continue;
      const bounds = bubble.bounds;
      if (x >= bounds.x && x <= bounds.x + bounds.w && y >= bounds.y && y <= bounds.y + bounds.h) {
        return id;
      }
    }
    return null;
  }

  private _computeBubbleBounds(
    char: Character,
    message: string,
    quip: string
  ): { x: number; y: number; w: number; h: number } {
    const hb = char.getHitBox();
    const cx = hb.x + hb.w / 2;
    const charTopY = hb.y;

    const padding = 12;
    const lineGap = 4;

    this._ctx.font = '12px system-ui, sans-serif';
    const textW = this._ctx.measureText(message).width;
    this._ctx.font = 'italic 11px system-ui, sans-serif';
    const quipW = this._ctx.measureText(quip).width;
    const contentW = Math.min(Math.max(textW, quipW), 220);
    const bubbleW = contentW + padding * 2;
    const bubbleH = 36 + lineGap + padding;
    const bubbleX = cx - bubbleW / 2;
    const bubbleY = charTopY - bubbleH - 16;
    return { x: bubbleX, y: bubbleY, w: bubbleW, h: bubbleH };
  }


  public get bubbles(): Map<string, { message: string; quip: string; attempt: number; bounds: { x: number; y: number; w: number; h: number } }> {
    return this._bubbles;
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

    // Render thought bubbles above characters — use bounds stored at show-time
    for (const [id, bubble] of this._bubbles) {
      const char = this._characters.get(id);
      if (!char) continue;
      const hb = char.getHitBox();
      const cx = hb.x + hb.w / 2;
      this._drawThoughtBubble(this._ctx, bubble.bounds, cx, bubble.message, bubble.quip);
    }
  }

  private _drawThoughtBubble(
    ctx: CanvasRenderingContext2D,
    bounds: { x: number; y: number; w: number; h: number },
    cx: number,
    text: string,
    quip: string
  ): void {
    ctx.save();
    const padding = 12;
    const lineGap = 4;

    const { x: bubbleX, y: bubbleY, w: bubbleW, h: bubbleH } = bounds;
    const contentW = bubbleW - padding * 2;

    // Shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.12)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;

    // Bubble body — rounded rect with white fill
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.beginPath();
    ctx.roundRect(bubbleX, bubbleY, bubbleW, bubbleH, 10);
    ctx.fill();

    // Reset shadow for border
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Small triangle tail pointing down toward character
    ctx.beginPath();
    ctx.moveTo(cx - 6, bubbleY + bubbleH);
    ctx.lineTo(cx, bubbleY + bubbleH + 8);
    ctx.lineTo(cx + 6, bubbleY + bubbleH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.stroke();

    // Message text (truncated by sender, but enforce max width with ellipsis)
    ctx.fillStyle = '#1a1a1a';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let displayText = text;
    while (ctx.measureText(displayText).width > contentW && displayText.length > 3) {
      displayText = displayText.slice(0, -4) + '...';
    }
    ctx.fillText(displayText, cx, bubbleY + padding);

    // Quip text (italic, lighter color)
    ctx.fillStyle = '#666';
    ctx.font = 'italic 11px system-ui, sans-serif';
    let displayQuip = quip;
    while (ctx.measureText(displayQuip).width > contentW && displayQuip.length > 3) {
      displayQuip = displayQuip.slice(0, -4) + '...';
    }
    ctx.fillText(displayQuip, cx, bubbleY + padding + 16 + lineGap);

    ctx.restore();
  }

  private _clearCanvas(): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;
    this._ctx.clearRect(0, 0, w, h);
  }
}

