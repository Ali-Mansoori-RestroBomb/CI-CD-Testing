// The client keeps a hand-written mirror of the server's category key-slugging
// rule and section cap (opsCategories.js). The SERVER is the source of truth
// and enforces both; this copy only lets the builder mint a key client-side
// and hide "Add section" at the cap. When the two drift, the builder can mint
// a key the server would have slugged differently — harmless for a brand-new
// key since nothing on the server re-derives it (task-1: "generated ONCE and
// never re-derived from the label"), but a real bug the moment collision
// avoidance itself starts disagreeing, or the cap disagrees with what the
// server will actually accept.
//
// Same pattern as groupModules.test.js: import the SERVER file directly
// rather than regex-scraping it, and run the mirrored function against the
// same inputs the server's own opsCategory.service.test.js exercises, so any
// divergence in the two implementations shows up as a real assertion
// failure, not a coincidence of the fixture list.

import { describe, it, expect } from 'vitest';

import { categoryKeyFor, MAX_CATEGORIES } from '../opsCategories.js';
import {
  categoryKeyFor as serverCategoryKeyFor,
  MAX_CATEGORIES as SERVER_MAX_CATEGORIES,
} from '../../../../server/src/services/opsCategory.service.js';

describe('opsCategories mirror', () => {
  it('caps sections at the same number the server enforces', () => {
    expect(MAX_CATEGORIES).toBe(SERVER_MAX_CATEGORIES);
  });

  it('slugs a label exactly the way the server does', () => {
    // Mirrors server/src/services/opsCategory.service.test.js's own case
    // list, plus a few more — this is deliberately behavioural (same input,
    // same output) rather than a source-text comparison, since categoryKeyFor
    // is a pure function, not static config.
    const cases = [
      ['Supplier day', []],
      ['  Machine  ', []],
      ['Prep & Dispatch', []],
      ['Opening', ['opening']],
      ['Opening', ['opening', 'opening-2']],
      ['!!!', []],
      ['', []],
      ['   ', []],
      ['🎉🎉', []],
      ['Café Setup — Front of House', []],
      [undefined, []],
      [null, []],
      ['During the day', ['during-the-day', 'during-the-day-2']],
      // Review round 2, Minor 8 (disclosed as a real gap, now closed): a
      // long, awkward label. Neither `categoryKeyFor` has a length cap today
      // — but nothing in this list said so before this case existed. Add
      // `.slice(0, 30)` to ONLY the client copy and every other case above
      // still matches (all short), so the guard would stay green; this one
      // is long enough (>30 chars after slugging) that a one-sided
      // truncation actually produces a different string on each side.
      ['This section name is deliberately long enough to expose a length cap that only one side of the mirror might apply -- -- -- and some more padding besides', []],
    ];
    for (const [label, taken] of cases) {
      expect(categoryKeyFor(label, taken)).toBe(serverCategoryKeyFor(label, taken));
    }
  });

  it('never returns a key already in `taken`, matching the server rule that makes that safe to assume', () => {
    const taken = ['opening', 'opening-2', 'opening-3'];
    const key = categoryKeyFor('Opening', taken);
    expect(taken).not.toContain(key);
    expect(key).toBe(serverCategoryKeyFor('Opening', taken));
  });
});
