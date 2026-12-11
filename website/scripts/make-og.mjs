/**
 * Rasterises the primary logo onto a 1200x630 OG card.
 * Run manually after a brand change: `npm run og`. The PNG is committed so
 * deploys never depend on sharp.
 *
 * public/rb-logo.svg's tagline ("YOUR RESTAURANT, THINKING AHEAD") is a live
 * <text>/<tspan> element set in a custom font (Riope) with hand-tuned
 * per-character x-offsets. That font isn't installed where librsvg
 * rasterises (here, or on most deploy hosts), so the fallback font's
 * different glyph widths break the offsets and garble the tagline. The
 * monogram and "restrobomb" wordmark are vector paths, unaffected. Fix:
 * strip the <text> element and crop to just the monogram+wordmark via an
 * in-memory viewBox override — public/rb-logo.svg on disk is untouched.
 * The crop box (267 378 546 281 in the source's 1080x1080 space) was
 * derived by rendering the text-stripped SVG and running sharp's trim() to
 * find the actual painted bounding box (506x241 at 287,398), then padding
 * 20px on every side — not eyeballed.
 */
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const W = 1200, H = 630, LOGO_W = 740;
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

const rawSvg = readFileSync('public/rb-logo.svg', 'utf8');
const svgNoTagline = rawSvg
  .replace(/<text[\s\S]*?<\/text>/, '')
  .replace('viewBox="0 0 1080 1080"', 'viewBox="267 378 546 281"');

const logo = await sharp(Buffer.from(svgNoTagline))
  .resize({ width: LOGO_W, fit: 'contain', background: TRANSPARENT })
  .png()
  .toBuffer();
const logoMeta = await sharp(logo).metadata();

await sharp({
  create: { width: W, height: H, channels: 4, background: { r: 17, g: 17, b: 17, alpha: 1 } },
})
  .composite([{
    input: logo,
    top: Math.round((H - logoMeta.height) / 2),
    left: Math.round((W - logoMeta.width) / 2),
  }])
  .png()
  .toFile('public/og.png');

console.log('wrote public/og.png');
