import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as tokens from '../mobile.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, rel), 'utf8');

describe('mobile density tokens', () => {
  it('exposes the touch + text-floor tokens', () => {
    expect(tokens.TOUCH_TARGET).toContain('44px');
    expect(tokens.TAP_ICON).toContain('h-11');
    expect(tokens.TEXT_FLOOR).toBe('text-xs');
  });
});

describe('new mobile shell keeps the text floor (no sub-12px interactive text)', () => {
  const shellFiles = [
    '../../components/mobile/MobileBottomNav.jsx',
    '../../components/mobile/MobileAppBar.jsx',
    '../../components/mobile/MobileSheet.jsx',
  ];
  it('uses no text-[9px]/[10px] classes', () => {
    for (const f of shellFiles) {
      const src = read(f);
      expect(src, `${f} must not use sub-11px text`).not.toMatch(/text-\[(9|10)px\]/);
    }
  });
});
