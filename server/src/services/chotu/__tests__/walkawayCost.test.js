// B9.9 (#227): what the queue cost today. Pure arithmetic, argued with directly.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { walkawayNote, MIN_WALKAWAYS, QUOTE_TOLERANCE_MIN } from '../sources/walkawayCost.js';
import { checkDigits } from '../composer/digitGuard.js';

const ist = (hhmm) => new Date(`2026-11-12T${hhmm}:00+05:30`);
const left = (partySize, at = '20:30') => ({
  status: 'cancelled', cancelReason: 'customer_left', partySize,
  createdAt: ist(at), cancelledAt: ist(at),
});
const sat = (partySize, quoted, waitedMin) => ({
  status: 'seated', partySize, quotedWaitMinutes: quoted,
  createdAt: ist('19:00'), seatedAt: new Date(ist('19:00').getTime() + waitedMin * 60000),
});

describe('walkawayNote', () => {
  test('a quiet queue says nothing', () => {
    for (const n of [0, 1, MIN_WALKAWAYS - 1]) {
      const walkaways = Array.from({ length: n }, () => left(2));
      assert.equal(walkawayNote({ walkaways, bills: 50, revenue: 50000 }), null, `${n}`);
    }
  });

  test('seven walk-aways yield the cost note', () => {
    const walkaways = Array.from({ length: 7 }, () => left(2));
    const seated = Array.from({ length: 10 }, () => sat(2, 20, 20));
    // 40 bills, ₹48,000 => ₹1,200 a bill; parties of 2 => ₹600 a head; 14 covers.
    const out = walkawayNote({ walkaways, seated, bills: 40, revenue: 48000 });
    assert.ok(out);
    assert.equal(out.facts.walkaways, 7);
    assert.equal(out.facts.coversLost, 14);
    assert.equal(out.facts.basis, 'per_head');
    assert.equal(out.facts.cost, 8400);
    assert.match(out.body, /7 party bina khaye chali gayi/);
    assert.match(out.body, /₹8,400/);
    assert.equal(out.severity, 'attention');
  });

  test('bigger parties cost more than small ones, at the same count', () => {
    const seated = Array.from({ length: 10 }, () => sat(2, 20, 20));
    const base = { seated, bills: 40, revenue: 48000 };
    const small = walkawayNote({ ...base, walkaways: Array.from({ length: 4 }, () => left(2)) });
    const big = walkawayNote({ ...base, walkaways: Array.from({ length: 4 }, () => left(6)) });
    assert.ok(big.facts.cost > small.facts.cost);
    assert.equal(big.facts.cost, small.facts.cost * 3);
  });

  test('NO money figure when the day sold nothing — a guess here is how Chotu stops being believed', () => {
    const out = walkawayNote({ walkaways: Array.from({ length: 5 }, () => left(2)), seated: [], bills: 0, revenue: 0 });
    assert.equal(out.facts.cost, null);
    assert.equal(out.facts.basis, 'none');
    assert.match(out.body, /5 party bina khaye chali gayi\./);
    assert.ok(!/₹/.test(out.body), 'no rupee figure at all');
  });

  test('party sizes missing: counts parties instead, and says so', () => {
    const walkaways = Array.from({ length: 4 }, () => left(undefined));
    const out = walkawayNote({ walkaways, seated: [], bills: 40, revenue: 48000 });
    assert.equal(out.facts.basis, 'per_bill');
    assert.equal(out.facts.cost, 4800); // ₹1,200 a bill x 4 parties
  });

  test('one missing party size drops the whole note to the per-bill basis', () => {
    // Half a per-head sum is worse than an honest per-party one.
    const walkaways = [left(2), left(4), left(undefined), left(2)];
    const out = walkawayNote({ walkaways, seated: [sat(2, 20, 20)], bills: 40, revenue: 48000 });
    assert.equal(out.facts.basis, 'per_bill');
  });

  test('a short quote is called out', () => {
    const walkaways = Array.from({ length: 5 }, () => left(2));
    const seated = Array.from({ length: 6 }, () => sat(2, 15, 40)); // quoted 15, waited 40
    const out = walkawayNote({ walkaways, seated, bills: 40, revenue: 48000 });
    assert.equal(out.facts.quoteErrorMinutes, 25);
    assert.match(out.body, /25 minute kam bataya gaya tha/);
  });

  test('a long quote too, the other way round', () => {
    const walkaways = Array.from({ length: 5 }, () => left(2));
    const seated = Array.from({ length: 6 }, () => sat(2, 45, 15));
    const out = walkawayNote({ walkaways, seated, bills: 40, revenue: 48000 });
    assert.equal(out.facts.quoteErrorMinutes, -30);
    assert.match(out.body, /30 minute zyada bataya gaya tha/);
  });

  test('a quote within tolerance is not worth a line', () => {
    const walkaways = Array.from({ length: 5 }, () => left(2));
    const seated = Array.from({ length: 6 }, () => sat(2, 20, 20 + QUOTE_TOLERANCE_MIN - 1));
    const out = walkawayNote({ walkaways, seated, bills: 40, revenue: 48000 });
    assert.ok(!/bataya gaya/.test(out.body));
  });

  test('no quotes recorded: no claim about quoting', () => {
    const walkaways = Array.from({ length: 5 }, () => left(2));
    const seated = [{ status: 'seated', partySize: 2, createdAt: ist('19:00'), seatedAt: ist('19:30') }];
    const out = walkawayNote({ walkaways, seated, bills: 40, revenue: 48000 });
    assert.equal(out.facts.quoteErrorMinutes, null);
    assert.ok(!/bataya gaya/.test(out.body));
  });

  test('a peak hour is named only when the losses actually cluster', () => {
    const clustered = [left(2, '20:10'), left(2, '20:20'), left(2, '20:40'), left(2, '14:00')];
    const spread = [left(2, '13:00'), left(2, '15:00'), left(2, '18:00'), left(2, '21:00')];
    const base = { seated: [], bills: 40, revenue: 48000 };
    assert.match(walkawayNote({ ...base, walkaways: clustered }).body, /20:00 ke aas-paas/);
    assert.ok(!/aas-paas/.test(walkawayNote({ ...base, walkaways: spread }).body));
  });

  test('three is a note worth reading; five is one worth acting on', () => {
    const base = { seated: [], bills: 40, revenue: 48000 };
    assert.equal(walkawayNote({ ...base, walkaways: Array.from({ length: 3 }, () => left(2)) }).severity, 'info');
    assert.equal(walkawayNote({ ...base, walkaways: Array.from({ length: 5 }, () => left(2)) }).severity, 'attention');
  });

  test('the digit guard accepts every shape of this note', () => {
    const cases = [
      { walkaways: Array.from({ length: 7 }, () => left(2)), seated: Array.from({ length: 6 }, () => sat(2, 15, 40)), bills: 40, revenue: 48000 },
      { walkaways: Array.from({ length: 5 }, () => left(2)), seated: [], bills: 0, revenue: 0 },
      { walkaways: [left(2, '20:10'), left(2, '20:20'), left(2, '20:40')], seated: [], bills: 40, revenue: 48000 },
    ];
    for (const c of cases) {
      const out = walkawayNote(c);
      const verdict = checkDigits(out.body, { bodies: [out.body], facts: [out.facts] }, { tz: 'Asia/Kolkata' });
      assert.equal(verdict.ok, true, `${out.body} -> ${JSON.stringify(verdict)}`);
    }
  });

  test('no emoji, in any language', () => {
    const walkaways = Array.from({ length: 7 }, () => left(2));
    for (const lang of ['hinglish', 'en', 'hi']) {
      const out = walkawayNote({ walkaways, seated: [], bills: 40, revenue: 48000, lang });
      assert.ok(!/[\p{Extended_Pictographic}]/u.test(out.body), lang);
    }
  });
});
