import { describe, it, expect } from 'vitest';
import { boardTracker, takeLostPresses } from '../kdsHealth.js';

describe('takeLostPresses', () => {
  it('returns the lost count, then 0 on the next call', () => {
    boardTracker.resetLost();
    expect(takeLostPresses()).toBe(0);
    const orig = boardTracker.lostCount;
    boardTracker.lostCount = () => 4;
    try {
      expect(takeLostPresses()).toBe(4);
    } finally {
      boardTracker.lostCount = orig;
    }
    expect(takeLostPresses()).toBe(0);
  });
});
