// B9.5 (#223): the goal the owner set, and whether today's pace reaches it.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { paceLine, daysInclusive } from '../sources/goalPace.js';
import { checkDigits } from '../composer/digitGuard.js';

const goal = (over = {}) => ({
  _id: 'g1', title: 'Is hafte 2 lakh', type: 'revenue', target: 200000,
  startDay: '2026-11-09', endDay: '2026-11-15', progress: { value: 0 }, ...over,
});
const line = (over, today = '2026-11-12') => paceLine({ goal: goal(over), today });

describe('daysInclusive', () => {
  test('counts both ends', () => {
    assert.equal(daysInclusive('2026-11-09', '2026-11-15'), 7);
    assert.equal(daysInclusive('2026-11-09', '2026-11-09'), 1);
  });
  test('a backwards or malformed span is zero, never negative', () => {
    assert.equal(daysInclusive('2026-11-15', '2026-11-09'), 0);
    assert.equal(daysInclusive('not-a-day', '2026-11-09'), 0);
  });
  test('counts across a month and a DST-free year boundary', () => {
    assert.equal(daysInclusive('2026-11-28', '2026-12-02'), 5);
    assert.equal(daysInclusive('2026-12-30', '2027-01-02'), 4);
  });
});

describe('paceLine', () => {
  test('behind: says what today has to be, not what percent is done', () => {
    // Day 4 of 7, ₹80,000 of ₹2,00,000. Straight line wants ~₹1,14,286.
    const out = line({ progress: { value: 80000 } });
    assert.equal(out.severity, 'attention');
    assert.match(out.body, /₹80,000 hua/);
    assert.match(out.body, /₹1,20,000 baaki/);
    assert.match(out.body, /4 din mein roz ₹30,000 chahiye/);
    assert.equal(out.facts.state, 'behind');
    assert.equal(out.facts.perDay, 30000);
    assert.equal(out.facts.daysLeft, 4);
  });

  test('on track: no alarm, and the rate that keeps it there', () => {
    const out = line({ progress: { value: 140000 } });
    assert.equal(out.severity, 'info');
    assert.equal(out.facts.state, 'on_track');
    assert.match(out.body, /aise hi chala to ho jayega/);
  });

  test('exactly on the straight line counts as on track, not behind', () => {
    // Day 4 of 7 => 4/7 of ₹2,00,000.
    const out = line({ progress: { value: 200000 * (4 / 7) } });
    assert.equal(out.facts.state, 'on_track');
  });

  test('reached: a win, not a nag', () => {
    const out = line({ progress: { value: 200000 } });
    assert.equal(out.facts.state, 'done');
    assert.equal(out.severity, 'info');
    assert.match(out.body, /pura ho gaya/);
  });

  test('over target still reads as done', () => {
    assert.equal(line({ progress: { value: 250000 } }).facts.state, 'done');
  });

  test('the last day says so instead of quoting a daily rate', () => {
    const out = paceLine({ goal: goal({ progress: { value: 170000 } }), today: '2026-11-15' });
    assert.equal(out.facts.state, 'last_day');
    assert.match(out.body, /aaj aakhri din/);
    assert.match(out.body, /₹30,000 baaki/);
  });

  test('a goal that has not started yet is not a plan for today', () => {
    assert.equal(paceLine({ goal: goal(), today: '2026-11-08' }), null);
  });

  test('a goal whose window has passed is the Monday review\'s business', () => {
    assert.equal(paceLine({ goal: goal(), today: '2026-11-16' }), null);
  });

  test('a goal with no usable target says nothing at all', () => {
    for (const target of [null, 0, -5, undefined, 'lots']) {
      assert.equal(line({ target }), null, String(target));
    }
  });

  test('a malformed window says nothing rather than dividing by zero', () => {
    assert.equal(line({ startDay: '2026-11-15', endDay: '2026-11-09' }), null);
  });

  test('missing progress reads as zero, not as a crash', () => {
    const out = line({ progress: undefined });
    assert.equal(out.facts.value, 0);
    assert.equal(out.facts.state, 'behind');
  });

  test('every number the SOURCE wrote is in the facts', () => {
    // The owner's own title ("Is hafte 2 lakh") carries its own digits and is
    // not this source's to justify — only what the arithmetic produced is.
    const g = goal({ progress: { value: 80000 } });
    const out = paceLine({ goal: g, today: '2026-11-12' });
    const written = out.body.replace(g.title, '');
    const inFacts = new Set(Object.values(out.facts).map((v) => Math.round(Number(v))).filter(Number.isFinite));
    // `\d[\d,]*`, not `[\d,]+`: a lone comma would match and read as zero.
    for (const token of written.match(/\d[\d,]*/g) || []) {
      const n = Number(token.replace(/,/g, ''));
      assert.ok(inFacts.has(n), `${n} is in the line but not the facts`);
    }
  });

  test('the composer\'s digit guard accepts the line as written', () => {
    // The real contract: whatever the LLM is allowed to rephrase this into is
    // checked against bodies + facts. If the line itself cannot pass, every
    // message carrying it silently falls back to the template.
    for (const value of [0, 80000, 140000, 200000]) {
      const out = paceLine({ goal: goal({ progress: { value } }), today: '2026-11-12' });
      if (!out) continue;
      const verdict = checkDigits(out.body, { bodies: [out.body], facts: [out.facts] }, { tz: 'Asia/Kolkata' });
      assert.equal(verdict.ok, true, `${value}: ${JSON.stringify(verdict)}`);
    }
  });

  test('the three languages all produce a line', () => {
    for (const lang of ['hinglish', 'en', 'hi']) {
      const out = paceLine({ goal: goal({ progress: { value: 80000 } }), today: '2026-11-12', lang });
      assert.ok(out.body.length > 10, lang);
      assert.ok(!/[\p{Extended_Pictographic}]/u.test(out.body), lang);
    }
  });
});
