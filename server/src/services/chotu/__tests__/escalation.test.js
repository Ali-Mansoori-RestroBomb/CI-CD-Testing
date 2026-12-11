// B3.2 (#206): an operational alert goes to the manager first; the owner hears
// it only if nothing was done within the hour, phrased as follow-through.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { planEscalations, ESCALATION } from '../escalation.js';
import { planDeliveries } from '../rules.js';

const TZ = 'Asia/Kolkata';
const ist = (hhmm, ymd = '2026-10-20') => new Date(`${ymd}T${hhmm}:00+05:30`);
const plusMin = (d, m) => new Date(d.getTime() + m * 60e3);

const outlets = {
  A: { tz: TZ, tier: 'full' },
  B: { tz: TZ, tier: 'full' },
  L: { tz: TZ, tier: 'light' },
};

let n = 0;
const note = (o = {}) => ({
  _id: `n${(n += 1)}`, restaurantId: 'A', staffId: 'm1', role: 'manager', kind: 'alert',
  topic: 'stock', severity: 'urgent', body: 'Paneer 7:40 pe khatam hua.', lang: 'hinglish',
  facts: { at: '7:40' }, businessDay: '2026-10-20', dedupeKey: 'stockout:paneer',
  status: 'unread', createdAt: ist('17:00'), delivered: { app: null, whatsapp: null },
  readAt: null, escalatedAt: null, ...o,
});
const plan = (notes, now) => planEscalations({ notes, outlets, now });

describe('the 60-minute path, on a fake clock', () => {
  const told = ist('17:10');
  const n1 = note({ delivered: { app: null, whatsapp: told } });

  test('the window defaults to 60 minutes', () => {
    assert.equal(ESCALATION.windowMinutes, 60);
  });

  test('nothing reaches the owner at 59 minutes', () => {
    const out = plan([n1], plusMin(told, 59));
    assert.deepEqual(out.items, []);
    assert.deepEqual(out.marks, []);
  });

  test('at 60 minutes the owner gets one follow-through item', () => {
    const now = plusMin(told, 60);
    const out = plan([n1], now);
    assert.equal(out.items.length, 1);
    const [i] = out.items;
    assert.equal(i.audience, 'owner');
    assert.equal(i.kind, 'alert');
    assert.equal(i.outletId, 'A');
    assert.equal(i.topic, 'stock');
    assert.equal(i.tier, 'full');
    assert.equal(i.escalatedFromNoteId, n1._id);
    assert.deepEqual(out.marks, [{ noteIds: [n1._id], escalatedAt: now }]);
  });

  test('once marked escalated, a later sweep does not escalate again', () => {
    const marked = { ...n1, escalatedAt: plusMin(told, 60) };
    assert.deepEqual(plan([marked], plusMin(told, 75)).items, []);
  });

  test('done inside the hour: the owner never hears of it', () => {
    const done = { ...n1, status: 'done', doneAt: plusMin(told, 30) };
    for (const m of [60, 120, 600]) assert.deepEqual(plan([done], plusMin(told, m)).items, []);
  });

  test('read or snoozed is not done: it still escalates', () => {
    for (const status of ['read', 'snoozed']) {
      assert.equal(plan([{ ...n1, status }], plusMin(told, 60)).items.length, 1, status);
    }
  });

  test('the clock starts when the manager was told, not when the note was made', () => {
    // Made at 17:00 but held by the manager's quiet hours until WhatsApp at 18:00.
    const late = note({ delivered: { app: null, whatsapp: ist('18:00') } });
    assert.equal(plan([late], ist('18:59')).items.length, 0);
    assert.equal(plan([late], ist('19:00')).items.length, 1);
  });

  test('the earliest of app, WhatsApp and read counts as told', () => {
    const seen = note({ delivered: { app: ist('17:05'), whatsapp: ist('17:40') }, readAt: ist('17:20') });
    assert.equal(plan([seen], ist('18:05')).items.length, 1);
  });

  test('a custom window is honoured', () => {
    const out = planEscalations({ notes: [n1], outlets, now: plusMin(told, 30), windowMinutes: 30 });
    assert.equal(out.items.length, 1);
  });
});

