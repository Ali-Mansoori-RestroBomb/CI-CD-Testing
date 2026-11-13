// B9.4 (#222): rest nudges, staff shout-outs, wins. The arithmetic, on its own.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  streakEndingAt, shiftYmd, restLine, winLine, shoutoutLine,
  REST_STREAK_DAYS, WIN_MARGIN, MIN_SHOUTOUT_BILLS,
} from '../sources/wellbeing.js';
import { checkDigits } from '../composer/digitGuard.js';

/** The `n` days ending at `end`, inclusive. */
const run = (end, n) => Array.from({ length: n }, (_, i) => shiftYmd(end, -i));

describe('shiftYmd', () => {
  test('moves across months and years', () => {
    assert.equal(shiftYmd('2026-11-13', -1), '2026-11-12');
    assert.equal(shiftYmd('2026-12-01', -1), '2026-11-30');
    assert.equal(shiftYmd('2027-01-01', -1), '2026-12-31');
    assert.equal(shiftYmd('2026-11-13', 2), '2026-11-15');
  });
});

describe('streakEndingAt', () => {
  test('counts back from the end day', () => {
    assert.equal(streakEndingAt(run('2026-11-12', 11), '2026-11-12'), 11);
  });
  test('stops at the first gap — eleven of fourteen is not a run', () => {
    const days = [...run('2026-11-12', 3), ...run('2026-11-07', 8)];
    assert.equal(streakEndingAt(days, '2026-11-12'), 3);
  });
  test('a missing end day is a streak of zero', () => {
    assert.equal(streakEndingAt(run('2026-11-10', 9), '2026-11-12'), 0);
  });
  test('never counts past its ceiling', () => {
    assert.equal(streakEndingAt(run('2026-11-12', 90), '2026-11-12', 30), 30);
  });
  test('empty and malformed input is zero, not a throw', () => {
    for (const v of [[], null, undefined, new Set()]) assert.equal(streakEndingAt(v, '2026-11-12'), 0);
  });
});

describe('restLine', () => {
  const END = '2026-11-12';

  test('the owner who has not stopped is told so, in the second person', () => {
    const out = restLine({ ownerDays: run(END, 11), openDays: run(END, 11), endDay: END });
    assert.equal(out.facts.basis, 'owner');
    assert.equal(out.facts.streak, 11);
    assert.match(out.body, /Aap 11 din se ek din bhi nahi ruke/);
  });

  test('a shorter run says nothing — the number has to be worth saying', () => {
    assert.equal(restLine({ ownerDays: run(END, REST_STREAK_DAYS - 1), openDays: run(END, 30), endDay: END }), null);
  });

  test('no owner signal at all: the claim becomes one about the SHOP', () => {
    const out = restLine({ ownerDays: [], openDays: run(END, 14), endDay: END });
    assert.equal(out.facts.basis, 'shop');
    assert.match(out.body, /Dukaan 14 din se lagatar khuli hai/);
    assert.ok(!/Aap/.test(out.body), 'never claims the person did not rest');
  });

  test('an owner who DID rest is not told they did not, however long the shop stayed open', () => {
    // Four drawers this month, then a break. The shop ran; the owner did not.
    const out = restLine({
      ownerDays: run('2026-11-04', 4),
      openDays: run(END, 30),
      endDay: END,
    });
    assert.equal(out, null);
  });

  test('neither streak long enough: silence', () => {
    assert.equal(restLine({ ownerDays: [], openDays: run(END, 3), endDay: END }), null);
  });

  test('all three languages, no emoji', () => {
    for (const lang of ['hinglish', 'en', 'hi']) {
      const out = restLine({ ownerDays: run(END, 11), openDays: run(END, 11), endDay: END, lang });
      assert.ok(out.body.length > 10, lang);
      assert.ok(!/[\p{Extended_Pictographic}]/u.test(out.body), lang);
    }
  });
});

describe('winLine', () => {
  test('a day well past its own weekday is a win', () => {
    const out = winLine({ netSales: 60000, weekdayMedian: 50000 });
    assert.equal(out.facts.over, 0.2);
    assert.match(out.body, /20% zyada/);
  });

  test('an ordinary day is not', () => {
    assert.equal(winLine({ netSales: 50000 * (1 + WIN_MARGIN) - 1, weekdayMedian: 50000 }), null);
    assert.equal(winLine({ netSales: 40000, weekdayMedian: 50000 }), null);
  });

  test('no history to judge by, no claim', () => {
    for (const weekdayMedian of [null, undefined, 0, NaN]) {
      assert.equal(winLine({ netSales: 99999, weekdayMedian }), null, String(weekdayMedian));
    }
    assert.equal(winLine({ netSales: null, weekdayMedian: 50000 }), null);
  });

  test('naming the weekday makes the comparison checkable', () => {
    const out = winLine({ netSales: 60000, weekdayMedian: 50000, weekdayName: 'Tuesday' });
    assert.match(out.body, /Tuesday/);
  });

  test('the digit guard accepts it', () => {
    const out = winLine({ netSales: 60000, weekdayMedian: 50000 });
    assert.equal(checkDigits(out.body, { bodies: [out.body], facts: [out.facts] }, { tz: 'Asia/Kolkata' }).ok, true);
  });
});

describe('shoutoutLine', () => {
  const staff = (name, bills) => ({ name, bills });

  test('the top biller of the week, by name and number', () => {
    const out = shoutoutLine({ byStaff: [staff('Ramesh', 142), staff('Sunita', 98)] });
    assert.match(out.body, /Ramesh ne is hafte sabse zyada bill banaye — 142/);
    assert.equal(out.facts.runnerUp, 98);
  });

  test('one person is not "the most"', () => {
    assert.equal(shoutoutLine({ byStaff: [staff('Ramesh', 142)] }), null);
  });

  test('a tie is not a shout-out', () => {
    assert.equal(shoutoutLine({ byStaff: [staff('Ramesh', 50), staff('Sunita', 50)] }), null);
  });

  test('too few bills and it is just whoever was on that week', () => {
    const n = MIN_SHOUTOUT_BILLS - 1;
    assert.equal(shoutoutLine({ byStaff: [staff('Ramesh', n), staff('Sunita', n - 1)] }), null);
  });

  test('unnamed staff are not praised by the empty string', () => {
    assert.equal(shoutoutLine({ byStaff: [staff('', 142), staff(null, 98)] }), null);
  });

  test('nothing to rank is silence, never a throw', () => {
    for (const v of [[], null, undefined]) assert.equal(shoutoutLine({ byStaff: v }), null);
  });
});
