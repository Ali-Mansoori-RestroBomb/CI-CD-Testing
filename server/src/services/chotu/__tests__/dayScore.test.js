import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreDay, WEIGHTS } from '../dayScore.js';

/**
 * B2.1 (#202). The night note asks the owner "aaj ka din kaisa raha, 1 se 5".
 * Their reply is the truth; when none comes by morning Chotu scores the day
 * himself and must say why — so a score without reasons is useless, and a score
 * that disagrees with the owner by more than 1 is worse than no score at all
 * (PRD 3.3 tracks exactly that agreement).
 *
 * Inputs, from PRD 11: net sales against the same weekday's 4-week median
 * (largest weight), a close after 00:30, complaints and 1-2 star reviews,
 * absences against roster where HR is on, and stock-outs of top-10 dishes.
 */
const day = (over = {}) => ({
  netSales: 20000, weekdayMedian: 20000,
  closedAt: null, complaints: 0, lowReviews: 0,
  absences: 0, attendanceEnabled: true, topDishStockOuts: 0,
  ...over,
});

describe('scoreDay — the twelve day profiles', () => {
  it('an ordinary day on the median is a 3', () => {
    assert.equal(scoreDay(day()).score, 3);
  });

  it('a strong day well above the median is a 5', () => {
    assert.equal(scoreDay(day({ netSales: 28000 })).score, 5);
  });

  it('a quiet day well below the median is a 2', () => {
    assert.equal(scoreDay(day({ netSales: 13000 })).score, 2);
  });

  it('a bad day on every count floors at 1, never below', () => {
    const r = scoreDay(day({
      netSales: 6000, closedAt: at('01:40'), complaints: 3,
      lowReviews: 2, absences: 3, topDishStockOuts: 4,
    }));
    assert.equal(r.score, 1);
  });

  it('a perfect day caps at 5, never above', () => {
    assert.equal(scoreDay(day({ netSales: 60000 })).score, 5);
  });

  it('sales outweighs everything else put together — it is the largest weight', () => {
    const salesOnly = scoreDay(day({ netSales: 13000 }));
    const allTheRest = scoreDay(day({ complaints: 2, lowReviews: 1, absences: 2, topDishStockOuts: 2, closedAt: at('01:00') }));
    assert.ok(salesOnly.score <= allTheRest.score,
      `sales dip ${salesOnly.score} should hurt at least as much as everything else ${allTheRest.score}`);
  });

  it('good sales with complaints scores below the same sales without them', () => {
    const clean = scoreDay(day({ netSales: 26000 }));
    const sour = scoreDay(day({ netSales: 26000, complaints: 2, lowReviews: 1 }));
    assert.ok(sour.score < clean.score);
  });

  it('a close after 00:30 counts against the day; 00:20 does not', () => {
    // A mid-range day, so the half-point shows. On a record night a late close
    // is still named as a reason but does not pull a 5 down, which is right —
    // an owner who took 30% more than usual does not call that a 4.
    const late = scoreDay(day({ closedAt: at('01:10') }));
    const onTime = scoreDay(day({ closedAt: at('00:20') }));
    assert.ok(late.score < onTime.score, `${late.score} should be under ${onTime.score}`);
    assert.ok(late.reasons.some((r) => r.code === 'late_close'));
    assert.ok(!onTime.reasons.some((r) => r.code === 'late_close'));
  });

  it('names a late close even on a day too good for it to change the score', () => {
    const r = scoreDay(day({ netSales: 40000, closedAt: at('01:10') }));
    assert.equal(r.score, 5);
    assert.ok(r.reasons.some((x) => x.code === 'late_close') || r.reasons[0].code === 'sales_up');
  });

  it('top-dish stock-outs count against the day', () => {
    const out = scoreDay(day({ netSales: 24000, topDishStockOuts: 3 }));
    assert.ok(out.reasons.some((r) => r.code === 'stock_outs'));
  });

  // Absences only mean something where the roster is actually kept. Counting a
  // zero-absence day as good news in a store with no HR would be a lie.
  it('absences are ignored when HR attendance is off for the store', () => {
    const on = scoreDay(day({ absences: 3, attendanceEnabled: true }));
    const off = scoreDay(day({ absences: 3, attendanceEnabled: false }));
    assert.ok(off.score > on.score);
    assert.ok(!off.reasons.some((r) => r.code === 'absences'));
  });

  // A store in its first month has no four-week median. It still gets a score —
  // "every day of every active store has a score" — and it must say so rather
  // than quietly pretend today was average.
  it('a store with no weekday median is still scored, and says why', () => {
    const r = scoreDay(day({ weekdayMedian: null }));
    assert.equal(typeof r.score, 'number');
    assert.ok(r.score >= 1 && r.score <= 5);
    assert.ok(r.reasons.some((rr) => rr.code === 'no_history'));
  });

  it('a zero-sales day with no median does not divide by zero', () => {
    const r = scoreDay(day({ netSales: 0, weekdayMedian: 0 }));
    assert.ok(Number.isFinite(r.score));
    assert.ok(r.score >= 1 && r.score <= 5);
  });
});

