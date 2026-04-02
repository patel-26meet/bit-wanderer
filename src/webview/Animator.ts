import { Character } from './Character';
import { CHARACTER_SIZES, CharacterSize, CharacterState, Surface, SurfaceLayout } from '../messages';

export class Animator {
  private _canvas: HTMLCanvasElement;
  private _ctx: CanvasRenderingContext2D;
  private _characters: Map<string, Character> = new Map();
  private _exitingCharacters: Map<string, Character> = new Map();
  private _bubbles: Map<string, {
    message: string;
    quip: string;
    attempt: number;
    bounds: { x: number; y: number; w: number; h: number; flipped: boolean };
  }> = new Map();
  private _spriteSheet: HTMLImageElement;
  private _spriteLoaded = false;
  private _lastTimestamp = 0;
  private _animationId: number | null = null;
  private _enabled = true;
  private _currentSize: CharacterSize = 'medium';
  private _surfaces: Surface[] = [];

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
      : { x: 0, y: 0, w: 0, h: 0, flipped: false };
    this._bubbles.set(id, { message, quip, attempt, bounds });
  }

  public hideThoughtBubble(id: string): void {
    this._bubbles.delete(id);
  }

  public hitTestBubble(x: number, y: number): string | null {
    for (const [id, bubble] of this._bubbles) {
      if (!this._characters.get(id)) continue;
      const { x: bx, y: by, w: bw, h: bh } = bubble.bounds;
      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
        return id;
      }
    }
    return null;
  }

  private _computeBubbleBounds(
    char: Character,
    message: string,
    quip: string
  ): { x: number; y: number; w: number; h: number; flipped: boolean } {
    const hb = char.getHitBox();
    const cx = hb.x + hb.w / 2;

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
    const bubbleYAbove = hb.y - bubbleH - 16;  // normal: above character

    if (bubbleYAbove < 0) {
      // Flip: place below character — 8px below sprite bottom
      const bubbleYBelow = hb.y + hb.h + 8;
      return { x: bubbleX, y: bubbleYBelow, w: bubbleW, h: bubbleH, flipped: true };
    }
    return { x: bubbleX, y: bubbleYAbove, w: bubbleW, h: bubbleH, flipped: false };
  }


  public get bubbles(): Map<string, { message: string; quip: string; attempt: number; bounds: { x: number; y: number; w: number; h: number; flipped: boolean } }> {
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

  public setSurfaces(layout: SurfaceLayout): void {
    const spriteSize = CHARACTER_SIZES[this._currentSize];
    const surfaces: Surface[] = [];

    // Bottom of screen — characters walk along the very bottom
    surfaces.push({
      kind: 'horizontal',
      y: layout.canvasHeight - spriteSize,
      xMin: 0,
      xMax: layout.canvasWidth,
    });

    // Tab bar top surface — characters walk on top of the tab bar
    surfaces.push({
      kind: 'horizontal',
      y: layout.tabBarY,
      xMin: 0,
      xMax: layout.canvasWidth,
    });

    // Terminal panel top surface (only if terminal is open)
    if (layout.terminalOpen) {
      surfaces.push({
        kind: 'horizontal',
        y: layout.terminalTopY - spriteSize,
        xMin: 0,
        xMax: layout.canvasWidth,
      });
    }

    // Left wall
    surfaces.push({
      kind: 'vertical-left',
      x: 0,
      yMin: layout.tabBarY,
      yMax: layout.canvasHeight,
    });

    // Right wall
    surfaces.push({
      kind: 'vertical-right',
      x: layout.canvasWidth - spriteSize,
      yMin: layout.tabBarY,
      yMax: layout.canvasHeight,
    });

    this._surfaces = surfaces;

    // Reassign existing wandering characters to surfaces
    for (const char of this._characters.values()) {
      if (char.mode === 'wandering') {
        char.assignToSurface(surfaces);
      }
    }
  }

  public onResize(): void {
    const w = this._logicalWidth;
    const h = this._logicalHeight;
    for (const char of this._characters.values()) {
      char.clampToBounds(w, h, this._surfaces);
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
      char.update(deltaMs, w, h, this._surfaces);
    }
    for (const char of this._exitingCharacters.values()) {
      char.update(deltaMs, w, h);  // exiting chars don't need surfaces
    }

    // Pairwise collision: characters on the same surface bounce off each other
    const activeChars = Array.from(this._characters.values()).filter(c => c.mode === 'wandering');
    for (let i = 0; i < activeChars.length; i++) {
      for (let j = i + 1; j < activeChars.length; j++) {
        const a = activeChars[i];
        const b = activeChars[j];
        const aSize = a.renderSize;
        const bSize = b.renderSize;
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        if (dx < Math.max(aSize, bSize) && dy < Math.max(aSize, bSize) * 0.5) {
          // Collision — reverse both characters' velocities
          a.reverseVelocity();
          b.reverseVelocity();
        }
      }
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

    // Render thought bubbles — use bounds stored at show-time (includes flip flag)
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
    bounds: { x: number; y: number; w: number; h: number; flipped: boolean },
    cx: number,
    text: string,
    quip: string
  ): void {
    ctx.save();
    const padding = 12;
    const lineGap = 4;

    const { x: bubbleX, y: bubbleY, w: bubbleW, h: bubbleH, flipped } = bounds;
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

    // Triangle tail — points down toward character (normal) or up toward character (flipped)
    ctx.beginPath();
    if (flipped) {
      // Bubble is below character — tail points UP toward character
      ctx.moveTo(cx - 6, bubbleY);
      ctx.lineTo(cx, bubbleY - 8);
      ctx.lineTo(cx + 6, bubbleY);
    } else {
      // Bubble is above character — tail points DOWN toward character
      ctx.moveTo(cx - 6, bubbleY + bubbleH);
      ctx.lineTo(cx, bubbleY + bubbleH + 8);
      ctx.lineTo(cx + 6, bubbleY + bubbleH);
    }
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