describe('what escalates', () => {
  const now = ist('19:00');

  test('only manager alerts: owner notes, morning and night notes stay put', () => {
    const notes = [
      note({ role: 'owner', dedupeKey: 'a' }),
      note({ kind: 'morning', dedupeKey: 'b' }),
      note({ kind: 'night', dedupeKey: 'c' }),
    ];
    assert.deepEqual(plan(notes, now).items, []);
  });

  test('a light-tier outlet has no managers to escalate from', () => {
    assert.deepEqual(plan([note({ restaurantId: 'L' })], now).items, []);
  });

  test('an outlet the caller did not describe is skipped, not guessed', () => {
    assert.deepEqual(plan([note({ restaurantId: 'X' })], now).items, []);
  });

  test('two managers holding the same fact escalate it once, and both copies are marked', () => {
    const a = note({ staffId: 'm1' });
    const b = note({ staffId: 'm2' });
    const out = plan([a, b], now);
    assert.equal(out.items.length, 1);
    assert.deepEqual(out.marks[0].noteIds.sort(), [a._id, b._id].sort());
  });

  test('with two managers, the clock starts at whoever was told first', () => {
    const a = note({ staffId: 'm1', delivered: { app: null, whatsapp: ist('17:10') } });
    const b = note({ staffId: 'm2', delivered: { app: null, whatsapp: ist('17:50') } });
    const [i] = plan([a, b], ist('18:10')).items;
    assert.equal(i.facts.toldAt, '17:10');
  });

  test('if either manager marked it done, it does not escalate', () => {
    const out = plan([note({ staffId: 'm1' }), note({ staffId: 'm2', status: 'done' })], now);
    assert.deepEqual(out.items, []);
  });

  test('the same fact on two different days is two escalations', () => {
    const out = plan([
      note({ businessDay: '2026-10-19', createdAt: ist('17:00', '2026-10-19') }),
      note({ businessDay: '2026-10-20' }),
    ], now);
    assert.equal(out.items.length, 2);
    assert.notEqual(out.items[0].dedupeKey, out.items[1].dedupeKey);
  });

  test('an urgent alert ranks above an attention one for dedupe', () => {
    const [u] = plan([note({ severity: 'urgent' })], now).items;
    const [a] = plan([note({ severity: 'attention', dedupeKey: 'k2' })], now).items;
    assert.ok(u.level > a.level);
  });
});

describe('follow-through wording', () => {
  test('says when the manager was told, in the store\'s clock, instead of only repeating the alert', () => {
    const n1 = note({ delivered: { app: null, whatsapp: ist('17:10') } });
    const [i] = plan([n1], ist('18:10')).items;
    assert.equal(i.body, 'Paneer 7:40 pe khatam hua. Manager ko 17:10 pe bataya tha, abhi tak hua nahi.');
  });

  test('every digit in the wording is in its facts (for the B4.2 digit guard)', () => {
    const n1 = note({ delivered: { app: null, whatsapp: ist('17:10') } });
    const [i] = plan([n1], ist('18:10')).items;
    assert.equal(i.facts.toldAt, '17:10');
    assert.equal(i.facts.at, '7:40');
  });

  test('never told: it says the alert has not reached the manager', () => {
    const [i] = plan([note()], ist('18:00')).items;
    assert.equal(i.body, 'Paneer 7:40 pe khatam hua. Manager tak abhi nahi pahuncha.');
    assert.equal(i.facts.toldAt, undefined);
  });

  test('English and Hindi variants follow the note\'s language', () => {
    const told = { app: null, whatsapp: ist('17:10') };
    const [en] = plan([note({ lang: 'en', body: 'Paneer ran out at 7:40.', delivered: told })], ist('18:10')).items;
    const [hi] = plan([note({ lang: 'hi', body: 'पनीर 7:40 पे खत्म हुआ।', delivered: told, dedupeKey: 'h' })], ist('18:10')).items;
    assert.equal(en.body, 'Paneer ran out at 7:40. The manager was told at 17:10; it isn\'t done yet.');
    assert.equal(hi.body, 'पनीर 7:40 पे खत्म हुआ। मैनेजर को 17:10 पे बताया था, अभी तक नहीं हुआ।');
    assert.equal(en.lang, 'en');
  });
});

describe('with rules.js on top', () => {
  test('a chain owner gets one message for escalations from two outlets', () => {
    const notes = [note({ restaurantId: 'A' }), note({ restaurantId: 'B' })];
    const now = ist('18:30');
    const { items } = plan(notes, now);
    const out = planDeliveries({
      items,
      people: [{ personKey: 'group:G', role: 'owner', outletIds: ['A', 'B'], tz: TZ, prefs: {} }],
      history: [],
      now,
    });
    assert.equal(out.messages.length, 1);
    assert.equal(out.messages[0].items.length, 2);
  });

  test('the manager who was alerted does not get the escalation', () => {
    const now = ist('18:30');
    const { items } = plan([note()], now);
    const out = planDeliveries({
      items,
      people: [{ personKey: 'staff:m1', role: 'manager', outletIds: ['A'], tz: TZ, prefs: {} }],
      history: [],
      now,
    });
    assert.equal(out.messages.length, 0);
  });
});
