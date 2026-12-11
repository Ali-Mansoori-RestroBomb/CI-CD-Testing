// B3.1 (#204): who gets which Chotu message on WhatsApp, and when not.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { planDeliveries, RULES } from '../rules.js';

const TZ = 'Asia/Kolkata';
/** An IST wall-clock time as an instant. */
const ist = (ymd, hhmm) => new Date(`${ymd}T${hhmm}:00+05:30`);
const DAY = '2026-10-20';

const owner = (personKey, outletIds, prefs = {}) => ({ personKey, role: 'owner', outletIds, tz: TZ, prefs });
const manager = (personKey, outletIds, prefs = {}) => ({ personKey, role: 'manager', outletIds, tz: TZ, prefs });

let n = 0;
const item = (o = {}) => ({
  id: `i${(n += 1)}`, outletId: 'A', kind: 'morning', audience: 'owner', topic: 'sales',
  dedupeKey: `k${n}`, level: 0, tier: 'full', readInApp: false, ...o,
});
const sent = (personKey, kind, at, items = []) => ({ personKey, kind, at, items });

const plan = (args) => planDeliveries({ now: ist(DAY, '12:00'), history: [], ...args });
const heldFor = (out, id) => out.held.find((h) => h.itemId === id)?.reason;

describe('audience', () => {
  test('a chain owner gets one message covering every outlet, not one per branch', () => {
    const items = ['A', 'B', 'C'].map((outletId) => item({ outletId, kind: 'morning' }));
    const out = plan({ items, people: [owner('group:G', ['A', 'B', 'C'])], now: ist(DAY, '09:00') });
    assert.equal(out.messages.length, 1);
    assert.equal(out.messages[0].personKey, 'group:G');
    assert.deepEqual(out.messages[0].items.map((i) => i.outletId), ['A', 'B', 'C']);
  });

  test('a manager gets only their own outlet, and only manager items', () => {
    const items = [
      item({ outletId: 'A', audience: 'manager', kind: 'alert', topic: 'stock' }),
      item({ outletId: 'B', audience: 'manager', kind: 'alert', topic: 'stock' }),
      item({ outletId: 'A', audience: 'owner', kind: 'alert', topic: 'money' }),
    ];
    const out = plan({ items, people: [manager('staff:m1', ['A'])] });
    assert.equal(out.messages.length, 1);
    assert.deepEqual(out.messages[0].items.map((i) => i.id), [items[0].id]);
  });

  test('the owner does not get manager items (escalation is B3.2\'s job)', () => {
    const items = [item({ audience: 'manager', kind: 'alert', topic: 'stock' })];
    const out = plan({ items, people: [owner('owner:A', ['A'])] });
    assert.equal(out.messages.length, 0);
  });

  test('owner and manager on one outlet each get their own items', () => {
    const items = [
      item({ audience: 'owner', kind: 'night' }),
      item({ audience: 'manager', kind: 'night', topic: 'staff' }),
    ];
    const out = plan({ items, people: [owner('owner:A', ['A']), manager('staff:m1', ['A'])], now: ist(DAY, '23:00') });
    assert.deepEqual(out.messages.map((m) => [m.personKey, m.items[0].id]).sort(), [
      ['owner:A', items[0].id], ['staff:m1', items[1].id],
    ]);
  });

  test('Monday review replaces that day\'s morning note', () => {
    const morning = item({ kind: 'morning' });
    const monday = item({ kind: 'monday' });
    const out = plan({ items: [morning, monday], people: [owner('owner:A', ['A'])], now: ist('2026-10-19', '09:00') });
    assert.deepEqual(out.messages.map((m) => m.kind), ['monday']);
    assert.equal(heldFor(out, morning.id), 'replaced_by_monday');
  });
});

describe('light tier', () => {
  test('managers get nothing', () => {
    const i = item({ audience: 'manager', kind: 'night', tier: 'light' });
    const out = plan({ items: [i], people: [manager('staff:m1', ['A'])], now: ist(DAY, '23:00') });
    assert.equal(out.messages.length, 0);
    assert.equal(heldFor(out, i.id), 'tier');
  });

  test('the owner gets morning and night only', () => {
    const items = ['morning', 'alert', 'monday', 'night'].map((kind) => item({ kind, tier: 'light' }));
    const out = plan({ items, people: [owner('owner:A', ['A'])], now: ist(DAY, '12:00') });
    assert.deepEqual(out.messages.map((m) => m.kind).sort(), ['morning', 'night']);
    assert.equal(heldFor(out, items[1].id), 'tier');
    assert.equal(heldFor(out, items[2].id), 'tier');
  });

  test('light outlets are not rolled up: one message per outlet', () => {
    const items = ['A', 'B'].map((outletId) => item({ outletId, tier: 'light' }));
    const out = plan({ items, people: [owner('group:G', ['A', 'B'])], now: ist(DAY, '09:00') });
    assert.equal(out.messages.length, 2);
  });
});

