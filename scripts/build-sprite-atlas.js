#!/usr/bin/env node
/**
 * build-sprite-atlas.js
 *
 * Builds media/sprite.png — a 256×1760 sprite atlas combining all character sheets.
 *
 * Source sprites (media/sprite-animations/sprite-animations-v3/):
 *   dog.png, wizard.png, blob.png, pc.png, red-b.png
 *   Each: 1760×2432, 8 cols × 11 rows, each frame ~220×221px
 *
 * Atlas layout (each frame downscaled to 32×32, 8 cols max):
 *   Per character (11 rows):
 *     Row 0:  Walk        — 6 frames  → state: thinking
 *     Row 1:  Idle        — 4 frames  → state: idle / needs-input
 *     Row 2:  Run         — 6 frames  → state: celebrating
 *     Row 3:  Jump        — 8 frames  → state: jumping
 *     Row 4:  Attack 1    — 4 frames  → state: working
 *     Row 5:  Attack 2    — 6 frames  → state: sprinting
 *     Row 6:  Climb       — 4 frames  → state: navigating
 *     Row 7:  Push        — 6 frames  → state: pushing
 *     Row 8:  Throw       — 4 frames  → state: deploying
 *     Row 9:  Hurt        — 4 frames  → state: shocked
 *     Row 10: Sleep/Death — 8 frames  → state: sleeping
 *
 * Characters in order: dog, wizard, blob, pc, red-b (variants 0-4)
 * Final atlas: 256×1760 (8×32 wide, 55×32 tall)
 */

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const SRC_DIR = path.join(__dirname, '..', 'media', 'sprite-animations', 'sprite-animations-v3');
const OUT     = path.join(__dirname, '..', 'media', 'sprite.png');

// Map character name → filename (override when a better version exists)
const CHARACTERS  = [
  { name: 'dog',    file: 'dog.png' },
  { name: 'wizard', file: 'wizard.png' },
  { name: 'blob',   file: 'blob-removebg-preview.png' }, // proper transparency from remove.bg
  { name: 'pc',     file: 'pc.png' },
  { name: 'red-b',  file: 'red-b.png' },
];
const SRC_COLS    = 8;
const SRC_ROWS    = 11;
const OUT_FRAME   = 64;
const OUT_COLS    = SRC_COLS;          // 8
const OUT_ROWS    = SRC_ROWS;          // 11 per character
const ATLAS_W     = OUT_COLS * OUT_FRAME;  // 256
const ATLAS_H     = OUT_ROWS * CHARACTERS.length * OUT_FRAME;  // 1760

// ─── Background removal ───────────────────────────────────────────────────────

function colorDist(data, idx, r, g, b) {
  return Math.max(
    Math.abs(data[idx]     - r),
    Math.abs(data[idx + 1] - g),
    Math.abs(data[idx + 2] - b)
  );
}

/**
 * Background removal using direct two-color matching.
 *
 * Samples known-empty regions (columns beyond the max frame count for each row)
 * to build a robust set of background color samples, then removes all pixels
 * that closely match either checker color.
 *
 * Tolerance is kept tight (≤20) to protect light-colored character pixels.
 */

// Frame counts per animation row (matches prompt spec)
const ROW_FRAME_COUNTS = [6, 4, 6, 8, 4, 6, 4, 6, 4, 4, 8];

function removeBackground(png) {
  const { width, height, data } = png;
  const frameW = Math.floor(width / SRC_COLS);
  const frameH = Math.floor(height / SRC_ROWS);

  // Collect background samples from known-empty cells:
  // each animation row has fewer than 8 frames → cols beyond frameCount are pure bg
  const bgSamples = [];
  for (let row = 0; row < SRC_ROWS; row++) {
    const usedCols = ROW_FRAME_COUNTS[row] ?? SRC_COLS;
    for (let col = usedCols; col < SRC_COLS; col++) {
      const cx = Math.round(col * frameW + frameW / 2);
      const cy = Math.round(row * frameH + frameH / 2);
      for (let dy = -10; dy <= 10; dy += 5) {
        for (let dx = -10; dx <= 10; dx += 5) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          const i = (y * width + x) * 4;
          bgSamples.push([data[i], data[i + 1], data[i + 2]]);
        }
      }
    }
  }

  if (!bgSamples.length) {
    // Fallback: sample image corners
    for (const [x, y] of [[2,2],[width-3,2],[2,height-3],[width-3,height-3]]) {
      const i = (y * width + x) * 4;
      bgSamples.push([data[i], data[i + 1], data[i + 2]]);
    }
  }

  // Cluster into dark and light checker colors (k=2 by median split on brightness)
  bgSamples.sort((a, b) => (a[0]+a[1]+a[2]) - (b[0]+b[1]+b[2]));
  const half     = Math.floor(bgSamples.length / 2);
  const avg      = arr => arr.reduce((s, c) => [s[0]+c[0], s[1]+c[1], s[2]+c[2]], [0,0,0])
                            .map(v => Math.round(v / arr.length));
  const darkColor  = avg(bgSamples.slice(0, half));
  const lightColor = avg(bgSamples.slice(half));

  // Use a tight tolerance to avoid clipping light character pixels
  const checkerGap = Math.max(
    Math.abs(darkColor[0] - lightColor[0]),
    Math.abs(darkColor[1] - lightColor[1]),
    Math.abs(darkColor[2] - lightColor[2])
  );
  const tolerance = Math.min(Math.max(Math.round(checkerGap * 0.55), 12), 22);

  console.log(
    `  bg_dark=(${darkColor}) bg_light=(${lightColor}) gap=${checkerGap} tolerance=${tolerance}`
  );

  // Remove pixels matching either background color
  const n = width * height;
  for (let pos = 0; pos < n; pos++) {
    const idx = pos * 4;
    if (data[idx + 3] === 0) continue;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    const dDark  = Math.max(Math.abs(r-darkColor[0]),  Math.abs(g-darkColor[1]),  Math.abs(b-darkColor[2]));
    const dLight = Math.max(Math.abs(r-lightColor[0]), Math.abs(g-lightColor[1]), Math.abs(b-lightColor[2]));
    if (dDark <= tolerance || dLight <= tolerance) {
      data[idx + 3] = 0;
    }
  }
}

