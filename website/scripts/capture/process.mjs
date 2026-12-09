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
import { mkdirSync, readFileSync, writeFileSync, statSync, existsSync, rmSync } from 'node:fs';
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

// Capture can re-take one sequence, so processing starts from whatever the
// manifest already knows and replaces only what has a fresh raw PNG. Rewriting
// from scratch would drop every frame the run didn't take.
const manifestPath = join(OUT, 'manifest.json');
const frames = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).frames : {};
const over = [];
let processed = 0;

// Merging means a shot that gets renamed or dropped would otherwise linger in
// the manifest forever, and FrameSequence would keep rendering it — a deleted
// step still showing up in the sequence it was deleted from.
const declared = new Set(SHOTS.map((s) => s.id));
for (const id of Object.keys(frames)) {
  if (declared.has(id)) continue;
  delete frames[id];
  const orphan = join(OUT, `${id}.webp`);
  if (existsSync(orphan)) rmSync(orphan);
  console.log(`${id} — no longer declared, dropped`);
}

// Quality ladder rather than one fixed setting. Frames of flat UI sail under
// budget at 82; the same frame with dish photos in it does not, and shrinking
// every frame to rescue one would blur the other four. So each frame gets the
// highest quality that fits, and the number it landed on is recorded — a frame
// that quietly drops to 60 is telling you its clip is too busy.
const QUALITY_LADDER = [82, 76, 70, 64, 58];

for (const shot of SHOTS) {
  const src = join(RAW, `${shot.id}.png`);
  if (!existsSync(src)) {
    if (!frames[shot.id]) console.warn(`${shot.id} — no raw capture and not in the manifest; run \`npm run capture -- ${shot.id.split('/')[0]}\``);
    continue;
  }
  const dest = join(OUT, `${shot.id}.webp`);
  mkdirSync(dirname(dest), { recursive: true });

  let info;
  let bytes = Infinity;
  let quality;
  for (const q of QUALITY_LADDER) {
    info = await sharp(src)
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
    // Per frame, not just per run: sequences are re-taken one at a time, so a
    // single run-level SHA would claim freshness the older frames don't have.
    sha,
    alt: shot.alt,
    caption: shot.caption,
    ...(hotspots[shot.id] ? { hotspot: hotspots[shot.id] } : {}),
  };
  processed += 1;
  console.log(`${shot.id} — ${info.width}x${info.height}, ${Math.round(bytes / 1024)}KB @ q${quality}`);
}

writeFileSync(manifestPath, `${JSON.stringify({ capturedFromSha: sha, frames }, null, 2)}\n`);

if (over.length) {
  console.error(`\nover the ${MAX_BYTES / 1024}KB budget:\n  ${over.join('\n  ')}`);
  console.error('lower `width` in shots.js or tighten the clip region, then re-run.');
  process.exit(1);
}

const total = Object.values(frames).reduce((n, f) => n + f.bytes, 0);
console.log(`\n${processed} rebuilt, ${Object.keys(frames).length} frames in the manifest, ${Math.round(total / 1024)}KB total`);