describe('suppression', () => {
  test('a note read in the app is never sent on WhatsApp', () => {
    const i = item({ readInApp: true });
    const out = plan({ items: [i], people: [owner('owner:A', ['A'])] });
    assert.equal(out.messages.length, 0);
    assert.equal(heldFor(out, i.id), 'read_in_app');
  });

  test('a muted topic is not sent', () => {
    const i = item({ topic: 'staff' });
    const out = plan({ items: [i], people: [owner('owner:A', ['A'], { mutedTopics: ['staff'] })] });
    assert.equal(heldFor(out, i.id), 'muted');
  });

  test('WhatsApp off holds everything', () => {
    const i = item();
    const out = plan({ items: [i], people: [owner('owner:A', ['A'], { whatsapp: false })] });
    assert.equal(out.messages.length, 0);
    assert.equal(heldFor(out, i.id), 'whatsapp_off');
  });

  // B5.2 (#211): "kam" is only worth saying if it changes what arrives.
  describe('volume: less', () => {
    const less = (personKey, outletIds) => owner(personKey, outletIds, { volume: 'less' });

    test('the morning roll-up stops', () => {
      const i = item({ kind: 'morning' });
      const out = plan({ items: [i], people: [less('owner:A', ['A'])], now: ist(DAY, '09:00') });
      assert.equal(out.messages.length, 0);
      assert.equal(heldFor(out, i.id), 'less');
    });

    test('so does Monday', () => {
      const i = item({ kind: 'monday' });
      const out = plan({ items: [i], people: [less('owner:A', ['A'])], now: ist(DAY, '09:00') });
      assert.equal(heldFor(out, i.id), 'less');
    });

    test('the night check-in still comes — that is the one Chotu asks a question in', () => {
      const i = item({ kind: 'night' });
      const out = plan({ items: [i], people: [less('owner:A', ['A'])], now: ist(DAY, '22:30') });
      assert.equal(out.messages.length, 1);
      assert.equal(out.messages[0].kind, 'night');
    });

    test('an urgent alert still comes', () => {
      const i = item({ kind: 'alert', topic: 'stock' });
      const out = plan({ items: [i], people: [less('owner:A', ['A'])] });
      assert.equal(out.messages.length, 1);
    });

    test('the cap drops to two: a night and one alert already spent the day', () => {
      const i = item({ kind: 'alert' });
      const out = plan({
        items: [i],
        people: [less('owner:A', ['A'])],
        history: [sent('owner:A', 'night', ist(DAY, '01:00')), sent('owner:A', 'alert', ist(DAY, '11:00'))],
      });
      assert.equal(out.messages.length, 0);
      assert.equal(heldFor(out, i.id), 'cap');
      // At normal volume the same day still has room.
      const normal = plan({
        items: [item({ kind: 'alert' })],
        people: [owner('owner:A', ['A'])],
        history: [sent('owner:A', 'night', ist(DAY, '01:00')), sent('owner:A', 'alert', ist(DAY, '11:00'))],
      });
      assert.equal(normal.messages.length, 1);
    });

    test('a person who asked for less may still ask for even less', () => {
      const i = item({ kind: 'alert' });
      const out = plan({ items: [i], people: [owner('owner:A', ['A'], { volume: 'less', dailyCap: 0 })] });
      assert.equal(heldFor(out, i.id), 'cap');
    });

    test('normal volume is unchanged', () => {
      const i = item({ kind: 'morning' });
      const out = plan({ items: [i], people: [owner('owner:A', ['A'], { volume: 'normal' })], now: ist(DAY, '09:00') });
      assert.equal(out.messages.length, 1);
    });
  });

  test('in a bundle, only the read item drops; the rest still go', () => {
    const read = item({ outletId: 'A', readInApp: true });
    const fresh = item({ outletId: 'B' });
    const out = plan({ items: [read, fresh], people: [owner('group:G', ['A', 'B'])] });
    assert.deepEqual(out.messages[0].items.map((i) => i.id), [fresh.id]);
  });
});

