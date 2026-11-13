/**
 * B9.7 (#225): leak watch. Detection is the easy half — what is pinned here is
 * that the note never describes the person who will read it.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  leakLines, DISCOUNT_COUNT_THRESHOLD, CANCEL_THRESHOLD, REMOVED_THRESHOLD,
  DRAWER_GAP_RUPEES, MAX_LINES,
} from '../sources/leakWatch.js';
import { checkDigits } from '../composer/digitGuard.js';

const person = (over = {}) => ({
  name: 'Ramesh', isOwner: false, bills: 40, revenue: 40000,
  discountTotal: 0, discounted: 0, cancelled: 0, removed: 0, ...over,
});
const drawer = (over = {}) => ({ variance: 0, closedByName: 'Sunita', autoClosed: false, ...over });

describe('leakLines', () => {
  test('a fixture shift with six discounts triggers it', () => {
    const out = leakLines({ byPerson: [person({ discounted: 6, discountTotal: 2400 })] });
    assert.equal(out.length, 1);
    assert.match(out[0].body, /Ramesh ne aaj 6 bill par discount diya — ₹2,400/);
    assert.equal(out[0].facts.kind, 'discount_count');
  });

  test('a normal shift does not', () => {
    const out = leakLines({
      byPerson: [person({ discounted: DISCOUNT_COUNT_THRESHOLD - 1, discountTotal: 400 })],
      drawers: [drawer()],
    });
    assert.deepEqual(out, []);
  });

  test('a quiet day with nothing at all is silence', () => {
    assert.deepEqual(leakLines({}), []);
    assert.deepEqual(leakLines({ byPerson: [person()], drawers: [drawer()] }), []);
  });

  // --- the part that matters -----------------------------------------------
  test('NEVER about the owner reading it, however bad the number', () => {
    const out = leakLines({
      byPerson: [person({ name: 'Boss', isOwner: true, discounted: 40, discountTotal: 90000, cancelled: 20, removed: 20 })],
    });
    assert.deepEqual(out, [], 'Chotu does not tell someone about themselves in the third person');
  });

  test('an unnamed till is not a person and is never accused', () => {
    const out = leakLines({ byPerson: [person({ name: '', discounted: 9 }), person({ name: null, cancelled: 9 })] });
    assert.deepEqual(out, []);
  });

  test('the owner being flagged does not hide a real one beside them', () => {
    const out = leakLines({
      byPerson: [
        person({ name: 'Boss', isOwner: true, discounted: 40, discountTotal: 90000 }),
        person({ name: 'Ramesh', discounted: 7, discountTotal: 3000 }),
      ],
    });
    assert.equal(out.length, 1);
    assert.match(out[0].body, /Ramesh/);
  });

  // --- the other signals ---------------------------------------------------
  test('a big discount share counts even when the bill count is low', () => {
    const out = leakLines({ byPerson: [person({ bills: 8, revenue: 18000, discountTotal: 2000, discounted: 3 })] });
    assert.equal(out[0].facts.kind, 'discount_share');
    assert.match(out[0].body, /10% discount mein gaya/);
  });

  test('a share on two bills is not a pattern', () => {
    const out = leakLines({ byPerson: [person({ bills: 2, revenue: 1000, discountTotal: 900, discounted: 2 })] });
    assert.deepEqual(out, []);
  });

  test('cancels past the threshold', () => {
    const out = leakLines({ byPerson: [person({ cancelled: CANCEL_THRESHOLD })] });
    assert.equal(out[0].facts.kind, 'cancels');
    assert.match(out[0].body, /4 bill cancel kiye/);
  });

  test('items pulled off bills after they were punched', () => {
    const out = leakLines({ byPerson: [person({ removed: REMOVED_THRESHOLD })] });
    assert.equal(out[0].facts.kind, 'removed');
  });

  test('a short drawer, with whoever closed it', () => {
    const out = leakLines({ drawers: [drawer({ variance: -1500 })] });
    assert.equal(out[0].facts.kind, 'drawer_gap');
    assert.match(out[0].body, /Sunita ke drawer mein ₹1,500 kam nikla/);
  });

  test('a drawer nobody closed by name still reports the gap', () => {
    const out = leakLines({ drawers: [drawer({ variance: -1500, closedByName: null })] });
    assert.match(out[0].body, /^Drawer ₹1,500 kam nikla/);
  });

  test('a drawer that is OVER is not a leak', () => {
    assert.deepEqual(leakLines({ drawers: [drawer({ variance: 5000 })] }), []);
  });

  test('a gap under the threshold is a rounding error, not a question', () => {
    assert.deepEqual(leakLines({ drawers: [drawer({ variance: -(DRAWER_GAP_RUPEES - 1) })] }), []);
  });

  test('an auto-closed drawer says nothing — nobody counted that cash', () => {
    // autoClosed mirrors actual to expected, so its variance is zero by
    // construction. Reporting it would be reporting the cron, not the till.
    assert.deepEqual(leakLines({ drawers: [drawer({ variance: -9000, autoClosed: true })] }), []);
  });

  test('a missing variance is unknown, not zero and not a leak', () => {
    for (const variance of [null, undefined, NaN, 'x']) {
      assert.deepEqual(leakLines({ drawers: [drawer({ variance })] }), [], String(variance));
    }
  });

  // --- the cap -------------------------------------------------------------
  test('two lines at most, worst first — six is a report and nobody acts on a report', () => {
    const out = leakLines({
      byPerson: [
        person({ name: 'A', discounted: 7, discountTotal: 3000 }),
        person({ name: 'B', cancelled: 9 }),
        person({ name: 'C', removed: 9 }),
      ],
      drawers: [drawer({ variance: -8000 })],
    });
    assert.equal(out.length, MAX_LINES);
    assert.equal(out[0].facts.kind, 'drawer_gap', 'missing cash outranks a discount');
  });

  test('the digit guard accepts every line shape', () => {
    const cases = [
      { byPerson: [person({ discounted: 6, discountTotal: 2400 })] },
      { byPerson: [person({ bills: 8, revenue: 18000, discountTotal: 2000, discounted: 3 })] },
      { byPerson: [person({ cancelled: 5 })] },
      { byPerson: [person({ removed: 5 })] },
      { drawers: [drawer({ variance: -1500 })] },
    ];
    for (const c of cases) {
      const [l] = leakLines(c);
      assert.ok(l, JSON.stringify(c));
      const verdict = checkDigits(l.body, { bodies: [l.body], facts: [l.facts] }, { tz: 'Asia/Kolkata' });
      assert.equal(verdict.ok, true, `${l.body} -> ${JSON.stringify(verdict)}`);
    }
  });

  test('no emoji, in any language', () => {
    for (const lang of ['hinglish', 'en', 'hi']) {
      const [l] = leakLines({ byPerson: [person({ discounted: 6, discountTotal: 2400 })], lang });
      assert.ok(!/[\p{Extended_Pictographic}]/u.test(l.body), lang);
    }
  });
});
