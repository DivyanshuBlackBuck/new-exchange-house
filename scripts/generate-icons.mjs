// Generates the app icon / adaptive icon / splash PNGs from the brand armchair drawing.
// Pure Node (no image libraries): anti-aliased rounded rectangles + zlib PNG encoding.
// Run: node scripts/generate-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// Brand palette (src/theme/colors.ts): primary navy, accent teal, white.
const WALNUT = [0x17, 0x3b, 0x70, 255];
const GOLD = [0x27, 0xb8, 0xb0, 255];
const IVORY = [0xff, 0xff, 0xff, 255];
const WHITE = [255, 255, 255, 255];

// Armchair in a 108×108 adaptive-icon viewport (same as the Phase-1 vector drawable).
const chair = (gold, seat) => [
  { x: 38, y: 36, w: 32, h: 18, r: 4, c: gold }, // backrest
  { x: 30, y: 50, w: 8, h: 18, r: 2, c: gold }, // left arm
  { x: 70, y: 50, w: 8, h: 18, r: 2, c: gold }, // right arm
  { x: 38, y: 56, w: 32, h: 10, r: 1, c: seat }, // seat
  { x: 32, y: 68, w: 4, h: 6, r: 1, c: gold }, // legs
  { x: 72, y: 68, w: 4, h: 6, r: 1, c: gold },
];

function inRoundRect(px, py, s) {
  const cx = Math.min(Math.max(px, s.x + s.r), s.x + s.w - s.r);
  const cy = Math.min(Math.max(py, s.y + s.r), s.y + s.h - s.r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= s.r * s.r && px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h;
}

/** Renders shapes (viewport units) into an RGBA buffer of `size` px with 4×4 supersampling. */
function render(size, { background = null, shapes, viewport = 108, inset = 0, cornerRadius = 0 }) {
  const px = new Uint8ClampedArray(size * size * 4);
  const scale = (viewport - inset * 2) / size;
  const N = 4;
  const bgShape = cornerRadius ? { x: 0, y: 0, w: size, h: size, r: cornerRadius } : null;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const fx = x + (sx + 0.5) / N, fy = y + (sy + 0.5) / N;
          let col = null;
          if (background && (!bgShape || inRoundRect(fx, fy, bgShape))) col = background;
          const vx = inset + fx * scale, vy = inset + fy * scale;
          for (const s of shapes) if (inRoundRect(vx, vy, s)) col = s.c;
          if (col && (!bgShape || inRoundRect(fx, fy, bgShape))) {
            const a = col[3] / 255;
            acc[0] += col[0] * a; acc[1] += col[1] * a; acc[2] += col[2] * a; acc[3] += a;
          }
        }
      }
      const i = (y * size + x) * 4, n = N * N;
      const alpha = acc[3] / n;
      px[i] = alpha ? acc[0] / acc[3] : 0;
      px[i + 1] = alpha ? acc[1] / acc[3] : 0;
      px[i + 2] = alpha ? acc[2] / acc[3] : 0;
      px[i + 3] = Math.round(alpha * 255);
    }
  }
  return px;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const out = (file, size, opts) => { writeFileSync(file, png(size, render(size, opts))); console.log(file, size); };

// Chair occupies the middle of the viewport; crop a little for the full-bleed launcher icon.
out('assets/icon.png', 1024, { background: WALNUT, shapes: chair(GOLD, IVORY), viewport: 108, inset: 14 });
out('assets/android-icon-background.png', 512, { background: WALNUT, shapes: [] });
out('assets/android-icon-foreground.png', 512, { shapes: chair(GOLD, IVORY) });
out('assets/android-icon-monochrome.png', 432, { shapes: chair(WHITE, WHITE) });
out('assets/splash-icon.png', 512, { background: WALNUT, shapes: chair(GOLD, IVORY), viewport: 108, inset: 14, cornerRadius: 110 });
out('assets/favicon.png', 48, { background: WALNUT, shapes: chair(GOLD, IVORY), viewport: 108, inset: 14 });
