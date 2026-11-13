import { describe, it, expect } from 'vitest';
import { sortMenuCategories } from '../categoryOrder.js';

/** The built-in cafe-ish heuristic, standing in for the real one. */
const priority = (c) => ({ Breakfast: 1, Soup: 2, Mains: 3, Drinks: 9 }[c] ?? 50);

describe('sortMenuCategories', () => {
  it("follows the owner's arrangement exactly", () => {
    expect(
      sortMenuCategories(['Drinks', 'Soup', 'Breakfast'], {
        ownerOrder: ['Breakfast', 'Soup', 'Salad', 'Drinks'],
      })
    ).toEqual(['Breakfast', 'Soup', 'Drinks']);
  });

  it('keeps a category the owner never placed, after the placed ones', () => {
    // A dish added this morning must still be orderable this morning.
    expect(
      sortMenuCategories(['Pizza', 'Soup', 'Breakfast'], {
        ownerOrder: ['Breakfast', 'Soup'],
      })
    ).toEqual(['Breakfast', 'Soup', 'Pizza']);
  });

  it('sorts several unplaced categories alphabetically among themselves', () => {
    expect(
      sortMenuCategories(['Waffles', 'Pizza', 'Breakfast'], { ownerOrder: ['Breakfast'] })
    ).toEqual(['Breakfast', 'Pizza', 'Waffles']);
  });

  it('ignores a non-string entry in the owner order rather than throwing', () => {
    expect(
      sortMenuCategories(['Soup', 'Breakfast'], { ownerOrder: [null, 'Breakfast', 7, 'Soup'] })
    ).toEqual(['Breakfast', 'Soup']);
  });

  it('falls back to the built-in priority when the owner has arranged nothing', () => {
    expect(sortMenuCategories(['Drinks', 'Mains', 'Breakfast'], { priority })).toEqual([
      'Breakfast',
      'Mains',
      'Drinks',
    ]);
  });

  it('an empty owner order is the same as none — no outlet moves by upgrading', () => {
    expect(sortMenuCategories(['Drinks', 'Breakfast'], { ownerOrder: [], priority })).toEqual([
      'Breakfast',
      'Drinks',
    ]);
  });

  it('leaves equal-priority categories in the order they arrived (stable)', () => {
    const same = () => 5;
    expect(sortMenuCategories(['Zeta', 'Alpha', 'Mid'], { priority: same })).toEqual([
      'Zeta',
      'Alpha',
      'Mid',
    ]);
  });

  it('sorts alphabetically with neither an owner order nor a priority', () => {
    expect(sortMenuCategories(['Zeta', 'Alpha'])).toEqual(['Alpha', 'Zeta']);
  });

  it('never mutates the array it was given', () => {
    const keys = ['Drinks', 'Breakfast'];
    sortMenuCategories(keys, { ownerOrder: ['Breakfast', 'Drinks'] });
    expect(keys).toEqual(['Drinks', 'Breakfast']);
  });

  it('survives undefined keys', () => {
    expect(sortMenuCategories(undefined, { ownerOrder: ['A'] })).toEqual([]);
  });
});
