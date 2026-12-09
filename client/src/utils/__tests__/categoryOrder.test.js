import { describe, it, expect } from 'vitest';
import { orderCategories, moveInList } from '../categoryOrder.js';

describe('orderCategories', () => {
  it('defaults to alphabetical when nothing is saved', () => {
    expect(orderCategories(['Pizza', 'Breakfast', 'Cold Coffee'])).toEqual(
      ['Breakfast', 'Cold Coffee', 'Pizza']
    );
  });

  it('sorts case-insensitively so casing does not split the list', () => {
    expect(orderCategories(['pizza', 'Breakfast', 'cold coffee'])).toEqual(
      ['Breakfast', 'cold coffee', 'pizza']
    );
  });

  it('honours the saved arrangement exactly', () => {
    expect(orderCategories(['Breakfast', 'Pizza', 'Cold Coffee'], ['Pizza', 'Breakfast', 'Cold Coffee']))
      .toEqual(['Pizza', 'Breakfast', 'Cold Coffee']);
  });

  it('puts an unarranged category after the arranged ones, alphabetically', () => {
    // A newly added category must appear predictably at the bottom, not vanish
    // and not jump into an arbitrary slot.
    expect(orderCategories(['Pizza', 'Breakfast', 'Waffles', 'Aloo'], ['Pizza', 'Breakfast']))
      .toEqual(['Pizza', 'Breakfast', 'Aloo', 'Waffles']);
  });

  it('ignores saved categories that no longer exist on the menu', () => {
    // Renaming or deleting a category must not leave a gap or crash the rail.
    expect(orderCategories(['Pizza', 'Breakfast'], ['Deleted', 'Pizza', 'Gone', 'Breakfast']))
      .toEqual(['Pizza', 'Breakfast']);
  });

  it('de-duplicates categories', () => {
    expect(orderCategories(['Pizza', 'Pizza', 'Breakfast'])).toEqual(['Breakfast', 'Pizza']);
  });

  it('drops empty/null category names', () => {
    expect(orderCategories(['Pizza', null, '', undefined, 'Breakfast'])).toEqual(['Breakfast', 'Pizza']);
  });

  it('tolerates missing inputs', () => {
    expect(orderCategories(undefined)).toEqual([]);
    expect(orderCategories(['A'], null)).toEqual(['A']);
  });
});

describe('moveInList', () => {
  it('moves an item down', () => {
    expect(moveInList(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
  });

  it('moves an item up', () => {
    expect(moveInList(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });

  it('is a no-op when the position is unchanged', () => {
    expect(moveInList(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
  });

  it('does not mutate the input', () => {
    const src = ['a', 'b', 'c'];
    moveInList(src, 0, 2);
    expect(src).toEqual(['a', 'b', 'c']);
  });

  it('ignores out-of-range indices rather than corrupting the list', () => {
    expect(moveInList(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
    expect(moveInList(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });
});
