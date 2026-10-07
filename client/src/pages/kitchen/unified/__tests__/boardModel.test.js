import { describe, it, expect } from 'vitest';
import { buildBoard } from '../boardModel.js';

const o = (id, items, extra = {}) => ({ _id: id, orderNumber: id, status: 'received', createdAt: '2026-10-07T10:00:00Z', items, ...extra });
const it_ = (name, extra = {}) => ({ name, quantity: 1, preparedQty: 0, menuItemId: name, kdsStation: null, ...extra });
const S = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };

describe('buildBoard', () => {
  it('one card per kitchen order, ready orders in the ready strip, input order kept', () => {
    const b = buildBoard([o('a', [it_('Dosa')]), o('b', [it_('Chai')]), o('c', [it_('Vada', { preparedQty: 1 })], { status: 'ready' })], { settings: S });
    expect(b.cards.map((c) => c.order._id)).toEqual(['a', 'b']);
    expect(b.ready.map((r) => r._id)).toEqual(['c']);
  });
  it('voided lines are not rows', () => {
    const b = buildBoard([o('a', [it_('Dosa'), it_('Vada', { billAdjustment: { voided: true } })])], { settings: S });
    expect(b.cards[0].rows.map((r) => r.name)).toEqual(['Dosa']);
    expect(b.cards[0].rows[0].index).toBe(0);
  });
  it('done lines stay on the card, struck, not tappable', () => {
    const b = buildBoard([o('a', [it_('Dosa', { preparedQty: 1 }), it_('Chai')])], { settings: S });
    expect(b.cards[0].rows.map((r) => [r.done, r.tappable])).toEqual([[true, false], [false, true]]);
  });
  it('batch strip is empty unless batchSameItems is on', () => {
    const orders = [o('a', [it_('Chai')]), o('b', [it_('Chai')])];
    expect(buildBoard(orders, { settings: S }).batch).toEqual([]);
    const b = buildBoard(orders, { settings: { ...S, batchSameItems: true } });
    expect(b.batch).toHaveLength(1);
    expect(b.batch[0].total).toBe(2);
    expect(b.batch[0].entries.map((e) => e.orderId)).toEqual(['a', 'b']);
  });
  it('a single order with qty 2 is not a batch', () => {
    const b = buildBoard([o('a', [it_('Chai', { quantity: 2 })])], { settings: { ...S, batchSameItems: true } });
    expect(b.batch).toEqual([]);
  });
  it('station tab shows only that station\'s lines and hides cards with none', () => {
    const orders = [o('a', [it_('Chai', { kdsStation: 'Bar' }), it_('Dosa', { kdsStation: 'Main' })]), o('b', [it_('Dosa', { kdsStation: 'Main' })])];
    const b = buildBoard(orders, { settings: S, station: 'Bar' });
    expect(b.cards.map((c) => c.order._id)).toEqual(['a']);
    expect(b.cards[0].rows.map((r) => r.name)).toEqual(['Chai']);
    expect(b.stations).toEqual(['Bar', 'Main']);
  });
  it('stationSplit off → no station tabs', () => {
    const b = buildBoard([o('a', [it_('Chai', { kdsStation: 'Bar' })])], { settings: { ...S, stationSplit: false } });
    expect(b.stations).toEqual([]);
  });
  it('rail: later-course lines are not tappable; a done_cooking wave shows a countdown', () => {
    const wp = [{ courseOrder: 1, status: 'done_cooking', completedAt: '2026-10-07T10:00:00Z' }, { courseOrder: 2, status: 'queued' }];
    const b = buildBoard([o('a', [it_('Soup', { courseOrder: 1, preparedQty: 1 }), it_('Curry', { courseOrder: 2 })], { status: 'preparing', waveProgress: wp })],
      { settings: S, railMode: true, autoFireBufferMinutes: 3, now: Date.parse('2026-10-07T10:01:00Z') });
    expect(b.cards[0].rows.find((r) => r.name === 'Curry').tappable).toBe(false);
    expect(b.cards[0].waitingCourse).toEqual({ courseOrder: 2, firesAt: Date.parse('2026-10-07T10:03:00Z') });
  });
  it('rail: lines with no course ride with the active course', () => {
    const wp = [{ courseOrder: 2, status: 'active' }];
    const b = buildBoard([o('a', [it_('Water'), it_('Curry', { courseOrder: 2 })], { status: 'preparing', waveProgress: wp })], { settings: S, railMode: true });
    expect(b.cards[0].rows.every((r) => r.tappable)).toBe(true);
  });
});
