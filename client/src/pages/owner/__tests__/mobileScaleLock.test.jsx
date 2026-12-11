/**
 * Guard: the app holds ONE scale on mobile (#26).
 *
 * The client reported "the mobile version zooms out unexpectedly; the display
 * should instead be locked to a fixed screen size". Two independent causes:
 *
 *  1. iOS Safari zooms the page IN whenever a focused input has a computed
 *     font-size below 16px, and does NOT zoom back out on blur. The app is then
 *     stuck at the wrong scale. This app styles 188 controls below 16px, so it
 *     fires constantly. `maximum-scale=1` suppresses the automatic zoom; iOS
 *     still honours a real pinch gesture, so no accessibility is lost.
 *
 *  2. Android Chrome persists a pinched zoom level per site — one accidental
 *     pinch and the app opens small forever after.
 *
 * These are one-line declarations that are easy to drop during an unrelated
 * edit and impossible to notice on a desktop browser, which is why they are
 * pinned here rather than left to review.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const viewportMeta = () =>
  read('index.html').match(/<meta\s+name="viewport"[^>]*>/i)?.[0] || '';

describe('mobile scale lock', () => {
  it('caps the scale at 1 so focusing a small input cannot zoom the app', () => {
    expect(viewportMeta()).toMatch(/maximum-scale\s*=\s*1(\.0)?\b/);
  });

  it('still starts at scale 1 and tracks the device width', () => {
    const meta = viewportMeta();
    expect(meta).toMatch(/width\s*=\s*device-width/);
    expect(meta).toMatch(/initial-scale\s*=\s*1(\.0)?\b/);
  });

  it('keeps the keyboard fix from #18 — the two live in the same tag', () => {
    expect(viewportMeta()).toMatch(/interactive-widget\s*=\s*resizes-content/);
  });

  it('does NOT set user-scalable=no — a pinch is a deliberate act, not a bug', () => {
    // Capping automatic zoom is the fix. Banning the gesture outright would
    // lock out anyone who needs to magnify a bill line, and iOS ignores it anyway.
    expect(viewportMeta()).not.toMatch(/user-scalable\s*=\s*(no|0)/);
  });

  it('pins text size so mobile browsers do not inflate a narrow column', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/-webkit-text-size-adjust:\s*100%/);
    expect(css).toMatch(/(?<!-webkit-)text-size-adjust:\s*100%/);
  });

  it('removes double-tap-to-zoom so a fast second tap punches, not zooms', () => {
    expect(read('src/index.css')).toMatch(/touch-action:\s*manipulation/);
  });
});
