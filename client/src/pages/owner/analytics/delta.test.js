import { describe, it, expect } from 'vitest';
import { deltaPct } from './delta.js';

describe('deltaPct', () => {
  it('up', () => expect(deltaPct(112, 100)).toEqual({ pct: 12, dir: 'up' }));
  it('down', () => expect(deltaPct(97, 100)).toEqual({ pct: -3, dir: 'down' }));
  it('null when no previous', () => expect(deltaPct(50, 0)).toEqual({ pct: null, dir: 'flat' }));
});