describe('dedupe, 24 h', () => {
  const p = owner('owner:A', ['A']);
  const now = ist(DAY, '12:00');

  test('the same fact sent 10 h ago is not repeated', () => {
    const i = item({ kind: 'alert', dedupeKey: 'paneer_out', level: 1 });
    const history = [sent('owner:A', 'alert', new Date(now - 10 * 3600e3), [{ dedupeKey: 'paneer_out', level: 1 }])];
    const out = plan({ items: [i], people: [p], history, now });
    assert.equal(heldFor(out, i.id), 'duplicate');
  });

  test('after 24 h it may be said again', () => {
    const i = item({ kind: 'alert', dedupeKey: 'paneer_out', level: 1 });
    const history = [sent('owner:A', 'alert', new Date(now - 25 * 3600e3), [{ dedupeKey: 'paneer_out', level: 1 }])];
    const out = plan({ items: [i], people: [p], history, now });
    assert.equal(out.messages.length, 1);
  });

  test('within 24 h, a fact that got worse is said again', () => {
    const i = item({ kind: 'alert', dedupeKey: 'drawer_gap', level: 2 });
    const history = [sent('owner:A', 'alert', new Date(now - 2 * 3600e3), [{ dedupeKey: 'drawer_gap', level: 1 }])];
    const out = plan({ items: [i], people: [p], history, now });
    assert.equal(out.messages.length, 1);
  });

  test('dedupe is per person: the manager\'s send does not silence the owner', () => {
    const i = item({ kind: 'alert', dedupeKey: 'x' });
    const history = [sent('staff:m1', 'alert', new Date(now - 3600e3), [{ dedupeKey: 'x', level: 0 }])];
    const out = plan({ items: [i], people: [p], history, now });
    assert.equal(out.messages.length, 1);
  });
});

describe('quiet hours (default 23:30 to 08:30)', () => {
  const p = owner('owner:A', ['A']);
  const cases = [
    ['alert', '23:29', true],
    ['alert', '23:30', false],
    ['alert', '02:00', false],
    ['alert', '08:29', false],
    ['alert', '08:30', true],
    ['morning', '08:00', false],
    // The night check-in window is exempt: close + 30 min can be 01:30.
    ['night', '01:30', true],
    ['night', '23:45', true],
  ];
  for (const [kind, hhmm, sends] of cases) {
    test(`${kind} at ${hhmm} ${sends ? 'sends' : 'is held'}`, () => {
      const i = item({ kind });
      const out = plan({ items: [i], people: [p], now: ist(DAY, hhmm) });
      assert.equal(out.messages.length, sends ? 1 : 0);
      if (!sends) assert.equal(heldFor(out, i.id), 'quiet_hours');
    });
  }

  test('a person\'s own quiet hours replace the default', () => {
    const q = owner('owner:A', ['A'], { quietHours: { start: '22:00', end: '07:00' } });
    const at2230 = plan({ items: [item({ kind: 'alert' })], people: [q], now: ist(DAY, '22:30') });
    const at0800 = plan({ items: [item({ kind: 'alert' })], people: [q], now: ist(DAY, '08:00') });
    assert.equal(at2230.messages.length, 0);
    assert.equal(at0800.messages.length, 1);
  });

  test('a window that does not cross midnight works too', () => {
    const q = owner('owner:A', ['A'], { quietHours: { start: '14:00', end: '16:00' } });
    assert.equal(plan({ items: [item({ kind: 'alert' })], people: [q], now: ist(DAY, '15:00') }).messages.length, 0);
    assert.equal(plan({ items: [item({ kind: 'alert' })], people: [q], now: ist(DAY, '16:00') }).messages.length, 1);
  });

  test('quiet hours are the person\'s own clock', () => {
    const dubai = { ...owner('owner:D', ['A']), tz: 'Asia/Dubai' };
    // 23:00 IST is 21:30 in Dubai.
    const out = plan({ items: [item({ kind: 'alert' })], people: [dubai], now: ist(DAY, '23:59') });
    assert.equal(out.messages.length, 1);
  });
});

