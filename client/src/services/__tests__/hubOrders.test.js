import { describe, it, expect, vi } from 'vitest';
import { mergeOps, applySynced } from '../hubOrders.js';
// The hub's own copy of this rule — see the big comment on `opToOrder` there for why
// the two must never drift, and why this is checked directly rather than by comment.
import { opToOrder } from '../../../../print-agent-desktop/src/hub/ops.js';

const order = (ref, seq) => ({ clientOpId: `c${seq}`, seq, opType: 'create_order', ref, payload: { items: [] } });

describe('hubOrders — mergeOps', () => {
  it('turns create ops into orders in sequence order', () => {
    const out = mergeOps([], [order('A-2', 2), order('A-1', 1)]);
    expect(out.map((o) => o.offline.ref)).toEqual(['A-1', 'A-2']);
  });

  it('a settle op marks its target, it does not create a second order', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const out = mergeOps(created, [{ clientOpId: 'c2', seq: 2, opType: 'settle', targetOrderId: 'hub-c1' }]);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe('settled');
  });

  it('a cancel op removes the order from the board', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const out = mergeOps(created, [{ clientOpId: 'c2', seq: 2, opType: 'cancel', targetOrderId: 'hub-c1' }]);
    expect(out.find((o) => o._id === 'hub-c1')?.status).toBe('cancelled');
  });

  it('replaying the same op is idempotent — a reconnect must not double the board', () => {
    const once = mergeOps([], [order('A-1', 1)]);
    const twice = mergeOps(once, [order('A-1', 1)]);
    expect(twice).toHaveLength(1);
  });

  it('an unknown opType is ignored rather than throwing', () => {
    expect(() => mergeOps([], [{ clientOpId: 'x', seq: 9, opType: 'nonsense' }])).not.toThrow();
  });
});

/**
 * Addition (a) from the batch review: one order shape, not two. `mergeOps` (catch-up,
 * this file) and `opToOrder` (the live socket path, print-agent-desktop/src/hub/ops.js)
 * both build the order a screen renders from the same op-log entry, and must never
 * drift apart — that drift is the exact seam that produced three separate defects in
 * the previous plan. This proves it directly rather than asserting it in a comment: the
 * fixture below is the literal key set `opToOrder` produces for a `create_order` entry
 * (copied from print-agent-desktop/src/hub/ops.js, not re-derived), and both functions
 * are run over the SAME entry and compared against it.
 */
describe('mergeOps vs opToOrder — one order shape, not two', () => {
  // Copied from print-agent-desktop/src/hub/ops.js's `opToOrder`:
  //   return {
  //     ...payload,
  //     _id: `hub-${entry.clientOpId}`,
  //     status: payload.status || 'received',
  //     createdAt: entry.clientTs || entry.receivedAt,
  //     offline: { ref: entry.ref, clientOpId: entry.clientOpId, deviceId: entry.deviceId, seq: entry.seq },
  //     _hubPending: true,
  //   };
  // For an entry whose payload is { items: [...] }, that spreads to exactly these keys.
  const OP_TO_ORDER_KEYS = ['items', '_id', 'status', 'createdAt', 'offline', '_hubPending'].sort();

  const entry = {
    clientOpId: 'c1', seq: 1, opType: 'create_order', ref: 'A-1', deviceId: 'd1',
    clientTs: '2026-09-03T10:00:00.000Z', receivedAt: '2026-09-03T10:00:00.100Z',
    payload: { items: [{ menuItemId: 'm1', quantity: 2, price: 60 }] },
  };

  it("mergeOps's create_order output has the identical key set opToOrder produces", () => {
    const fromMerge = mergeOps([], [entry])[0];
    const fromHub = opToOrder(entry);
    expect(Object.keys(fromMerge).sort()).toEqual(OP_TO_ORDER_KEYS);
    expect(Object.keys(fromMerge).sort()).toEqual(Object.keys(fromHub).sort());
  });

  it('the two agree field-for-field, not just on the key names', () => {
    const fromMerge = mergeOps([], [entry])[0];
    const fromHub = opToOrder(entry);
    expect(fromMerge).toEqual(fromHub);
  });

  it('if opToOrder ever grows or drops a key, this fixture (and the test) must fail', () => {
    // A drift guard for the fixture itself: if opToOrder's real output ever stops
    // matching the hardcoded list above, this fails FIRST — pointing straight at
    // whichever side moved — rather than the two tests above failing silently in sync.
    expect(Object.keys(opToOrder(entry)).sort()).toEqual(OP_TO_ORDER_KEYS);
  });
});

