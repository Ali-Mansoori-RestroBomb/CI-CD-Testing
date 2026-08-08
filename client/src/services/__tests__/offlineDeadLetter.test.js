import { describe, it, expect } from 'vitest';
import { MAX_ATTEMPTS, isDeadLettered } from '../offlineOutbox.js';

/**
 * The rule that broke a spot map: a queued op shaped the grid for ever.
 *
 * These pin the decision logic. `markOpFailed` itself needs IndexedDB, so the
 * transition it computes is reproduced here exactly — attempts, terminal flag,
 * and the resulting dead-letter — and the spot-map overlay rules that consume it.
 */
const nextState = (op, { terminal = false } = {}) => {
  const attempts = (Number(op.attempts) || 0) + 1;
  return { ...op, attempts, deadLettered: terminal === true || attempts >= MAX_ATTEMPTS };
};

describe('giving up on an op', () => {
  it('dead-letters immediately when the server says the failure is terminal', () => {
    // "No open session for this table" can never succeed. Retrying it was what
    // kept a spot frozen indefinitely.
    const op = { clientOpId: 'a', opType: 'bill_done', tableId: 't1' };
    const after = nextState(op, { terminal: true });
    expect(after.attempts).toBe(1);
    expect(isDeadLettered(after)).toBe(true);
  });

  it('keeps retrying a transient failure until the attempt cap', () => {
    let op = { clientOpId: 'b', opType: 'create_order' };
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      op = nextState(op);
      expect(isDeadLettered(op)).toBe(false);
    }
    op = nextState(op);
    expect(op.attempts).toBe(MAX_ATTEMPTS);
    expect(isDeadLettered(op)).toBe(true);
  });

  it('never treats a fresh op as dead', () => {
    expect(isDeadLettered({ clientOpId: 'c', opType: 'create_order' })).toBe(false);
    expect(isDeadLettered(undefined)).toBe(false);
  });
});

/**
 * The overlay rules, copied from withOfflineOrders. A bill_done blanks a tile to
 * Free with a zero total, so it is only trusted while it has never failed. A
 * create_order ADDS to the tile, so it survives a transient failure and is only
 * dropped once dead-lettered.
 */
const overlay = (ops) => {
  const settled = new Set();
  const added = new Set();
  for (const op of ops) {
    if (op.deadLettered) continue;
    if (op.opType === 'bill_done' && op.tableId) {
      if (!Number(op.attempts)) settled.add(String(op.tableId));
    } else if (op.opType === 'create_order' && op.payload?.tableId) {
      added.add(String(op.payload.tableId));
    }
  }
  return { settled, added };
};

describe('spot grid overlay', () => {
  it('frees a spot for a bill_done that has not failed yet', () => {
    const { settled } = overlay([{ opType: 'bill_done', tableId: 't1' }]);
    expect(settled.has('t1')).toBe(true);
  });

  it('STOPS freeing it the moment that op has failed once', () => {
    // The exact regression: KEBABJI spot 69 and K-Town spot 1 showed Free with a
    // zero total no matter what the server returned, because this override had
    // no failure condition at all.
    const { settled } = overlay([{ opType: 'bill_done', tableId: 't1', attempts: 1 }]);
    expect(settled.has('t1')).toBe(false);
  });

  it('ignores a dead-lettered bill_done entirely', () => {
    const { settled } = overlay([{ opType: 'bill_done', tableId: 't1', attempts: 4, deadLettered: true }]);
    expect(settled.has('t1')).toBe(false);
  });

  it('keeps an offline punch visible through a transient failure', () => {
    // Additive overlay — hiding a punched order on one failed sync would be worse
    // than showing it.
    const { added } = overlay([{ opType: 'create_order', attempts: 1, payload: { tableId: 't2' } }]);
    expect(added.has('t2')).toBe(true);
  });

  it('drops an offline punch once we have given up on it', () => {
    const { added } = overlay([{ opType: 'create_order', deadLettered: true, payload: { tableId: 't2' } }]);
    expect(added.has('t2')).toBe(false);
  });

  it('a poisoned spot recovers without deleting the spot', () => {
    // What staff had to do instead: delete the spot and create a new one.
    const poisoned = { opType: 'bill_done', tableId: 't1' };
    expect(overlay([poisoned]).settled.has('t1')).toBe(true);
    const afterFailure = nextState(poisoned, { terminal: true });
    expect(overlay([afterFailure]).settled.has('t1')).toBe(false);
  });
});
