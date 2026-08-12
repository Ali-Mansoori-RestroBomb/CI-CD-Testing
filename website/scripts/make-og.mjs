/**
 * Rasterises the primary logo onto a 1200x630 OG card.
 * Run manually after a brand change: `npm run og`. The PNG is committed so
 * deploys never depend on sharp.
 */
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const W = 1200, H = 630, LOGO = 520;

const logo = await sharp(readFileSync('public/rb-logo.svg'))
  .resize(LOGO, LOGO, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

await sharp({
  create: { width: W, height: H, channels: 4, background: { r: 17, g: 17, b: 17, alpha: 1 } },
})
  .composite([{ input: logo, top: Math.round((H - LOGO) / 2), left: Math.round((W - LOGO) / 2) }])
  .png()
  .toFile('public/og.png');

console.log('wrote public/og.png');
