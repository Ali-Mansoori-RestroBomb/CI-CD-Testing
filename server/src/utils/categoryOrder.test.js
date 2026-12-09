// Mirrors client/src/utils/__tests__/categoryOrder.test.js case for case. The
// server and client cannot share the module, so matching tests are the only
// thing keeping the two implementations honest. Change one, change both.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { orderCategories } from './categoryOrder.js';

describe('orderCategories', () => {
  test('defaults to alphabetical when nothing is saved', () => {
    assert.deepEqual(
      orderCategories(['Pizza', 'Breakfast', 'Cold Coffee']),
      ['Breakfast', 'Cold Coffee', 'Pizza']
    );
  });

  test('sorts case-insensitively so casing does not split the list', () => {
    assert.deepEqual(
      orderCategories(['pizza', 'Breakfast', 'cold coffee']),
      ['Breakfast', 'cold coffee', 'pizza']
    );
  });

  test('honours the saved arrangement exactly', () => {
    assert.deepEqual(
      orderCategories(['Breakfast', 'Pizza', 'Cold Coffee'], ['Pizza', 'Breakfast', 'Cold Coffee']),
      ['Pizza', 'Breakfast', 'Cold Coffee']
    );
  });

  test('puts an unarranged category after the arranged ones, alphabetically', () => {
    assert.deepEqual(
      orderCategories(['Pizza', 'Breakfast', 'Waffles', 'Aloo'], ['Pizza', 'Breakfast']),
      ['Pizza', 'Breakfast', 'Aloo', 'Waffles']
    );
  });

  test('ignores saved categories that no longer exist on the menu', () => {
    assert.deepEqual(
      orderCategories(['Pizza', 'Breakfast'], ['Deleted', 'Pizza', 'Gone', 'Breakfast']),
      ['Pizza', 'Breakfast']
    );
  });

  test('de-duplicates categories', () => {
    assert.deepEqual(orderCategories(['Pizza', 'Pizza', 'Breakfast']), ['Breakfast', 'Pizza']);
  });

  test('drops empty/null category names', () => {
    assert.deepEqual(orderCategories(['Pizza', null, '', undefined, 'Breakfast']), ['Breakfast', 'Pizza']);
  });

  test('tolerates missing inputs', () => {
    assert.deepEqual(orderCategories(undefined), []);
    assert.deepEqual(orderCategories(['A'], null), ['A']);
  });
});
