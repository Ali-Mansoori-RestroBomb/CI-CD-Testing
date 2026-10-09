import { describe, it, expect, vi, afterEach } from 'vitest';
import { boardTracker, takeLostPresses, startAlivePings } from '../kdsHealth.js';

afterEach(() => vi.useRealTimers());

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

describe('startAlivePings', () => {
  it('pings at once and every 5 s with state', () => {
    vi.useFakeTimers();
    const bridge = { alive: vi.fn() };
    const stop = startAlivePings({ bridge, state: () => ({ online: true }) });
    expect(bridge.alive).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(bridge.alive).toHaveBeenCalledTimes(3);
    expect(JSON.parse(bridge.alive.mock.calls[0][0]).online).toBe(true);
    stop();
    vi.advanceTimersByTime(10_000);
    expect(bridge.alive).toHaveBeenCalledTimes(3);
  });
  it('is a no-op without a bridge', () => {
    expect(() => startAlivePings({ bridge: undefined })()).not.toThrow();
  });
  it('a throwing bridge never breaks the board', () => {
    vi.useFakeTimers();
    const stop = startAlivePings({ bridge: { alive: () => { throw new Error('gone'); } } });
    vi.advanceTimersByTime(6000);
    stop();
  });
});
