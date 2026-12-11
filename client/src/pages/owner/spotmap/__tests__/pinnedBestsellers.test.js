import { describe, it, expect } from 'vitest';
import { pinnedBestsellers, MIN_PINNED } from '../pinnedBestsellers.js';

const item = (id, over = {}) => ({ _id: id, name: `Item ${id}`, price: 100, category: 'Cat', ...over });
const MENU = [item('a'), item('b'), item('c'), item('d'), item('e'), item('f'), item('g')];

describe('pinnedBestsellers', () => {
  it('returns the menu rows for the ids the nightly cron picked, in that order', () => {
    const got = pinnedBestsellers(MENU, ['c', 'a', 'f']);
    expect(got.map((m) => m._id)).toEqual(['c', 'a', 'f']);
  });

  it('resolves each id against the live menu so the pinned card carries the current price', () => {
    const menu = [item('a', { price: 250 }), item('b'), item('c')];
    const [first] = pinnedBestsellers(menu, ['a', 'b', 'c']);
    expect(first.price).toBe(250);
  });

  it('pins nothing when the store has no frequent-item list yet', () => {
    // settings.frequentItemIds is empty until the 00:30 cron has 7 days of
    // orders to read. useSpotMapData substitutes the WHOLE MENU for an empty
    // favourites list, which is exactly what must not be pinned.
    expect(pinnedBestsellers(MENU, [])).toEqual([]);
    expect(pinnedBestsellers(MENU, undefined)).toEqual([]);
  });

  it('pins nothing when fewer than three ids survive — two tiles is not a section', () => {
    expect(pinnedBestsellers(MENU, ['a', 'b'])).toEqual([]);
    expect(MIN_PINNED).toBe(3);
  });

  it('drops an id whose dish was deleted from the menu', () => {
    const got = pinnedBestsellers(MENU, ['a', 'gone', 'b', 'c']);
    expect(got.map((m) => m._id)).toEqual(['a', 'b', 'c']);
  });

  it('drops a dish that is currently sold out rather than pinning a dead tile', () => {
    const menu = [item('a'), item('b', { isAvailable: false }), item('c'), item('d')];
    expect(pinnedBestsellers(menu, ['a', 'b', 'c', 'd']).map((m) => m._id)).toEqual(['a', 'c', 'd']);
  });

  it('falls below the floor after sold-out dishes are dropped, so pins nothing', () => {
    const menu = [item('a'), item('b', { isAvailable: false }), item('c', { isAvailable: false })];
    expect(pinnedBestsellers(menu, ['a', 'b', 'c'])).toEqual([]);
  });

  it('never pins the same dish twice when the id list repeats one', () => {
    expect(pinnedBestsellers(MENU, ['a', 'a', 'b', 'c']).map((m) => m._id)).toEqual(['a', 'b', 'c']);
  });

  it('compares ids as strings, because ObjectIds arrive both ways', () => {
    const menu = [item('507f1f77bcf86cd799439011'), item('b'), item('c')];
    const ids = [{ toString: () => '507f1f77bcf86cd799439011' }, 'b', 'c'];
    expect(pinnedBestsellers(menu, ids).map((m) => m._id)).toEqual(['507f1f77bcf86cd799439011', 'b', 'c']);
  });
});
