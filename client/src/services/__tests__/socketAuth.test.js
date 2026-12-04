// The live connection must survive its 15-minute token (La Tinns, Dec 2026: the
// new-order siren went silent after any Wi-Fi drop until someone reloaded).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { keepSocketAuthFresh } from '../socketAuth.js';

function fakeSocket() {
  const handlers = {};
  return {
    auth: { token: 'first' },
    connect: vi.fn(),
    on(e, fn) { (handlers[e] ||= []).push(fn); },
    off(e, fn) { handlers[e] = (handlers[e] || []).filter((h) => h !== fn); },
    fire(e, arg) { (handlers[e] || []).forEach((fn) => fn(arg)); },
    count(e) { return (handlers[e] || []).length; },
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('keepSocketAuthFresh', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('when the server refuses the socket, fetches a fresh token and reconnects', async () => {
    const s = fakeSocket();
    const fetchToken = vi.fn().mockResolvedValue('fresh');
    keepSocketAuthFresh(s, fetchToken);

    s.fire('disconnect', 'io server disconnect');
    expect(s.connect).not.toHaveBeenCalled(); // waits a moment first
    await vi.advanceTimersByTimeAsync(1000);

    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(s.auth).toEqual({ token: 'fresh' });
    expect(s.connect).toHaveBeenCalledTimes(1);
  });

  it('leaves every other disconnect to Socket.IO, which retries those itself', async () => {
    const s = fakeSocket();
    const fetchToken = vi.fn().mockResolvedValue('fresh');
    keepSocketAuthFresh(s, fetchToken);

    for (const why of ['transport close', 'ping timeout', 'transport error', 'io client disconnect']) {
      s.fire('disconnect', why);
    }
    await vi.advanceTimersByTimeAsync(60_000);

    expect(s.connect).not.toHaveBeenCalled();
  });

  it('backs off 1s, 2s, 4s ... up to 30s while refused, and starts again after a connect', async () => {
    const s = fakeSocket();
    keepSocketAuthFresh(s, vi.fn().mockResolvedValue('t'));
    const waitBeforeConnect = async () => {
      const before = s.connect.mock.calls.length;
      let ms = 0;
      while (s.connect.mock.calls.length === before) { await vi.advanceTimersByTimeAsync(500); ms += 500; }
      return ms;
    };

    const waits = [];
    for (let i = 0; i < 7; i += 1) {
      s.fire('disconnect', 'io server disconnect');
      waits.push(await waitBeforeConnect());
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    s.fire('connect');
    s.fire('disconnect', 'io server disconnect');
    expect(await waitBeforeConnect()).toBe(1000);
  });

  it('still reconnects when fetching the token fails (it backs off on the next refusal)', async () => {
    const s = fakeSocket();
    keepSocketAuthFresh(s, vi.fn().mockRejectedValue(new Error('offline')));
    s.fire('disconnect', 'io server disconnect');
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.connect).toHaveBeenCalledTimes(1);
    expect(s.auth).toEqual({ token: 'first' });
  });

  it('refreshes the token every 10 minutes, so an ordinary reconnect never carries an expired one', async () => {
    const s = fakeSocket();
    const fetchToken = vi.fn().mockResolvedValueOnce('t2').mockResolvedValueOnce('t3');
    keepSocketAuthFresh(s, fetchToken);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(s.auth).toEqual({ token: 't2' });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(s.auth).toEqual({ token: 't3' });
    expect(s.connect).not.toHaveBeenCalled();
  });

  it('stop() clears its timers and listeners, so nothing reconnects after unmount', async () => {
    const s = fakeSocket();
    const fetchToken = vi.fn().mockResolvedValue('fresh');
    const stop = keepSocketAuthFresh(s, fetchToken);

    s.fire('disconnect', 'io server disconnect');
    stop();
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    await flush();

    expect(s.connect).not.toHaveBeenCalled();
    expect(fetchToken).not.toHaveBeenCalled();
    expect(s.count('disconnect')).toBe(0);
    expect(s.count('connect')).toBe(0);
  });
});
