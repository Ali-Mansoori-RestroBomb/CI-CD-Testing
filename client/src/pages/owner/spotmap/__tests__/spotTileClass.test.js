import { describe, it, expect } from 'vitest';
import { spotTileView } from '../useSpotMapData.js';

const now = 1_000_000_000_000;
describe('spotTileView', () => {
  it('free tile: not occupied, not overdue', () => {
    const v = spotTileView({ status: 'free' }, { now });
    expect(v.occupied).toBe(false);
    expect(v.overdue).toBe(false);
    expect(v.color.label).toBe('Free');
  });
  it('making tile within time: occupied, not overdue', () => {
    const v = spotTileView({ status: 'received', sessionStartedAt: new Date(now - 5 * 60000).toISOString() }, { now, limitMin: 30, bufferMin: 5 });
    expect(v.occupied).toBe(true);
    expect(v.overdue).toBe(false);
    expect(v.color.label).toBe('Making');
  });
  it('making tile past limit: overdue', () => {
    const v = spotTileView({ status: 'preparing', sessionStartedAt: new Date(now - 90 * 60000).toISOString() }, { now, limitMin: 30, bufferMin: 5 });
    expect(v.occupied).toBe(true);
    expect(v.overdue).toBe(true);
  });
  it('occupied with no start time: not overdue, no startedAt', () => {
    const v = spotTileView({ status: 'ready' }, { now });
    expect(v.occupied).toBe(true);
    expect(v.startedAt).toBe(null);
    expect(v.overdue).toBe(false);
  });
});
