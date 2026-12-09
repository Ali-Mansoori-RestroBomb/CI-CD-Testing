// Turning outbox ops into rows the Orders list can render. The punch payload carries
// menuItemId/quantity/price but no name (the server stamps that from the menu), so
// name resolution against the cached menu is the whole point of this module.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { idbAllMock, idbGetMock } = vi.hoisted(() => ({ idbAllMock: vi.fn(), idbGetMock: vi.fn() }));
vi.mock('../offlineDb.js', () => ({
  idbAll: (...a) => idbAllMock(...a), idbGet: (...a) => idbGetMock(...a),
  idbSet: vi.fn(), idbDel: vi.fn(),
}));

import { menuNameIndex, opItems, opToOrder, queuedOrders } from '../offlineOrders.js';

const op = (over = {}) => ({
  clientOpId: 'op-1', opType: 'create_order', ref: 'A-3',
  clientTs: '2026-08-10T10:00:00.000Z',
  payload: { orderType: 'counter', isTakeaway: true, items: [{ menuItemId: 'm1', quantity: 2, price: 60 }] },
  ...over,
});

const MENU = [{ _id: 'm1', name: 'Masala Chai' }, { id: 'm2', name: 'Vada Pav' }];

beforeEach(() => {
  vi.clearAllMocks();
  idbGetMock.mockImplementation((store, key) =>
    Promise.resolve(store === 'cache' && String(key).includes('/menu/order-items') ? { data: MENU } : null));
});

describe('menuNameIndex', () => {
  it('reads both payload shapes the menu endpoint returns', () => {
    expect(menuNameIndex(MENU).m1).toBe('Masala Chai');
    expect(menuNameIndex({ items: MENU }).m1).toBe('Masala Chai');
  });

  it('accepts either id field, since the two shapes disagree', () => {
    expect(menuNameIndex(MENU).m2).toBe('Vada Pav');
  });

  it('survives a missing or malformed cache entry', () => {
    expect(menuNameIndex(null)).toEqual({});
    expect(menuNameIndex(undefined)).toEqual({});
  });
});

describe('opItems', () => {
  it('names the line from the cached menu', () => {
    expect(opItems(op(), { m1: 'Masala Chai' })[0].name).toBe('Masala Chai');
  });

  it('degrades to a placeholder rather than a blank row when the menu is cold', () => {
    expect(opItems(op(), {})[0].name).toBe('Item');
  });

  it('prefers a name the payload already carries', () => {
    const withName = op({ payload: { items: [{ menuItemId: 'm1', name: 'Cutting Chai', quantity: 1, price: 20 }] } });
    expect(opItems(withName, { m1: 'Masala Chai' })[0].name).toBe('Cutting Chai');
  });

  it('defaults a missing quantity to 1 instead of NaN-ing the total', () => {
    const noQty = op({ payload: { items: [{ menuItemId: 'm1', price: 60 }] } });
    expect(opItems(noQty, {})[0].quantity).toBe(1);
  });
});

describe('opToOrder', () => {
  it('carries the device reference — the slip says A-3, not a number', () => {
    expect(opToOrder(op(), {}).offlineRef).toBe('A-3');
  });

  it('claims NO order or token number — the server assigns those at replay', () => {
    // A device that minted its own numbers is what pushed one outlet's first customer of
    // the day to #201 and its ORD sequence to 6253 against 1,692 real orders.
    const o = opToOrder(op(), {});
    expect(o.orderNumber).toBeNull();
    expect(o.tokenNumber).toBeNull();
  });

  it('keys the row by the tmp id the optimistic punch already used', () => {
    expect(opToOrder(op(), {})._id).toBe('tmp-op-1');
  });

  it('totals the lines it holds', () => {
    expect(opToOrder(op(), {}).total).toBe(120);
  });

  it('infers dine-in from a tableId when the payload names no type', () => {
    expect(opToOrder(op({ payload: { tableId: 't1', items: [] } }), {}).orderType).toBe('dine_in');
  });

  it('marks payment paid only when the punch took money', () => {
    expect(opToOrder(op(), {}).payment.status).toBe('unpaid');
    const paid = op({ payload: { ...op().payload, paymentMethod: 'cash' } });
    expect(opToOrder(paid, {}).payment).toEqual({ status: 'paid', method: 'cash' });
  });

  it('flags the row as queued so the UI can say so', () => {
    expect(opToOrder(op(), {}).offlineQueued).toBe(true);
  });
});

describe('queuedOrders', () => {
  it('returns creates, named from the cached menu', async () => {
    idbAllMock.mockResolvedValue([op()]);
    const [o] = await queuedOrders('r1');
    expect(o.items[0].name).toBe('Masala Chai');
  });

  it('ignores ops that are not order creates', async () => {
    idbAllMock.mockResolvedValue([op({ opType: 'settle' }), op({ clientOpId: 'op-2', opType: 'bill_done' })]);
    expect(await queuedOrders('r1')).toEqual([]);
  });

  it('drops an op we have stopped retrying — it is never going to sync', async () => {
    idbAllMock.mockResolvedValue([op({ deadLettered: true })]);
    expect(await queuedOrders('r1')).toEqual([]);
  });

  it('orders oldest first, so the list reads in the sequence they were punched', async () => {
    idbAllMock.mockResolvedValue([
      op({ clientOpId: 'b', clientTs: '2026-08-10T11:00:00.000Z' }),
      op({ clientOpId: 'a', clientTs: '2026-08-10T09:00:00.000Z' }),
    ]);
    expect((await queuedOrders('r1')).map((o) => o.clientOpId)).toEqual(['a', 'b']);
  });

  it('still returns the orders when the menu cache is empty', async () => {
    idbGetMock.mockResolvedValue(null);
    idbAllMock.mockResolvedValue([op()]);
    const [o] = await queuedOrders('r1');
    expect(o.items[0].name).toBe('Item');
  });

  it('returns nothing rather than throwing when IndexedDB is unavailable', async () => {
    idbAllMock.mockRejectedValue(new Error('no idb'));
    expect(await queuedOrders('r1')).toEqual([]);
  });
});
