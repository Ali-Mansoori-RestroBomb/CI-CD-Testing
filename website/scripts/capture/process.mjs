/**
 * Crops, resizes and encodes raw captures into the committed WebP frames.
 *
 * The 60KB budget is enforced by exiting non-zero, not by warning. A warning
 * in a script nobody reads is the same as no budget — Wave 1's LCP went
 * unmeasured for exactly that reason.
 *
 * Frames are never recoloured or tinted to match the dark page. A darkened
 * screenshot is no longer a screenshot of the product; the frame's border
 * and shadow do the visual reconciliation instead.
 */
import sharp from 'sharp';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHOTS } from './shots.js';

const RAW = new URL('raw/', import.meta.url).pathname;
const OUT = new URL('../../public/frames/', import.meta.url).pathname;
const MAX_BYTES = 60 * 1024;

let sha;
try {
  sha = readFileSync(join(RAW, 'sha.txt'), 'utf8').trim();
} catch {
  console.error('process: no raw captures found — run `npm run capture` first');
  process.exit(1);
}

// Measured during capture; fractions of the frame, so they survive resizing.
let hotspots = {};
try {
  hotspots = JSON.parse(readFileSync(join(RAW, 'hotspots.json'), 'utf8'));
} catch {
  // A sequence without tap indicators is valid — just no hotspots to attach.
}

const frames = {};
const over = [];

// Quality ladder rather than one fixed setting. Frames of flat UI sail under
// budget at 82; the same frame with dish photos in it does not, and shrinking
// every frame to rescue one would blur the other four. So each frame gets the
// highest quality that fits, and the number it landed on is recorded — a frame
// that quietly drops to 60 is telling you its clip is too busy.
const QUALITY_LADDER = [82, 76, 70, 64, 58];

for (const shot of SHOTS) {
  const dest = join(OUT, `${shot.id}.webp`);
  mkdirSync(dirname(dest), { recursive: true });

  let info;
  let bytes = Infinity;
  let quality;
  for (const q of QUALITY_LADDER) {
    info = await sharp(join(RAW, `${shot.id}.png`))
      .resize({ width: shot.width, withoutEnlargement: true })
      .webp({ quality: q })
      .toFile(dest);
    bytes = statSync(dest).size;
    quality = q;
    if (bytes <= MAX_BYTES) break;
  }

  if (bytes > MAX_BYTES) over.push(`${shot.id}: ${Math.round(bytes / 1024)}KB even at q${quality}`);

  frames[shot.id] = {
    src: `/frames/${shot.id}.webp`,
    width: info.width,
    height: info.height,
    bytes,
    quality,
    alt: shot.alt,
    caption: shot.caption,
    ...(hotspots[shot.id] ? { hotspot: hotspots[shot.id] } : {}),
  };
  console.log(`${shot.id} — ${info.width}x${info.height}, ${Math.round(bytes / 1024)}KB @ q${quality}`);
}

writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify({ capturedFromSha: sha, frames }, null, 2)}\n`);

if (over.length) {
  console.error(`\nover the ${MAX_BYTES / 1024}KB budget:\n  ${over.join('\n  ')}`);
  console.error('lower `width` in shots.js or tighten the clip region, then re-run.');
  process.exit(1);
}

const total = Object.values(frames).reduce((n, f) => n + f.bytes, 0);
console.log(`\n${Object.keys(frames).length} frames, ${Math.round(total / 1024)}KB total, from ${sha.slice(0, 8)}`);