/**
 * Critical #3. The punch payload carries menuItemId/quantity/price and NO name — the
 * cloud stamps `name` from the menu at save time, and offline there is no cloud. Both
 * hub-side builders spread `{ ...payload }` and resolved nothing, so `KitchenDisplay`
 * rendered `×2 ` and `buildKotBytes` printed `2 x `. The kitchen cannot cook from that.
 *
 * The fixtures below carry NO item names, exactly as the three real producers build them
 * (QsrPosPage.jsx, spotmap/ItemGridCart.jsx). The expected name comes from the menu.
 */
describe('mergeOps resolves dish names from the menu this device already has', () => {
  const MENU = [
    { _id: 'm-dosa', name: 'Masala Dosa', price: 120 },
    { _id: 'm-coffee', name: 'Filter Coffee', price: 60 },
  ];
  const punch = {
    clientOpId: 'p1', seq: 1, opType: 'create_order', ref: 'A-1', deviceId: 'd1',
    clientTs: '2026-09-03T10:00:00.000Z',
    payload: { items: [{ menuItemId: 'm-dosa', quantity: 2, price: 120 }, { menuItemId: 'm-coffee', quantity: 1, price: 60 }] },
  };

  it('an order built from a nameless payload shows the real dishes', () => {
    const [built] = mergeOps([], [punch], MENU);
    expect(built.items.map((i) => i.name)).toEqual(['Masala Dosa', 'Filter Coffee']);
  });

  it('an id the menu no longer knows lands on "Item", never on a blank', () => {
    const [built] = mergeOps([], [{ ...punch, payload: { items: [{ menuItemId: 'gone', quantity: 1, price: 10 }] } }], MENU);
    expect(built.items[0].name).toBe('Item');
  });

  it('a name the payload does carry wins — an open item typed at the till keeps its text', () => {
    const [built] = mergeOps([], [{ ...punch, payload: { items: [{ name: 'Open item', quantity: 1, price: 99 }] } }], MENU);
    expect(built.items[0].name).toBe('Open item');
  });

  it('no menu yet is not a crash — the board still renders', () => {
    const [built] = mergeOps([], [punch]);
    expect(built.items).toHaveLength(2);
  });

  it('resolves IDENTICALLY to the hub\'s own opToOrder, given the same menu', () => {
    // The two builders must never drift — that drift is the seam that produced three
    // separate defects in the previous plan. Same op, same menu, same order.
    expect(mergeOps([], [punch], MENU)[0]).toEqual(opToOrder(punch, MENU));
  });
});

describe('applySynced — the drain\'s temp→real id mapping', () => {
  it('switches a ticket from its local reference to the real order number', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    expect(created[0].orderNumber).toBeUndefined();
    const synced = applySynced(created, { clientOpId: 'c1', serverId: 's1', orderNumber: 'ORD-0042', status: 'applied' });
    expect(synced[0].orderNumber).toBe('ORD-0042');
    expect(synced[0]._hubPending).toBe(false);
  });

  it('leaves the local id ("_id") alone — everything else on the board keys off it', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const synced = applySynced(created, { clientOpId: 'c1', serverId: 's1', orderNumber: 'ORD-0042' });
    expect(synced[0]._id).toBe('hub-c1');
  });

  it('leaves every other order untouched', () => {
    const created = mergeOps([], [order('A-1', 1), order('A-2', 2)]);
    const synced = applySynced(created, { clientOpId: 'c1', serverId: 's1', orderNumber: 'ORD-0042' });
    expect(synced.find((o) => o._id === 'hub-c2')).toEqual(created.find((o) => o._id === 'hub-c2'));
  });

  it('is a no-op when the mapping does not match anything on the board', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const synced = applySynced(created, { clientOpId: 'unknown', orderNumber: 'ORD-9999' });
    expect(synced).toEqual(created);
  });

  it('marks a TERMINAL drain failure instead of leaving it looking merely pending (fix-round MINOR)', () => {
    // drain.js now emits for the terminal-failure branch too, not just
    // applied/duplicate — this is the client side that consumes it.
    const created = mergeOps([], [order('A-1', 1)]);
    const synced = applySynced(created, { clientOpId: 'c1', status: 'failed', terminal: true, error: 'restaurant not found' });
    expect(synced[0]._hubSyncFailed).toBe(true);
    expect(synced[0]._hubSyncError).toBe('restaurant not found');
    expect(synced[0]._hubPending).toBe(false);
  });

  it('a terminal failure does not invent an order number, and does not remove the order from the board', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const synced = applySynced(created, { clientOpId: 'c1', status: 'failed', terminal: true });
    expect(synced[0].orderNumber).toBeUndefined();
    expect(synced[0].status).toBe('received'); // the kitchen still has food to make
    expect(synced).toHaveLength(1);
  });

  it('survives a malformed result rather than throwing', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    expect(() => applySynced(created, null)).not.toThrow();
    expect(applySynced(created, {})).toEqual(created);
  });
});