describe('cap', () => {
  const p = owner('owner:A', ['A']);

  test('the default is 4 a day with at most 2 urgent', () => {
    assert.equal(RULES.dailyCap, 4);
    assert.equal(RULES.urgentCap, 2);
  });

  test('a third urgent alert in a day is held', () => {
    const history = [
      sent('owner:A', 'alert', ist(DAY, '10:00')),
      sent('owner:A', 'alert', ist(DAY, '11:00')),
    ];
    const i = item({ kind: 'alert' });
    const out = plan({ items: [i], people: [p], history, now: ist(DAY, '12:00') });
    assert.equal(heldFor(out, i.id), 'urgent_cap');
  });

  test('the fifth message of the day is held', () => {
    const history = [
      sent('owner:A', 'morning', ist(DAY, '09:00')),
      sent('owner:A', 'alert', ist(DAY, '10:00')),
      sent('owner:A', 'alert', ist(DAY, '11:00')),
      sent('owner:A', 'night', ist(DAY, '22:00')),
    ];
    const i = item({ kind: 'night' });
    const out = plan({ items: [i], people: [p], history, now: ist(DAY, '22:30') });
    assert.equal(heldFor(out, i.id), 'cap');
  });

  test('yesterday\'s messages do not count today (person\'s local day)', () => {
    const history = [
      sent('owner:A', 'alert', ist('2026-10-19', '20:00')),
      sent('owner:A', 'alert', ist('2026-10-19', '21:00')),
    ];
    const out = plan({ items: [item({ kind: 'alert' })], people: [p], history, now: ist(DAY, '10:00') });
    assert.equal(out.messages.length, 1);
  });

  test('a person may lower the cap, and an urgent alert never takes the night check-in\'s slot', () => {
    const q = owner('owner:A', ['A'], { dailyCap: 2 });
    const history = [sent('owner:A', 'morning', ist(DAY, '09:00'))];
    const alert = item({ kind: 'alert' });
    const held = plan({ items: [alert], people: [q], history, now: ist(DAY, '12:00') });
    assert.equal(heldFor(held, alert.id), 'cap');
    const night = plan({ items: [item({ kind: 'night' })], people: [q], history, now: ist(DAY, '23:00') });
    assert.equal(night.messages.length, 1);
  });

  test('once the night check-in has gone, the slot it held is free', () => {
    const history = [
      sent('owner:A', 'morning', ist(DAY, '09:00')),
      sent('owner:A', 'night', ist(DAY, '22:00')),
    ];
    const out = plan({ items: [item({ kind: 'alert' })], people: [p], history, now: ist(DAY, '22:15') });
    assert.equal(out.messages.length, 1);
  });

  test('the cap cannot be raised above 4', () => {
    const q = owner('owner:A', ['A'], { dailyCap: 9 });
    // One alert so far, so the urgent cap still has room: only the clamp can hold this.
    const history = ['morning', 'monday', 'alert', 'night'].map((k, i) => sent('owner:A', k, ist(DAY, `1${i}:00`)));
    const i = item({ kind: 'alert' });
    const out = plan({ items: [i], people: [q], history, now: ist(DAY, '15:00') });
    assert.equal(heldFor(out, i.id), 'cap');
  });

  test('messages planned in the same batch count against each other', () => {
    const items = [item({ kind: 'morning' }), item({ kind: 'alert' }), item({ kind: 'monday' })];
    const q = owner('owner:A', ['A'], { dailyCap: 1 });
    const out = plan({ items, people: [q], now: ist(DAY, '09:00') });
    assert.equal(out.messages.length, 1);
  });
});

describe('the cap is never exceeded (simulated days)', () => {
  // Deterministic PRNG so a failure reproduces.
  const rng = (seed) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const KINDS = ['morning', 'alert', 'alert', 'alert', 'night', 'monday'];

  for (let seed = 1; seed <= 200; seed += 1) {
    test(`seed ${seed}`, () => {
      const r = rng(seed);
      const people = [
        owner('group:G', ['A', 'B', 'C'], r() < 0.3 ? { dailyCap: 1 + Math.floor(r() * 4) } : {}),
        manager('staff:m1', ['A']),
      ];
      const history = [];
      // 15-min sweeps over a whole local day, each with a random handful of items.
      for (let slot = 0; slot < 96; slot += 1) {
        const now = new Date(ist(DAY, '00:00').getTime() + slot * 15 * 60e3);
        const items = [];
        const count = Math.floor(r() * 4);
        for (let k = 0; k < count; k += 1) {
          items.push(item({
            outletId: ['A', 'B', 'C'][Math.floor(r() * 3)],
            kind: KINDS[Math.floor(r() * KINDS.length)],
            audience: r() < 0.5 ? 'owner' : 'manager',
            dedupeKey: `d${Math.floor(r() * 30)}`,
            level: Math.floor(r() * 3),
          }));
        }
        const out = planDeliveries({ items, people, history, now });
        for (const m of out.messages) history.push(sent(m.personKey, m.kind, now, m.items));
      }
      for (const p of people) {
        const mine = history.filter((h) => h.personKey === p.personKey);
        const cap = Math.min(p.prefs.dailyCap ?? RULES.dailyCap, RULES.dailyCap);
        assert.ok(mine.length <= cap, `${p.personKey}: ${mine.length} > ${cap}`);
        assert.ok(mine.filter((h) => h.kind === 'alert').length <= RULES.urgentCap);
      }
    });
  }
});
