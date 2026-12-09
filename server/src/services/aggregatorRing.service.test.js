import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRingService } from './aggregatorRing.service.js';

function fakeTimers() {
  let now = 0;
  const scheduled = [];
  const setT = (fn, ms) => {
    const handle = { fn, at: now + ms, cleared: false };
    scheduled.push(handle);
    return handle;
  };
  const clearT = (h) => { if (h) h.cleared = true; };
  const advance = async (ms) => {
    now += ms;
    const due = scheduled.filter((h) => !h.cleared && h.at <= now).sort((a, b) => a.at - b.at);
    for (const h of due) {
      h.cleared = true;
      await h.fn();
    }
  };
  return { setT, clearT, advance, now: () => now };
}

describe('aggregatorRing.service', () => {
  it('emits ticks at 30s intervals and stops on cancel', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const onTimeout = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout,
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order1', 'rest1');
    assert.equal(emit.mock.callCount(), 1); // initial tick

    await t.advance(30_000);
    assert.equal(emit.mock.callCount(), 2);
    await t.advance(30_000);
    assert.equal(emit.mock.callCount(), 3);

    ring.cancel('order1', 'accepted');
    await t.advance(60_000);
    assert.equal(emit.mock.callCount(), 3); // no more ticks after cancel
    assert.equal(onTimeout.mock.callCount(), 0);
  });

  it('auto-cancels at hard cap with timeout reason', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const onTimeout = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout,
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order2', 'rest2');
    await t.advance(120_000);
    assert.equal(onTimeout.mock.callCount(), 1);
    assert.equal(onTimeout.mock.calls[0].arguments[0], 'order2');
  });

  it('is idempotent on double-cancel', async () => {
    const t = fakeTimers();
    const emit = mock.fn();
    const ring = createRingService({
      emit,
      onTimeout: mock.fn(),
      setTimeoutImpl: t.setT,
      clearTimeoutImpl: t.clearT,
      hardCapMs: 120_000,
      tickMs: 30_000,
    });
    ring.start('order3', 'rest3');
    ring.cancel('order3', 'accepted');
    ring.cancel('order3', 'accepted');
    assert.ok(true);
  });
});
