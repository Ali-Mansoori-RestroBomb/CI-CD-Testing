import { describe, it, expect } from 'vitest';
import { sortMenuCategories } from '../categoryOrder.js';

/**
 * La Tinns, 2026-11-13: 31 categories on the customer app came out in an order
 * nobody chose, because the app sorted cafe menus by a built-in guess and
 * ignored the arrangement the owner had already made in the dashboard.
 */
describe('sortMenuCategories', () => {
  const cafePriority = (c) => (c === 'Beverages' ? 0 : 99);

  it("follows the owner's order when there is one", () => {
    const out = sortMenuCategories(['Salad', 'Breakfast', 'Soup'], {
      ownerOrder: ['Breakfast', 'Soup', 'Salad'],
      segment: 'cafe',
      cafePriority,
    });
    expect(out).toEqual(['Breakfast', 'Soup', 'Salad']);
  });

  it("beats the cafe guess — that is the whole bug", () => {
    const out = sortMenuCategories(['Beverages', 'Breakfast'], {
      ownerOrder: ['Breakfast', 'Beverages'],
      segment: 'cafe',
      cafePriority,
    });
    expect(out).toEqual(['Breakfast', 'Beverages']);
  });

  it('shows a category the owner never placed, after the placed ones', () => {
    // A dish added this morning must be orderable this morning.
    const out = sortMenuCategories(['Breakfast', 'Specials', 'Soup'], {
      ownerOrder: ['Breakfast', 'Soup'],
    });
    expect(out).toEqual(['Breakfast', 'Soup', 'Specials']);
  });

  it('sorts several unplaced categories alphabetically among themselves', () => {
    const out = sortMenuCategories(['Zeta', 'Alpha', 'Breakfast'], { ownerOrder: ['Breakfast'] });
    expect(out).toEqual(['Breakfast', 'Alpha', 'Zeta']);
  });

  it('ignores an owner entry for a category that is not on the menu today', () => {
    const out = sortMenuCategories(['Soup'], { ownerOrder: ['Breakfast', 'Soup', 'Salad'] });
    expect(out).toEqual(['Soup']);
  });

  it('falls back to the cafe guess when the owner has arranged nothing', () => {
    const out = sortMenuCategories(['Breakfast', 'Beverages'], { segment: 'cafe', cafePriority });
    expect(out).toEqual(['Beverages', 'Breakfast']);
  });

  it('falls back to alphabetical for a non-cafe with no arrangement', () => {
    expect(sortMenuCategories(['Starters', 'Breads'], {})).toEqual(['Breads', 'Starters']);
  });

  it('never mutates the list it was handed', () => {
    const keys = ['Soup', 'Breakfast'];
    sortMenuCategories(keys, { ownerOrder: ['Breakfast', 'Soup'] });
    expect(keys).toEqual(['Soup', 'Breakfast']);
  });

  it('survives an empty or malformed arrangement', () => {
    expect(sortMenuCategories(['B', 'A'], { ownerOrder: [] })).toEqual(['A', 'B']);
    expect(sortMenuCategories(['B', 'A'], { ownerOrder: null })).toEqual(['A', 'B']);
  });
});
