// QsrPosPage builds its tab strip as ['All', ...real categories, 'Combos'].
// Only the REAL categories are the owner's to arrange: 'All' is pinned first and
// 'Combos' is a synthetic tab pinned last.
//
// This mirrors the memo in QsrPosPage so the pinning rule is covered without
// mounting that whole page (it pulls in auth, sockets and the order pipeline).

import { describe, it, expect } from 'vitest';
import { orderCategories } from '../categoryOrder.js';

/** Same shape as the categories memo in QsrPosPage. */
function qsrTabs(menuItems, categoryOrder) {
  const cats = orderCategories(menuItems.map((i) => i.category), categoryOrder);
  const hasCombos = menuItems.some((i) => i.isCombo);
  return ['All', ...cats, ...(hasCombos ? ['Combos'] : [])];
}

const items = [
  { category: 'Pizza' },
  { category: 'Breakfast' },
  { category: 'Cold Coffee' },
];

describe('QsrPos category tabs', () => {
  it('is alphabetical by default, with All pinned first', () => {
    expect(qsrTabs(items)).toEqual(['All', 'Breakfast', 'Cold Coffee', 'Pizza']);
  });

  it('follows the owner arrangement shared with the spot-map POS', () => {
    expect(qsrTabs(items, ['Pizza', 'Cold Coffee', 'Breakfast']))
      .toEqual(['All', 'Pizza', 'Cold Coffee', 'Breakfast']);
  });

  it('keeps All first and Combos last regardless of the arrangement', () => {
    // A stored order containing these would otherwise be able to move or
    // duplicate the synthetic tabs.
    const withCombo = [...items, { category: 'Pizza', isCombo: true }];
    const tabs = qsrTabs(withCombo, ['Combos', 'All', 'Pizza']);
    expect(tabs[0]).toBe('All');
    expect(tabs[tabs.length - 1]).toBe('Combos');
    expect(tabs.filter((t) => t === 'All')).toHaveLength(1);
    expect(tabs.filter((t) => t === 'Combos')).toHaveLength(1);
  });

  it('adds Combos only when a combo item exists', () => {
    expect(qsrTabs(items)).not.toContain('Combos');
    expect(qsrTabs([...items, { category: 'Pizza', isCombo: true }])).toContain('Combos');
  });

  it('puts an unarranged category after the arranged ones', () => {
    expect(qsrTabs(items, ['Pizza'])).toEqual(['All', 'Pizza', 'Breakfast', 'Cold Coffee']);
  });
});