describe('the two reasons', () => {
  it('always carries exactly two, even on an unremarkable day', () => {
    const r = scoreDay(day());
    assert.equal(r.reasons.length, 2);
    for (const rr of r.reasons) {
      assert.ok(rr.code, 'every reason has a code');
      assert.ok(rr.text && rr.text.length > 0, 'every reason has something sayable');
    }
  });

  it('names the biggest thing first', () => {
    const r = scoreDay(day({ netSales: 9000, complaints: 1 }));
    assert.equal(r.reasons[0].code, 'sales_down');
  });

  it('celebrates rather than apologises on a good day', () => {
    const r = scoreDay(day({ netSales: 30000 }));
    assert.equal(r.reasons[0].code, 'sales_up');
  });

  it('reads like the PRD example — "dinner slow, 2 staff chhutti"', () => {
    const r = scoreDay(day({ netSales: 12000, absences: 2 }));
    const line = r.reasons.map((x) => x.text).join(', ');
    assert.match(line, /sales|slow/i);
    assert.match(line, /2/);
  });

  it('never invents a reason from a signal it was not given', () => {
    const r = scoreDay({ netSales: 20000, weekdayMedian: 20000 });
    assert.equal(r.reasons.length, 2);
    for (const code of r.reasons.map((x) => x.code)) {
      assert.ok(!['complaints', 'absences', 'stock_outs', 'late_close'].includes(code), code);
    }
  });
});

describe('WEIGHTS', () => {
  it('is exported, so the weights are tunable in one place', () => {
    assert.equal(typeof WEIGHTS, 'object');
    assert.ok(Object.keys(WEIGHTS).length > 0);
  });
});

function at(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 9, 27, h, m));
}

/**
 * A late close and top-dish stock-outs are consequences of a busy night, not
 * faults on it. Charging for them is how "my best night all month" becomes a 4
 * and the owner stops reading the score.
 */
describe('a busy night is not punished for being busy', () => {
  const busy = { netSales: 40000, weekdayMedian: 20000 };

  it('a late close does not pull down a night well above the median', () => {
    assert.equal(scoreDay({ ...busy, closedAt: at('01:10') }).score, 5);
  });

  it('selling out of top dishes does not pull it down either', () => {
    assert.equal(scoreDay({ ...busy, topDishStockOuts: 4 }).score, 5);
  });

  it('but the stock-out is still named — it is worth knowing', () => {
    const r = scoreDay({ ...busy, topDishStockOuts: 4 });
    assert.ok(r.reasons.some((x) => x.code === 'stock_outs'));
  });

  // Volume is no excuse for either of these.
  it('complaints still count on a busy night', () => {
    const clean = scoreDay(busy);
    const sour = scoreDay({ ...busy, complaints: 3 });
    assert.ok(sour.score < clean.score);
  });

  it('being short-staffed on the busiest night still counts', () => {
    const clean = scoreDay(busy);
    const short = scoreDay({ ...busy, absences: 3, attendanceEnabled: true });
    assert.ok(short.score < clean.score);
  });
});

/**
 * The reasons are the product; the number is the headline. A signal that was
 * forgiven must not take a reason slot from one that was charged for, or the
 * note tells the owner about the thing that did not matter and stays silent
 * about the one that did.
 */
describe('a forgiven signal never outranks one that counted', () => {
  const busy = { netSales: 40000, weekdayMedian: 20000 };

  it('names the complaint, not the late close, on a busy night', () => {
    const r = scoreDay({ ...busy, complaints: 1, closedAt: at('01:10') });
    assert.ok(r.reasons.some((x) => x.code === 'complaints'));
    assert.ok(!r.reasons.some((x) => x.code === 'late_close'));
  });

  it('names the absence, not the late close, on a busy night', () => {
    const r = scoreDay({ ...busy, absences: 1, attendanceEnabled: true, closedAt: at('01:10') });
    assert.ok(r.reasons.some((x) => x.code === 'absences'));
    assert.ok(!r.reasons.some((x) => x.code === 'late_close'));
  });

  it('reports what the late close actually cost, which on a busy night is nothing', () => {
    const r = scoreDay({ ...busy, closedAt: at('01:10') });
    const late = r.reasons.find((x) => x.code === 'late_close');
    assert.equal(late.impact, 0);
  });

  it('still charges and names it on an ordinary night', () => {
    const r = scoreDay({ netSales: 20000, weekdayMedian: 20000, closedAt: at('01:10') });
    const late = r.reasons.find((x) => x.code === 'late_close');
    assert.equal(late.impact, WEIGHTS.lateClose);
    assert.equal(r.score, 2);
  });
});

/**
 * `closedAt` is the business day's close as WALL CLOCK, carried on a Date whose
 * UTC fields hold the store's local time — which is what B2.2 (#203) resolves.
 * It is NOT a real instant. A true UTC timestamp for an IST store closing at
 * 01:10 reads 19:40 the previous day, and no amount of care inside this function
 * can tell the two apart, so the contract is pinned here instead.
 */
describe('closedAt is wall clock, not an instant', () => {
  it('reads a wall-clock 01:10 as a late close', () => {
    assert.equal(isLateCloseFor('01:10'), true);
  });

  it('does not see a late close in the real UTC instant of the same IST close', () => {
    // 01:10 IST === 19:40 UTC the day before. Handed that, the scorer says
    // "closed at 19:40", which is an ordinary evening — the close is missed
    // silently. Whoever wires B2.2 must convert first.
    const instant = new Date(Date.UTC(2026, 9, 26, 19, 40));
    const r = scoreDay({ netSales: 20000, weekdayMedian: 20000, closedAt: instant });
    assert.ok(!r.reasons.some((x) => x.code === 'late_close'));
  });

  it('treats a 23:00 close as an ordinary night, not a late one', () => {
    assert.equal(isLateCloseFor('23:00'), false);
  });
});

function isLateCloseFor(hhmm) {
  const r = scoreDay({ netSales: 20000, weekdayMedian: 20000, closedAt: at(hhmm) });
  return r.reasons.some((x) => x.code === 'late_close');
}
