/**
 * Follow-ups to #18/#19 found on a real device.
 *
 * 1. The three-dot menu opened but was overlapped by the NEXT category section and
 *    flickered on hover. Unclipping the card was necessary but not sufficient: the
 *    card carries `motion-safe:hover:-translate-y-0.5`, and a transform creates a
 *    NEW STACKING CONTEXT — so the dropdown's z-20 was confined inside the card and
 *    later siblings painted over it. The hover transform also shifted the card
 *    while the menu was open, which is what read as flicker.
 *
 * 2. The drawer's Save/Cancel row was hidden behind the mobile bottom nav. Both
 *    were z-40, so with equal stacking the nav — later in the DOM — won.
 *
 * Source-text assertions again: jsdom has no layout, no stacking contexts and no
 * paint order, so a render test cannot see either of these.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const card = readFileSync(resolve(root, 'src/components/menu/MenuItemCard.jsx'), 'utf8');
const drawer = readFileSync(resolve(root, 'src/components/menu/MenuItemDrawer.jsx'), 'utf8');
const nav = readFileSync(resolve(root, 'src/components/mobile/MobileBottomNav.jsx'), 'utf8');

describe('open dropdown lifts its card above later siblings', () => {
  it('raises the card while the menu is open', () => {
    expect(card).toMatch(/menuOpen \? '[^']*z-30/);
  });

  it('suppresses the hover transform while the menu is open', () => {
    // A transform makes a new stacking context and shifts the card under the
    // cursor — the flicker. It is only applied when the menu is closed.
    const cls = card.match(/className=\{`group flex cursor-pointer flex-col[^`]*`\}/)?.[0] || '';
    expect(cls).not.toMatch(/^[^$]*motion-safe:hover:-translate-y-0\.5/);
    expect(card).toMatch(/menuOpen[^]*?motion-safe:hover:-translate-y-0\.5/);
  });
});

describe('menu drawer sits above the mobile bottom nav', () => {
  it('the bottom nav is z-40', () => {
    expect(nav).toMatch(/fixed inset-x-0 bottom-0 z-40/);
  });

  it('the drawer is stacked ABOVE it, not equal to it', () => {
    const rootZ = drawer.match(/className="fixed inset-0 z-\[?(\d+)\]?"/);
    expect(rootZ, 'drawer root class not found').not.toBeNull();
    expect(Number(rootZ[1])).toBeGreaterThan(40);
  });

  it('still sizes to the dynamic viewport (the original #18 fix)', () => {
    const panel = drawer.match(/className="absolute inset-y-0 right-0[^"]*"/)?.[0] || '';
    expect(panel).toMatch(/h-\[100dvh\]/);
  });
});
