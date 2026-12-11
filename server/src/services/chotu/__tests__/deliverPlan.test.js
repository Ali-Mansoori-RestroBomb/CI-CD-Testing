// B4.3 (#209): notes, owners and managers become the inputs planDeliveries wants.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SEVERITY_LEVEL, noteToItem, buildPeople, buildHistory, firstOutletId } from '../deliverPlan.js';

const NOW = new Date('2026-10-28T10:00:00Z');
const outlet = (o = {}) => ({
  _id: 'a1', owner: { name: 'Sip', phone: '98765 43210' }, settings: { timezone: 'Asia/Kolkata' },
  flags: { chotuNotes: true }, ...o,
});
const note = (o = {}) => ({
  _id: 'n1', restaurantId: 'a1', role: 'owner', kind: 'alert', topic: 'stock', severity: 'urgent',
  dedupeKey: 'k', body: 'b', facts: { x: 1 }, lang: 'hinglish', status: 'unread', readAt: null,
  delivered: { app: null, whatsapp: null }, ...o,
});

describe('noteToItem', () => {
  test('maps fields and severity to level', () => {
    assert.deepEqual(SEVERITY_LEVEL, { info: 0, attention: 1, urgent: 2 });
    for (const [sev, lvl] of [['info', 0], ['attention', 1], ['urgent', 2]]) {
      assert.equal(noteToItem(note({ severity: sev }), outlet(), NOW).level, lvl);
    }
    const it = noteToItem(note(), outlet(), NOW);
    assert.equal(it.id, 'n1'); assert.equal(it.outletId, 'a1'); assert.equal(it.audience, 'owner');
    assert.equal(it.topic, 'stock'); assert.equal(it.dedupeKey, 'k'); assert.equal(it.kind, 'alert');
    assert.equal(it.body, 'b'); assert.deepEqual(it.facts, { x: 1 }); assert.equal(it.lang, 'hinglish');
    assert.equal(it.severity, 'urgent');
  });
  test('tier comes from chotuTier', () => {
    assert.equal(noteToItem(note(), outlet(), NOW).tier, 'light');
    assert.equal(noteToItem(note(), outlet({ flags: {} }), NOW).tier, 'off');
  });
  test('readInApp', () => {
    const r = (o) => noteToItem(note(o), outlet(), NOW).readInApp;
    assert.equal(r({}), false);
    assert.equal(r({ status: 'read' }), true);
    assert.equal(r({ status: 'done' }), true);
    assert.equal(r({ status: 'snoozed', snoozedUntil: new Date(NOW.getTime() + 3600e3) }), true);
    assert.equal(r({ status: 'snoozed', snoozedUntil: new Date(NOW.getTime() - 3600e3) }), false);
    assert.equal(r({ readAt: new Date() }), true);
  });
});

describe('buildPeople', () => {
  test('same owner phone in different formats is one person', () => {
    const ps = buildPeople({
      outlets: [outlet({ _id: 'b2', owner: { name: 'O', phone: '+91 98765-43210' } }), outlet({ _id: 'a1' })],
      managers: [], prefsByKey: new Map(),
    });
    assert.equal(ps.length, 1);
    assert.equal(ps[0].personKey, 'owner:919876543210');
    assert.deepEqual([...ps[0].outletIds].sort(), ['a1', 'b2']);
    assert.deepEqual(ps[0].staffIds, { a1: 'a1', b2: 'b2' });
    assert.equal(ps[0].role, 'owner'); assert.deepEqual(ps[0].prefs, {}); assert.equal(ps[0].tz, 'Asia/Kolkata');
  });
  test('different phones are two people', () => {
    const ps = buildPeople({
      outlets: [outlet(), outlet({ _id: 'b2', owner: { name: 'O', phone: '9111111111' } })],
      managers: [], prefsByKey: new Map(),
    });
    assert.equal(ps.length, 2);
  });
  test('empty owner phone gives no owner', () => {
    assert.equal(buildPeople({ outlets: [outlet({ owner: { name: 'x', phone: '' } })], managers: [], prefsByKey: new Map() }).length, 0);
  });
  test('managers: phone required, inactive skipped, prefs and tz from outlet', () => {
    const prefsByKey = new Map([['staff:s1', { whatsapp: false }]]);
    const ps = buildPeople({
      outlets: [outlet({ owner: { name: 'x', phone: '' }, settings: { timezone: 'Asia/Dubai' } })],
      managers: [
        { _id: 's1', restaurantId: 'a1', name: 'M', phone: '9222222222', role: 'manager', isActive: true },
        { _id: 's2', restaurantId: 'a1', name: 'N', phone: '', role: 'manager', isActive: true },
        { _id: 's3', restaurantId: 'a1', name: 'P', phone: '9333333333', role: 'manager', isActive: false },
      ],
      prefsByKey,
    });
    assert.equal(ps.length, 1);
    assert.deepEqual(ps[0], {
      personKey: 'staff:s1', role: 'manager', outletIds: ['a1'], tz: 'Asia/Dubai', prefs: { whatsapp: false },
      phone: '9222222222', name: 'M', staffIds: { a1: 's1' },
    });
  });
});

describe('buildHistory', () => {
  test('groups notes stamped at the same instant, sorted by at', () => {
    const t1 = new Date('2026-10-28T08:00:00Z'); const t2 = new Date('2026-10-28T06:00:00Z');
    const mk = (id, at, k = 'alert', sev = 'urgent') => note({ _id: id, dedupeKey: `d${id}`, kind: k, severity: sev, delivered: { whatsapp: at } });
    const h = buildHistory([mk('1', t1), mk('2', t1, 'alert', 'info'), mk('3', t2, 'morning')], () => 'owner:91x');
    assert.equal(h.length, 2);
    assert.equal(h[0].at.getTime(), t2.getTime());
    assert.deepEqual(h[1], { personKey: 'owner:91x', kind: 'alert', at: t1, items: [{ dedupeKey: 'd1', level: 2 }, { dedupeKey: 'd2', level: 0 }] });
  });
});

test('firstOutletId picks lowest', () => {
  assert.equal(firstOutletId(['64b', '63f', '65a']), '63f');
});
