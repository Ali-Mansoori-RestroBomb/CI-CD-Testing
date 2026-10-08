import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDone, applyUndo, KdsTapError } from './kdsDone.js';

const now = new Date('2026-10-07T10:00:00Z');
const line = (name, qty = 1, extra = {}) => ({ name, quantity: qty, preparedQty: 0, ...extra });
const order = (items, extra = {}) => ({ status: 'received', items, ...extra });

test('one item done moves a received order to preparing, not ready', () => {
  const r = applyDone(order([line('Dosa'), line('Chai')]), { itemIndexes: [0], now });
  assert.equal(r.items[0].preparedQty, 1);
  assert.equal(r.items[1].preparedQty, 0);
  assert.equal(r.status, 'preparing');
  assert.equal(r.preparingAt.getTime(), now.getTime());
  assert.equal(r.becameReady, false);
});

test("'all' finishes every live line and the order becomes ready with readyAt", () => {
  const r = applyDone(order([line('Dosa', 2), line('Chai')]), { itemIndexes: 'all', now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [2, 1]);
  assert.equal(r.status, 'ready');
  assert.equal(r.readyAt.getTime(), now.getTime());
  assert.equal(r.becameReady, true);
});

test('voided lines are skipped by all, cannot be tapped, and never block ready', () => {
  const o = order([line('Dosa'), line('Vada', 1, { billAdjustment: { voided: true } })]);
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.equal(r.items[1].preparedQty, 0);
  assert.equal(r.status, 'ready');
  assert.throws(() => applyDone(o, { itemIndexes: [1], now }), (e) => e instanceof KdsTapError && e.status === 400);
});

test('an index that does not exist is a 400, not a silent no-op', () => {
  assert.throws(() => applyDone(order([line('Dosa')]), { itemIndexes: [3], now }), (e) => e.status === 400);
  assert.throws(() => applyDone(order([line('Dosa')]), { itemIndexes: [], now }), (e) => e.status === 400);
});

test('done on an order that already left the kitchen is a 409', () => {
  for (const status of ['ready', 'served', 'delivered', 'cancelled', 'out_for_delivery']) {
    assert.throws(() => applyDone(order([line('Dosa')], { status }), { itemIndexes: [0], now }), (e) => e.status === 409);
  }
});

test('station limits the tap to that station\'s lines', () => {
  const stations = [{ name: 'Bar', courseOrders: [5] }, { name: 'Main', courseOrders: [2] }];
  const o = order([line('Dosa', 1, { courseOrder: 2 }), line('Chai', 1, { courseOrder: 5 })]);
  const r = applyDone(o, { itemIndexes: 'all', station: 'Bar', stations, now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [0, 1]);
  assert.equal(r.status, 'preparing');
});

test('rail: only the active course is tappable; finishing it marks the wave done_cooking', () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1 }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] },
  );
  assert.throws(() => applyDone(o, { itemIndexes: [1], now }), (e) => e.status === 409 && e.code === 'not_current_course');
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [1, 0]);
  assert.equal(r.waveProgress[0].status, 'done_cooking');
  assert.equal(r.waveProgress[0].completedAt.getTime(), now.getTime());
  assert.equal(r.status, 'preparing');
});

test('rail: lines with no course belong to the active course', () => {
  const o = order(
    [line('Water'), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 2, status: 'active' }] },
  );
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.equal(r.status, 'ready');
});

test('rail: last course done makes the order ready at once', () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1, preparedQty: 1 }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'served' }, { courseOrder: 2, status: 'active' }] },
  );
  const r = applyDone(o, { itemIndexes: [1], now });
  assert.equal(r.status, 'ready');
  assert.equal(r.becameReady, true);
});

test('undo puts lines back and a ready order returns to preparing', () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 })], { status: 'ready', readyAt: now });
  const r = applyUndo(o, { itemIndexes: [0], now });
  assert.equal(r.items[0].preparedQty, 0);
  assert.equal(r.status, 'preparing');
  assert.equal(r.readyAt, null);
  assert.equal(r.leftReady, true);
});

test('undo is refused once the order has left the kitchen', () => {
  for (const status of ['served', 'delivered', 'cancelled', 'out_for_delivery']) {
    assert.throws(() => applyUndo(order([line('Dosa', 1, { preparedQty: 1 })], { status }), { itemIndexes: [0], now }),
      (e) => e.status === 409 && e.code === 'order_left_kitchen');
  }
});

test('undo is refused on an aggregator order already reported ready', () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 })], { status: 'ready', source: 'swiggy' });
  assert.throws(() => applyUndo(o, { itemIndexes: [0], now }), (e) => e.status === 409 && e.code === 'aggregator_ready');
});

