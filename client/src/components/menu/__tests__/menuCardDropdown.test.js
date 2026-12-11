/**
 * #19 — "the three-dot options menu on item tiles is unresponsive".
 *
 * It was not unresponsive; it was invisible. The trigger sits in the card's BOTTOM
 * row and the dropdown opens downward (`absolute … mt-1`), while the card root
 * carried `overflow-hidden` for its rounded image corners. The menu therefore
 * rendered into a clipped region every single time. `z-20` cannot rescue it —
 * `overflow: hidden` clips regardless of stacking order.
 *
 * Fix: clip the IMAGE, not the whole card. The image wrapper already has its own
 * overflow-hidden, so it only needed the rounding moved onto it.
 *
 * Asserted against source text because jsdom performs no layout or clipping — a
 * render test would happily "find" a menu that is invisible on a real screen,
 * which is exactly how this shipped.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const src = readFileSync(resolve(root, 'src/components/menu/MenuItemCard.jsx'), 'utf8');

/** The outermost card element (role="button" wrapper). */
const cardClass = src.match(/className=\{`group flex cursor-pointer flex-col[^`]*`\}/)?.[0] || '';

describe('menu item card dropdown is not clipped', () => {
  it('the card root does NOT clip its overflow', () => {
    expect(cardClass, 'card root class not found').not.toBe('');
    expect(cardClass).not.toMatch(/overflow-hidden/);
  });

  it('the image wrapper still clips and rounds, so the card looks unchanged', () => {
    const img = src.match(/className="relative aspect-\[4\/3\] w-full[^"]*"/)?.[0] || '';
    expect(img, 'image wrapper not found').not.toBe('');
    expect(img).toMatch(/overflow-hidden/);
    expect(img).toMatch(/rounded-t/);
  });

  it('the dropdown is still positioned and stacked above the card', () => {
    const menu = src.match(/role="menu" className="[^"]*"/)?.[0] || '';
    expect(menu).toMatch(/absolute/);
    expect(menu).toMatch(/z-\d+/);
  });

  it('the trigger still toggles rather than only opening', () => {
    // A toggle that only opens leaves no way to dismiss by tapping the dots again.
    expect(src).toMatch(/setMenuOpen\(\(v\) => !v\)/);
  });
});
