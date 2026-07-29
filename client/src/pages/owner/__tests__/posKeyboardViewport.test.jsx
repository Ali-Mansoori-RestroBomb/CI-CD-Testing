/**
 * Guard: the POS must stay usable while an on-screen keyboard is open.
 *
 * Android Chrome defaults to `interactive-widget=resizes-visual`: the soft keyboard
 * shrinks only the VISUAL viewport, so a `h-screen` page keeps its full pre-keyboard
 * height and a `fixed bottom-0` bar stays pinned behind the keyboard — the customer
 * name/phone row ends up under it and the cart bar is unreachable.
 *
 * `dvh` alone does not help: with resizes-visual the dynamic viewport does not change
 * either. Only the viewport meta makes the layout viewport track the keyboard.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

describe('POS keyboard viewport', () => {
  it('declares interactive-widget=resizes-content so the keyboard shrinks the layout viewport', () => {
    const html = read('index.html');
    const meta = html.match(/<meta\s+name="viewport"[^>]*>/i)?.[0] || '';
    expect(meta).toMatch(/interactive-widget\s*=\s*resizes-content/);
  });

  it('sizes the Fast POS page to the dynamic viewport, not the largest one', () => {
    const src = read('src/pages/owner/QsrPosPage.jsx');
    // the page shell — the element that owns the full-height column layout
    const shell = src.match(/<div className="flex h-\[100dvh\] flex-col bg-gray-50">/);
    expect(shell, 'QsrPosPage shell should use h-[100dvh], not h-screen').toBeTruthy();
  });
});