test('rail undo reopens a done_cooking wave but not one the cron already fired past', () => {
  const base = { status: 'preparing' };
  const o = order([line('Soup', 1, { courseOrder: 1, preparedQty: 1 })],
    { ...base, waveProgress: [{ courseOrder: 1, status: 'done_cooking', completedAt: now }] });
  const r = applyUndo(o, { itemIndexes: [0], now });
  assert.equal(r.waveProgress[0].status, 'active');
  assert.equal(r.waveProgress[0].completedAt, null);
  const fired = order([line('Soup', 1, { courseOrder: 1, preparedQty: 1 })],
    { ...base, waveProgress: [{ courseOrder: 1, status: 'served' }, { courseOrder: 2, status: 'active' }] });
  assert.throws(() => applyUndo(fired, { itemIndexes: [0], now }), (e) => e.code === 'course_already_fired');
});

test('inputs are not mutated', () => {
  const o = order([line('Dosa')]);
  const snapshot = JSON.stringify(o);
  applyDone(o, { itemIndexes: [0], now });
  assert.equal(JSON.stringify(o), snapshot);
});

// ------------------------------------------------------------ final fix wave

test("touched excludes lines that were already done before the tap — Undo cannot wipe them", () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 }), line('Chai')], { status: 'preparing' });
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.deepEqual(r.touched, [1]);
  const u = applyUndo({ ...o, items: r.items, status: r.status, readyAt: r.readyAt }, { itemIndexes: r.touched, now });
  assert.equal(u.items[0].preparedQty, 1, 'A stays done');
  assert.equal(u.items[1].preparedQty, 0);
});

test("'all' on an order whose live lines are all done (last un-ticked line voided) makes it ready", () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 }), line('Vada', 1, { billAdjustment: { voided: true } })], { status: 'preparing' });
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.equal(r.status, 'ready');
  assert.equal(r.becameReady, true);
  assert.deepEqual(r.touched, []);
});

test("rail: 'all' on an active wave with only done/voided lines finishes the wave instead of 400", () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1, preparedQty: 1 }), line('Salad', 1, { courseOrder: 1, billAdjustment: { voided: true } }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] },
  );
  const r = applyDone(o, { itemIndexes: 'all', now, rail: true });
  assert.equal(r.waveProgress[0].status, 'done_cooking');
  assert.equal(r.status, 'preparing');
  assert.deepEqual(r.touched, []);
  // an active wave whose every line is VOIDED (no live target at all) also finishes
  const allVoided = order(
    [line('Salad', 1, { courseOrder: 1, billAdjustment: { voided: true } }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] },
  );
  assert.equal(applyDone(allVoided, { itemIndexes: 'all', now, rail: true }).waveProgress[0].status, 'done_cooking');
});

test("'all' that would change nothing is still a 400", () => {
  const stations = [{ name: 'Bar', courseOrders: [5] }];
  const o = order([line('Dosa', 1, { courseOrder: 2 }), line('Chai', 1, { courseOrder: 5, preparedQty: 1 })], { status: 'preparing' });
  assert.throws(() => applyDone(o, { itemIndexes: 'all', station: 'Bar', stations, now }), (e) => e.status === 400);
});

test('rail off: an order carrying waveProgress is treated as one ticket (no course rules)', () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1 }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] },
  );
  const tapLater = applyDone(o, { itemIndexes: [1], now, rail: false });
  assert.deepEqual(tapLater.items.map((i) => i.preparedQty), [0, 1]);
  const r = applyDone(o, { itemIndexes: 'all', now, rail: false });
  assert.equal(r.status, 'ready');
  assert.deepEqual(r.waveProgress.map((w) => w.status), ['active', 'queued'], 'waves untouched');
  // no wave at all is active — still tappable when rail is off
  const noActive = { ...o, waveProgress: [{ courseOrder: 1, status: 'done_cooking' }, { courseOrder: 2, status: 'queued' }] };
  assert.equal(applyDone(noActive, { itemIndexes: [1], now, rail: false }).items[1].preparedQty, 1);
});

test('rail off: undo ignores course state (no course_already_fired, waves untouched)', () => {
  const fired = order([line('Soup', 1, { courseOrder: 1, preparedQty: 1 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'served' }, { courseOrder: 2, status: 'active' }] });
  const r = applyUndo(fired, { itemIndexes: [0], now, rail: false });
  assert.equal(r.items[0].preparedQty, 0);
  assert.equal(r.waveProgress[0].status, 'served');
  assert.throws(() => applyUndo(fired, { itemIndexes: [0], now, rail: true }), (e) => e.code === 'course_already_fired');
});
