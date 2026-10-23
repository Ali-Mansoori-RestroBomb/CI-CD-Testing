import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { emitToBoards, setGuestWindowCloseHookForTest, setOrderPunchedHookForTest } from './rooms.js';

describe('F6 — order:new reaches the guest-window close hook', () => {
  const calls = [];
  const prevClose = setGuestWindowCloseHookForTest((io, rid, order) => { calls.push(['close', rid, order._id]); });
  const prevPunch = setOrderPunchedHookForTest((rid, order) => { calls.push(['punched', rid, order._id]); });
  after(() => { setGuestWindowCloseHookForTest(prevClose); setOrderPunchedHookForTest(prevPunch); });

  const io = { to: () => ({ emit: () => {} }) };

  it('runs on order:new, before the kitchen hook', () => {
    emitToBoards(io, 'r1', 'order:new', { _id: 'o1' });
    assert.deepEqual(calls, [['close', 'r1', 'o1'], ['punched', 'r1', 'o1']]);
  });

  it('not on other events', () => {
    calls.length = 0;
    emitToBoards(io, 'r1', 'order:updated', { _id: 'o1' });
    assert.deepEqual(calls, []);
  });

  it('a throwing close hook never breaks the punch announcement', () => {
    calls.length = 0;
    setGuestWindowCloseHookForTest(() => { throw new Error('boom'); });
    assert.doesNotThrow(() => emitToBoards(io, 'r1', 'order:new', { _id: 'o2' }));
    assert.deepEqual(calls, [['punched', 'r1', 'o2']]);
  });
});
