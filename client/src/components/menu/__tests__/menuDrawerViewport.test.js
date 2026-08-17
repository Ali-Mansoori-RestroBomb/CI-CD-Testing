/**
 * #18 — "Menu Save button missing on the mobile version."
 *
 * The drawer panel was `absolute inset-y-0` inside a `fixed inset-0` root, which
 * sizes it to the LAYOUT viewport. On mobile the layout viewport extends behind
 * the browser's URL bar, so the panel is taller than the visible area and its
 * footer — the Save/Add buttons — sits off-screen. Editing a field opens the
 * keyboard, which makes it worse, and editing is the entire purpose of the drawer.
 *
 * Same class of bug, and same fix, as the POS keyboard issue already guarded by
 * posKeyboardViewport.test.jsx: size to the DYNAMIC viewport.
 *
 * Asserted against source text rather than a rendered box because jsdom has no
 * layout — it reports every element as 0x0, so a render test would pass whether
 * or not the button was reachable on a real phone.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const src = readFileSync(resolve(root, 'src/components/menu/MenuItemDrawer.jsx'), 'utf8');

describe('menu item drawer on mobile', () => {
  it('sizes the panel to the dynamic viewport so the footer stays on screen', () => {
    const panel = src.match(/className="absolute inset-y-0 right-0[^"]*"/)?.[0] || '';
    expect(panel, 'drawer panel class not found').not.toBe('');
    expect(panel).toMatch(/h-\[100dvh\]/);
  });

  it('keeps the panel a flex column with a scrollable body', () => {
    // The footer only stays visible if the body is the flexible part, not the panel.
    const panel = src.match(/className="absolute inset-y-0 right-0[^"]*"/)?.[0] || '';
    expect(panel).toMatch(/flex/);
    expect(panel).toMatch(/flex-col/);
    expect(src).toMatch(/min-h-0 flex-1 space-y-4 overflow-y-auto/);
  });

  it('pads the footer past the home indicator on notched phones', () => {
    // Without this the Save button sits under the iOS gesture bar.
    const footer = src.match(/className="flex gap-2 border-t border-gray-200 bg-white[^"]*"/)?.[0] || '';
    expect(footer, 'drawer footer class not found').not.toBe('');
    expect(footer).toMatch(/safe-area-inset-bottom/);
  });

  it('keeps the footer OUTSIDE the scrolling body so it cannot scroll away', () => {
    const bodyIdx = src.indexOf('min-h-0 flex-1 space-y-4 overflow-y-auto');
    const footerIdx = src.indexOf('flex gap-2 border-t border-gray-200 bg-white');
    expect(bodyIdx).toBeGreaterThan(-1);
    expect(footerIdx).toBeGreaterThan(bodyIdx);
  });
});
