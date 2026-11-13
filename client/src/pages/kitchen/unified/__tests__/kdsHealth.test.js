import { describe, it, expect, vi, afterEach } from 'vitest';
import { boardTracker, takeLostPresses, startAlivePings } from '../kdsHealth.js';

afterEach(() => vi.useRealTimers());

describe('takeLostPresses', () => {
  it('returns lost presses by reason, then zeroes on the next call', () => {
    takeLostPresses();
    expect(takeLostPresses()).toEqual({ replaced: 0, moved: 0, cancel: 0 });
    boardTracker.down('a', 0, 0, 0);
    boardTracker.down('b', 0, 0, 1);        // a replaced
    boardTracker.up('c', 0, 0, 2);          // b moved
    boardTracker.down('d', 0, 0, 3);
    boardTracker.cancel('d', 4);            // d cancel
    boardTracker.down('e', 0, 0, 5);
    boardTracker.up('e', 100, 0, 6);        // e moved (past slop)
    expect(takeLostPresses()).toEqual({ replaced: 1, moved: 2, cancel: 1 });
    expect(boardTracker.lostCount()).toBe(0);
    expect(takeLostPresses()).toEqual({ replaced: 0, moved: 0, cancel: 0 });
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
