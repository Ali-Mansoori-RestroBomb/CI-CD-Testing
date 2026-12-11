import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { emitToBoards, setOrderPunchedHookForTest } from './rooms.js';

const io = { to: () => ({ emit: () => {} }) };

describe('emitToBoards → Chotu new-ticket hook', () => {
  let prev;
  afterEach(() => { if (prev) setOrderPunchedHookForTest(prev); prev = null; });

  it('every order:new reaches the voice hook, whichever controller sent it', () => {
    const seen = [];
    prev = setOrderPunchedHookForTest((rid, order) => seen.push([rid, order._id]));
    emitToBoards(io, 'r1', 'order:new', { _id: 'o1' });
    assert.deepEqual(seen, [['r1', 'o1']]);
  });

  it('other events do not open kitchen questions', () => {
    const seen = [];
    prev = setOrderPunchedHookForTest(() => seen.push(1));
    emitToBoards(io, 'r1', 'order:updated', { _id: 'o1' });
    emitToBoards(io, 'r1', 'menu:stock_update', {});
    assert.equal(seen.length, 0);
  });

  it('no io means no emit and no hook', () => {
    const seen = [];
    prev = setOrderPunchedHookForTest(() => seen.push(1));
    emitToBoards(null, 'r1', 'order:new', { _id: 'o1' });
    assert.equal(seen.length, 0);
  });
});
