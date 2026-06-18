import { describe, it, expect } from 'vitest';
import { statusColor } from '../useSpotMapData.js';

describe('statusColor', () => {
  it('free is green', () => { expect(statusColor('free').key).toBe('free'); expect(statusColor('free').label).toMatch(/free/i); });
  it('preparing maps to making (amber)', () => { expect(statusColor('preparing').label).toMatch(/making/i); });
  it('ready is blue', () => { expect(statusColor('ready').label).toMatch(/ready/i); });
  it('pending_bill maps to bill asked', () => { expect(statusColor('pending_bill').label).toMatch(/bill/i); });
  it('unknown falls back to free', () => { expect(statusColor('weird').key).toBe('free'); });
});
