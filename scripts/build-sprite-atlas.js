#!/usr/bin/env node
/**
 * Builds media/sprite.png — a 192x288 sprite atlas combining 3 characters × 3 animations.
 *
 * Atlas layout (each frame is 32x32, 6 columns max):
 *   Row 0 (y=0):   Pink  Walk  — 6 frames
 *   Row 1 (y=32):  Pink  Idle  — 4 frames (columns 4-5 transparent)
 *   Row 2 (y=64):  Pink  Run   — 6 frames
 *   Row 3 (y=96):  Owlet Walk  — 6 frames
 *   Row 4 (y=128): Owlet Idle  — 4 frames
 *   Row 5 (y=160): Owlet Run   — 6 frames
 *   Row 6 (y=192): Dude  Walk  — 6 frames
 *   Row 7 (y=224): Dude  Idle  — 4 frames
 *   Row 8 (y=256): Dude  Run   — 6 frames
 */

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const BASE = path.join(__dirname, '..', 'media', 'sprite-animations', 'sprite-animation-1');
const OUT  = path.join(__dirname, '..', 'media', 'sprite.png');

const FRAME_W = 32;
const FRAME_H = 32;
const COLS    = 6;
const ROWS    = 9;
const ATLAS_W = FRAME_W * COLS; // 192
const ATLAS_H = FRAME_H * ROWS; // 288

const STRIPS = [
  { dir: '1 Pink_Monster',  file: 'Pink_Monster_Walk_6.png'  },
  { dir: '1 Pink_Monster',  file: 'Pink_Monster_Idle_4.png'  },
  { dir: '1 Pink_Monster',  file: 'Pink_Monster_Run_6.png'   },
  { dir: '2 Owlet_Monster', file: 'Owlet_Monster_Walk_6.png' },
  { dir: '2 Owlet_Monster', file: 'Owlet_Monster_Idle_4.png' },
  { dir: '2 Owlet_Monster', file: 'Owlet_Monster_Run_6.png'  },
  { dir: '3 Dude_Monster',  file: 'Dude_Monster_Walk_6.png'  },
  { dir: '3 Dude_Monster',  file: 'Dude_Monster_Idle_4.png'  },
  { dir: '3 Dude_Monster',  file: 'Dude_Monster_Run_6.png'   },
];

function readPng(filePath) {
  return new Promise((resolve, reject) => {
    const data = fs.readFileSync(filePath);
    const png = new PNG();
    png.parse(data, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

async function main() {
  const atlas = new PNG({ width: ATLAS_W, height: ATLAS_H, filterType: -1 });
  // Zero out (transparent)
  atlas.data.fill(0);

  for (let row = 0; row < ROWS; row++) {
    const { dir, file } = STRIPS[row];
    const filePath = path.join(BASE, dir, file);
    console.log(`Row ${row}: ${file}`);

    const strip = await readPng(filePath);
    const stripFrames = Math.round(strip.width / FRAME_W);

    for (let frameCol = 0; frameCol < stripFrames; frameCol++) {
      for (let py = 0; py < FRAME_H; py++) {
        for (let px = 0; px < FRAME_W; px++) {
          const srcX = frameCol * FRAME_W + px;
          const srcY = py;
          const dstX = frameCol * FRAME_W + px;
          const dstY = row * FRAME_H + py;

          const srcIdx = (srcY * strip.width + srcX) * 4;
          const dstIdx = (dstY * ATLAS_W + dstX) * 4;

          atlas.data[dstIdx + 0] = strip.data[srcIdx + 0]; // R
          atlas.data[dstIdx + 1] = strip.data[srcIdx + 1]; // G
          atlas.data[dstIdx + 2] = strip.data[srcIdx + 2]; // B
          atlas.data[dstIdx + 3] = strip.data[srcIdx + 3]; // A
        }
      }
    }
  }

  const buf = PNG.sync.write(atlas);
  fs.writeFileSync(OUT, buf);
  console.log(`\nWrote ${OUT} (${ATLAS_W}x${ATLAS_H})`);
}

main().catch(err => { console.error(err); process.exit(1); });
