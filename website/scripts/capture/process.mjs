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

for (const shot of SHOTS) {
  const dest = join(OUT, `${shot.id}.webp`);
  mkdirSync(dirname(dest), { recursive: true });

  const info = await sharp(join(RAW, `${shot.id}.png`))
    .resize({ width: shot.width, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(dest);

  const bytes = statSync(dest).size;
  if (bytes > MAX_BYTES) over.push(`${shot.id}: ${Math.round(bytes / 1024)}KB`);

  frames[shot.id] = {
    src: `/frames/${shot.id}.webp`,
    width: info.width,
    height: info.height,
    bytes,
    alt: shot.alt,
    caption: shot.caption,
    ...(hotspots[shot.id] ? { hotspot: hotspots[shot.id] } : {}),
  };
  console.log(`${shot.id} — ${info.width}x${info.height}, ${Math.round(bytes / 1024)}KB`);
}

writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify({ capturedFromSha: sha, frames }, null, 2)}\n`);

if (over.length) {
  console.error(`\nover the ${MAX_BYTES / 1024}KB budget:\n  ${over.join('\n  ')}`);
  console.error('lower `width` in shots.js or tighten the clip region, then re-run.');
  process.exit(1);
}

const total = Object.values(frames).reduce((n, f) => n + f.bytes, 0);
console.log(`\n${Object.keys(frames).length} frames, ${Math.round(total / 1024)}KB total, from ${sha.slice(0, 8)}`);
