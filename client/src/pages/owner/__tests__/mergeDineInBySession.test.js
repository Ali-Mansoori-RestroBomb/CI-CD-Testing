// mergeDineInBySession collapses dine-in rounds (one TableSession) into a single bill row.
// Cancelled/rejected rounds keep a stale total but no items — they must NOT inflate the
// bill's items/subtotal/total/discount (the #74 "Total ₹280 vs 1× ₹140 item" bug).
import { describe, it, expect } from 'vitest';
import { mergeDineInBySession, roundsToAdvance, mergeEditFlags, editSummary } from '../OrdersPage.jsx';

const dineIn = (o) => ({ orderType: 'dine_in', tableType: 'dine_in', ...o });

describe('mergeDineInBySession — active rounds only', () => {
  it('drops cancelled rounds: served round shown alone with its own (correct) total', () => {
    // The real ORD-1241 shape: cancelled empty round, served round, cancelled empty round.
    const orders = [
      dineIn({ _id: 'r1', orderNumber: 'ORD-1241', sessionId: 'S1', status: 'cancelled', subtotal: 140, total: 140, items: [], createdAt: '2026-07-10T10:00:00Z' }),
      dineIn({ _id: 'r2', orderNumber: 'ORD-1241-2', sessionId: 'S1', status: 'served', subtotal: 140, total: 140, items: [{ name: 'Veggie Momo', quantity: 1, price: 140 }], createdAt: '2026-07-10T10:05:00Z' }),
      dineIn({ _id: 'r3', orderNumber: 'ORD-1241-3', sessionId: 'S1', status: 'cancelled', subtotal: 140, total: 140, items: [], createdAt: '2026-07-10T10:10:00Z' }),
    ];
    const out = mergeDineInBySession(orders);
    expect(out).toHaveLength(1);
    const bill = out[0];
    expect(bill.total).toBe(140); // NOT 420 (was summing cancelled rounds)
    expect(bill.items).toHaveLength(1);
    expect(bill.items[0].name).toBe('Veggie Momo');
    expect(bill.orderNumber).toBe('ORD-1241-2'); // the served round shown directly
  });

  it('sums subtotal, total and discount across multiple ACTIVE rounds', () => {
    const orders = [
      dineIn({ _id: 'a1', orderNumber: 'ORD-9', sessionId: 'S2', status: 'served', subtotal: 140, total: 120, discountAmount: 20, items: [{ name: 'Momo', quantity: 1, price: 140 }], createdAt: '2026-07-10T11:00:00Z' }),
      dineIn({ _id: 'a2', orderNumber: 'ORD-9-2', sessionId: 'S2', status: 'served', subtotal: 100, total: 90, discountAmount: 10, items: [{ name: 'Chai', quantity: 1, price: 100 }], createdAt: '2026-07-10T11:05:00Z' }),
    ];
    const out = mergeDineInBySession(orders);
    expect(out).toHaveLength(1);
    const bill = out[0];
    expect(bill._isGroup).toBe(true);
    expect(bill._roundCount).toBe(2);
    expect(bill.items).toHaveLength(2);
    expect(bill.subtotal).toBe(240); // 140 + 100 (was: first round only)
    expect(bill.total).toBe(210); // 120 + 90
    expect(bill.discountAmount).toBe(30); // 20 + 10
  });

  it('leaves non-groupable (counter) orders untouched', () => {
    const orders = [
      { _id: 'c1', orderType: 'counter', tableType: 'counter', status: 'served', total: 200, items: [{ name: 'Combo', quantity: 1, price: 200 }] },
    ];
    const out = mergeDineInBySession(orders);
    expect(out).toHaveLength(1);
    expect(out[0]._id).toBe('c1');
    expect(out[0]._isGroup).toBeUndefined();
  });

  it('a fully-cancelled bill still renders (falls back to its rounds)', () => {
    const orders = [
      dineIn({ _id: 'd1', orderNumber: 'ORD-5', sessionId: 'S3', status: 'cancelled', subtotal: 90, total: 90, items: [], createdAt: '2026-07-10T12:00:00Z' }),
    ];
    const out = mergeDineInBySession(orders);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe('cancelled');
  });
});

describe('roundsToAdvance — BUG-024 (re-punched table stuck at received)', () => {
  const r = (id, status) => ({ _id: id, status });

  it('moves only the rounds behind the target', () => {
    const rounds = [r('a', 'preparing'), r('b', 'received')];
    expect(roundsToAdvance(rounds, 'preparing').map((x) => x._id)).toEqual(['b']);
    expect(roundsToAdvance(rounds, 'ready').map((x) => x._id)).toEqual(['a', 'b']);
  });

  it('never moves a round backwards', () => {
    const rounds = [r('a', 'ready'), r('b', 'received')];
    expect(roundsToAdvance(rounds, 'preparing').map((x) => x._id)).toEqual(['b']);
  });

  it('skips cancelled/rejected rounds and unknown targets', () => {
    const rounds = [r('a', 'cancelled'), r('b', 'received'), r('c', 'rejected')];
    expect(roundsToAdvance(rounds, 'served').map((x) => x._id)).toEqual(['b']);
    expect(roundsToAdvance(rounds, 'handled')).toEqual([]);
  });

  it('the merged row reads as the slowest round, so advancing it can now complete', () => {
    const merged = mergeDineInBySession([
      { _id: 'a', sessionId: 's', orderType: 'dine_in', status: 'preparing', total: 126, items: [], createdAt: '2026-10-01T10:00:00Z' },
      { _id: 'b', sessionId: 's', orderType: 'dine_in', status: 'received', total: 189, items: [], createdAt: '2026-10-01T10:05:00Z' },
    ])[0];
    expect(merged._isGroup).toBe(true);
    expect(merged.status).toBe('received');
    expect(roundsToAdvance(merged._rounds, 'preparing').map((x) => x._id)).toEqual(['b']);
  });
});

describe('Edited flag on the Orders list', () => {
  it('a merged table is edited if any round was — counts add, latest wins, kinds union', () => {
    const merged = mergeDineInBySession([
      { _id: 'a', sessionId: 's', orderType: 'dine_in', status: 'served', total: 100, items: [], createdAt: '2026-10-04T10:00:00Z',
        editCount: 1, editedAt: '2026-10-04T10:20:00Z', editKinds: ['item_removed'] },
      { _id: 'b', sessionId: 's', orderType: 'dine_in', status: 'served', total: 50, items: [], createdAt: '2026-10-04T10:05:00Z',
        editCount: 2, editedAt: '2026-10-04T11:00:00Z', editKinds: ['edited'] },
      { _id: 'c', sessionId: 's', orderType: 'dine_in', status: 'served', total: 70, items: [], createdAt: '2026-10-04T10:10:00Z' },
    ])[0];
    expect(merged.editCount).toBe(3);
    expect(merged.editedAt).toBe('2026-10-04T11:00:00Z');
    expect([...merged.editKinds].sort()).toEqual(['edited', 'item_removed']);
  });

  it('an unedited table carries no flag', () => {
    expect(mergeEditFlags([{ _id: 'a' }, { _id: 'b' }])).toEqual({});
  });

  it('tooltip text reads count, kinds and the last time', () => {
    const text = editSummary({ editCount: 2, editKinds: ['edited', 'item_removed'], editedAt: '2026-10-04T16:01:00Z' });
    expect(text).toMatch(/^Edited 2× · edited · items removed · last /);
    expect(editSummary({})).toBe('');
  });
});
