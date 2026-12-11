// Item batching on the counter board, and the owner's switch for it.
//
// Batching pools identical items across open orders so a barista makes four lattes
// in one go instead of walking the machine four times. That is right for a drinks
// counter and wrong for a kitchen where each ticket is plated together — hence the
// switch. Default ON, because grouping is what every counter does today and an
// unset value must not change a live board.
//
// The property that matters in every case: NO ITEM MAY DISAPPEAR. Batching only
// changes how work is grouped on screen, never how much of it there is.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildCafeMakeNext } from './order.controller.js';

let seq = 0;
const oid = () => `order-${++seq}`;

/** An open order of `items`, minutes ago. */
const order = (items, minutesAgo = 0) => ({
  _id: oid(),
  status: 'received',
  createdAt: new Date(Date.now() - minutesAgo * 60000),
  items: items.map(([name, quantity]) => ({ name, quantity, preparedQty: 0, menuItemId: `mi-${name}` })),
});

/** An open order whose single item carries a per-item kitchen note. */
const orderWithNote = (name, quantity, instructions, minutesAgo = 0) => ({
  _id: oid(),
  status: 'received',
  createdAt: new Date(Date.now() - minutesAgo * 60000),
  items: [{ name, quantity, preparedQty: 0, menuItemId: `mi-${name}`, instructions }],
});

/** Every item name that appears anywhere in the result, with its quantity summed. */
function itemsSeen({ batches, singles, queued }) {
  const tally = {};
  const add = (name, qty) => { tally[name] = (tally[name] || 0) + qty; };
  for (const b of batches) for (const e of b.entries) add(b.name, e.quantity);
  for (const group of [...singles, ...queued]) {
    for (const i of group.items) add(i.name, i.quantity);
  }
  return tally;
}

describe('batching ON (the default)', () => {
  test('pools an identical item across two orders into one batch', () => {
    const res = buildCafeMakeNext([order([['Latte', 1]]), order([['Latte', 1]])]);
    assert.equal(res.batches.length, 1);
    assert.equal(res.batches[0].name, 'Latte');
    assert.equal(res.batches[0].totalQty, 2);
  });

  test('an unset batchItems behaves exactly like true', () => {
    const orders = [order([['Latte', 1]]), order([['Latte', 1]])];
    assert.deepEqual(
      buildCafeMakeNext(orders, {}).batches.map((b) => b.name),
      buildCafeMakeNext(orders, { batchItems: true }).batches.map((b) => b.name)
    );
  });

  test('a lone item is not a batch', () => {
    const res = buildCafeMakeNext([order([['Latte', 1]]), order([['Muffin', 1]])]);
    assert.equal(res.batches.length, 0);
    assert.equal(res.singles.length, 2);
  });
});

describe('batching OFF', () => {
  const OFF = { batchItems: false };

  test('identical items across orders stay on their own tickets', () => {
    const res = buildCafeMakeNext([order([['Latte', 1]]), order([['Latte', 1]])], OFF);
    assert.equal(res.batches.length, 0, 'nothing may be pooled when grouping is off');
    assert.equal(res.singles.length, 2, 'each order keeps its own ticket');
  });

  test('every item still reaches the board', () => {
    // The regression to fear: turning grouping off drops the lines that would have
    // been batched, and the counter silently stops making them.
    const orders = [
      order([['Latte', 2], ['Muffin', 1]]),
      order([['Latte', 1]]),
      order([['Croissant', 3]]),
    ];
    assert.deepEqual(itemsSeen(buildCafeMakeNext(orders, OFF)), { Latte: 3, Muffin: 1, Croissant: 3 });
  });

  test('the same items reach the board either way', () => {
    const orders = [order([['Latte', 2]]), order([['Latte', 1], ['Muffin', 1]])];
    assert.deepEqual(
      itemsSeen(buildCafeMakeNext(orders, OFF)),
      itemsSeen(buildCafeMakeNext(orders, { batchItems: true })),
      'grouping changes the layout, never the work'
    );
  });

  test('orders stay in the order they arrived', () => {
    const oldest = order([['Latte', 1]], 20);
    const newest = order([['Latte', 1]], 1);
    const res = buildCafeMakeNext([newest, oldest], OFF);
    assert.equal(res.singles[0].orderId, oldest._id, 'oldest ticket first');
  });
});

describe('the singles cap still splits into a queue', () => {
  test('work beyond the cap lands in queued, not nowhere', () => {
    const many = Array.from({ length: 12 }, (_, i) => order([[`Item${i}`, 1]], 12 - i));
    const res = buildCafeMakeNext(many, { batchItems: false });
    assert.equal(res.singles.length + res.queued.length, 12, 'no ticket may be dropped');
    assert.ok(res.queued.length > 0, 'the overflow has to be reachable');
  });
});

// The staff Pickup Board (KitchenDisplay → CafeView for cafe/qsr) renders
// item.instructions on its singles cards already (CafeView.jsx ~263, ~361), but
// buildCafeMakeNext's `entry`/`madeEntry` objects never carried the field through
// from the order — so a note typed at punch never reached the kitchen board.
describe('per-item kitchen notes reach the board', () => {
  test('an outstanding item carries its instructions through to a singles card', () => {
    const res = buildCafeMakeNext([orderWithNote('Latte', 1, 'oat milk')]);
    assert.equal(res.singles[0].items[0].instructions, 'oat milk');
  });

  test('a batched item carries its instructions through to the batch entry', () => {
    const res = buildCafeMakeNext([orderWithNote('Latte', 1, 'oat milk'), orderWithNote('Latte', 1, 'extra hot')]);
    assert.equal(res.batches.length, 1);
    const notes = res.batches[0].entries.map((e) => e.instructions).sort();
    assert.deepEqual(notes, ['extra hot', 'oat milk']);
  });

  test('an already-made (preparedQty > 0) item carries its instructions through to madeItems', () => {
    const o = {
      _id: oid(),
      status: 'preparing',
      createdAt: new Date(),
      items: [{ name: 'Cappuccino', quantity: 2, preparedQty: 1, menuItemId: 'mi-cap', instructions: 'extra shot' }],
    };
    const res = buildCafeMakeNext([o]);
    const single = res.singles.find((s) => s.orderId === o._id);
    assert.ok(single, 'order should have a singles card (1 of 2 still outstanding)');
    assert.equal(single.madeItems[0].instructions, 'extra shot');
    assert.equal(single.items[0].instructions, 'extra shot');
  });

  test('no instructions on the item leaves the field undefined, not a crash', () => {
    const res = buildCafeMakeNext([order([['Muffin', 1]])]);
    assert.equal(res.singles[0].items[0].instructions, undefined);
  });
});