// ─── Bilinear resize ──────────────────────────────────────────────────────────

/**
 * Copy a src region (sx,sy,sw,sh) from srcPng into dstData at (dx,dy,dw,dh).
 * Uses bilinear interpolation for downscaling.
 */
function blitResized(srcPng, sx, sy, sw, sh, dstData, dstW, dx, dy, dw, dh) {
  const { width: srcW, data: srcData } = srcPng;

  for (let dpy = 0; dpy < dh; dpy++) {
    for (let dpx = 0; dpx < dw; dpx++) {
      // Map destination pixel to source space
      const srcFX = sx + (dpx + 0.5) * (sw / dw) - 0.5;
      const srcFY = sy + (dpy + 0.5) * (sh / dh) - 0.5;
      const x0 = Math.max(0, Math.floor(srcFX));
      const y0 = Math.max(0, Math.floor(srcFY));
      const x1 = Math.min(srcPng.width - 1, x0 + 1);
      const y1 = Math.min(srcPng.height - 1, y0 + 1);
      const fx = srcFX - x0;
      const fy = srcFY - y0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const dstIdx = ((dy + dpy) * dstW + (dx + dpx)) * 4;

      for (let c = 0; c < 4; c++) {
        const top    = srcData[i00 + c] * (1 - fx) + srcData[i10 + c] * fx;
        const bottom = srcData[i01 + c] * (1 - fx) + srcData[i11 + c] * fx;
        dstData[dstIdx + c] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const atlasBuf = Buffer.alloc(ATLAS_W * ATLAS_H * 4, 0); // start fully transparent

  for (let vi = 0; vi < CHARACTERS.length; vi++) {
    const { name, file } = CHARACTERS[vi];
    const srcPath = path.join(SRC_DIR, file);
    console.log(`\nProcessing ${file}...`);

    const raw = fs.readFileSync(srcPath);
    const srcPng = PNG.sync.read(raw);
    const { width: srcW, height: srcH, data } = srcPng;

    const frameW = Math.floor(srcW / SRC_COLS);
    const frameH = Math.floor(srcH / SRC_ROWS);
    console.log(`  Source: ${srcW}×${srcH}, frame: ${frameW}×${frameH}`);

    // Check if image already has real transparency (corner alpha = 0)
    const cornerAlpha = data[3];
    if (cornerAlpha === 0) {
      console.log('  Already transparent — skipping background removal');
    } else {
      removeBackground(srcPng);
    }

    // Copy each frame into the atlas (resized to OUT_FRAME×OUT_FRAME)
    for (let row = 0; row < SRC_ROWS; row++) {
      for (let col = 0; col < SRC_COLS; col++) {
        const sx = col * frameW;
        const sy = row * frameH;

        const atlasRow = vi * OUT_ROWS + row;
        const dx = col * OUT_FRAME;
        const dy = atlasRow * OUT_FRAME;

        blitResized(srcPng, sx, sy, frameW, frameH, atlasBuf, ATLAS_W, dx, dy, OUT_FRAME, OUT_FRAME);
      }
    }

    console.log(`  ✓ ${name} placed at rows ${vi * OUT_ROWS}–${vi * OUT_ROWS + OUT_ROWS - 1}`);
  }

  // Write atlas
  const atlasPng = new PNG({ width: ATLAS_W, height: ATLAS_H, filterType: -1 });
  atlasBuf.copy(atlasPng.data);
  const out = PNG.sync.write(atlasPng);
  fs.writeFileSync(OUT, out);

  console.log(`\n✓ Atlas written: ${OUT} (${ATLAS_W}×${ATLAS_H})`);
  console.log(`  ${CHARACTERS.length} characters × ${OUT_ROWS} rows × ${OUT_FRAME}px = ${ATLAS_H}px tall`);
  console.log('\nCharacter variants:');
  CHARACTERS.forEach(({ name }, i) => console.log(`  ${i}: ${name} (atlas rows ${i * OUT_ROWS}–${i * OUT_ROWS + OUT_ROWS - 1})`));
}

main().catch(err => { console.error(err); process.exit(1); });
