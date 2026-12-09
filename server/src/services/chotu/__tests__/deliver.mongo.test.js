import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Staff, ChotuNote, ChotuPrefs, deliverSlot, makeHandlers;
let WhatsappInstance, WhatsappSendLog, WhatsappOptIn, whatsappGateway, setConsent;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../../../models/Restaurant.js')).default;
  Staff = (await import('../../../models/Staff.js')).default;
  ChotuNote = (await import('../../../models/ChotuNote.js')).default;
  ChotuPrefs = (await import('../../../models/ChotuPrefs.js')).default;
  ({ deliverSlot } = await import('../deliver.js'));
  ({ makeHandlers } = await import('../schedulerRun.js'));
  WhatsappInstance = (await import('../../../models/WhatsappInstance.js')).default;
  WhatsappSendLog = (await import('../../../models/WhatsappSendLog.js')).default;
  WhatsappOptIn = (await import('../../../models/WhatsappOptIn.js')).default;
  ({ whatsappGateway } = await import('../../whatsapp/gateway.js'));
  ({ setConsent } = await import('../../whatsapp/consent.service.js'));
  await Promise.all([ChotuNote.createIndexes(), ChotuPrefs.createIndexes()]);
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant.collection.deleteMany({}), Staff.collection.deleteMany({}),
    ChotuNote.collection.deleteMany({}), ChotuPrefs.collection.deleteMany({}),
    WhatsappInstance.collection.deleteMany({}), WhatsappSendLog.collection.deleteMany({}),
    WhatsappOptIn.collection.deleteMany({})]);
});

const oid = () => new mongoose.Types.ObjectId();
const ist = (s) => new Date(`${s}:00+05:30`);
const MORNING = ist('2026-10-28T09:00');
const DAY = '2026-10-28';
const OWNER_PHONE = '+91 98765 43210';
const OWNER_NORM = '919876543210';

let seq = 0;
async function store(over = {}) {
  const doc = {
    _id: oid(),
    name: `S${++seq}`,
    owner: { name: 'Swati', email: `o${seq}@x.test`, phone: OWNER_PHONE },
    flags: { chotuNotes: true },
    plan: { tier: 'growth', isActive: true },
    settings: { timezone: 'Asia/Kolkata' },
    ...over,
  };
  await Restaurant.collection.insertOne(doc);
  return doc;
}
async function manager(r, over = {}) {
  const doc = {
    _id: oid(), restaurantId: r._id, phone: '9111111111', name: 'Mgr', role: 'manager',
    passwordHash: 'x', isActive: true, ...over,
  };
  await Staff.collection.insertOne(doc);
  return doc;
}
let nseq = 0;
async function note(r, over = {}) {
  const doc = {
    _id: oid(), restaurantId: r._id, staffId: r._id, role: 'owner', kind: 'morning', topic: 'sales',
    severity: 'info', title: '', body: 'Kal ki bikri theek thi.', lang: 'hinglish', facts: {},
    businessDay: DAY, dedupeKey: `k${++nseq}`, status: 'unread', readAt: null, snoozedUntil: null,
    doneAt: null, delivered: { app: null, whatsapp: null }, escalatedAt: null, escalatedFromNoteId: null,
    createdAt: new Date(MORNING.getTime() - 3600e3), updatedAt: new Date(MORNING.getTime() - 3600e3),
    ...over,
  };
  await ChotuNote.collection.insertOne(doc);
  return doc;
}
const reload = (n) => ChotuNote.findById(n._id).lean();
const AFTERNOON = ist('2026-10-28T14:00');
/** A manager alert made 5 min before the sweep, so it is not yet due for escalation. */
const freshAlert = { role: 'manager', kind: 'alert', severity: 'urgent', createdAt: new Date(AFTERNOON.getTime() - 5 * 60e3) };
const run = (r, key = DAY) => ({ restaurant: r, key, businessDay: DAY });

/** Fake gateway, composer, clock and log; `sendImpl(call, i)` may return or throw. */
function fakes({ sendImpl, composeImpl, clock } = {}) {
  const sends = [];
  const composes = [];
  const lines = [];
  const deps = {
    send: async (args) => {
      sends.push(args);
      return sendImpl ? sendImpl(args, sends.length - 1) : { status: 'sent', reason: '' };
    },
    compose: async (message, ctx) => {
      composes.push({ message, ctx });
      if (composeImpl) await composeImpl(message, ctx);
      return { text: 'Namaste', via: 'template', reason: 'budget', llmCalls: 0 };
    },
    clock: clock || (() => MORNING.getTime()),
    log: (...a) => lines.push(a.join(' ')),
  };
  return { deps, sends, composes, lines };
}
const outcomesOf = (res, outcome) => res.outcomes.filter((o) => o.outcome === outcome);
/** The per-outcome `[chotu-deliver] {...}` lines, parsed; the `slot` summary line is skipped. */
const outcomeLines = (lines) => lines.filter((l) => l.startsWith('[chotu-deliver] {'))
  .map((l) => JSON.parse(l.slice('[chotu-deliver] '.length)));

describe('deliverSlot runs the B9 sources first', () => {
  // The sources write this slot's notes; the candidate read happens after. Get
  // the order wrong and every source-written note is a slot late — the morning
  // goal line would arrive with tomorrow's morning.
  it('a note a source writes in this slot is delivered in this slot', async () => {
    const r = await store();
    const { deps, composes } = fakes();
    const res = await deliverSlot({
      slot: 'morning',
      runs: [{ restaurant: r, key: DAY, businessDay: DAY }],
      now: MORNING,
    }, {
      ...deps,
      sources: async ({ restaurant, businessDay }) => {
        await ChotuNote.create({
          restaurantId: restaurant._id, staffId: restaurant._id, role: 'owner', kind: 'morning',
          topic: 'sales', source: 'test_source', severity: 'info', body: 'Source ne likha.',
          lang: 'hinglish', businessDay, dedupeKey: 'from-source',
        });
        return { written: 1, duplicate: 0, failed: [] };
      },
    });
    assert.equal(outcomesOf(res, 'sent').length, 1);
    assert.deepEqual(composes[0].message.items.map((i) => i.body), ['Source ne likha.']);
  });

  it('is called once per run, with that run\'s day and the slot', async () => {
    const r = await store();
    const { deps } = fakes();
    const calls = [];
    await deliverSlot({
      slot: 'night', runs: [{ restaurant: r, key: DAY, businessDay: DAY }], now: MORNING,
    }, { ...deps, sources: async (ctx) => { calls.push(ctx); return { written: 0, duplicate: 0, failed: [] }; } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].slot, 'night');
    assert.equal(calls[0].businessDay, DAY);
    assert.equal(String(calls[0].restaurant._id), String(r._id));
    assert.equal(calls[0].tier, 'full');
  });

  it('a source layer that throws costs that outlet its slot, not the process', async () => {
    const r = await store();
    const { deps } = fakes();
    const res = await deliverSlot({
      slot: 'morning', runs: [{ restaurant: r, key: DAY, businessDay: DAY }], now: MORNING,
    }, { ...deps, sources: async () => { throw new Error('sources exploded'); } });
    assert.equal(res.failed.length, 1);
    assert.match(res.failed[0].error, /sources exploded/);
  });
});

describe('deliverSlot', () => {
    it('review radar: a new low-star review is available to the same sweep', async () => {
    const r = await store({
      settings: {
        timezone: 'Asia/Kolkata',
        marketing: { googlePlaceId: 'test-google-place' },
      },
    });

    const f = fakes();
    let refreshCalls = 0;

    f.deps.refreshReviews = async (restaurant, options) => {
      refreshCalls += 1;

      assert.equal(String(restaurant._id), String(r._id));
      assert.equal(options.maxAgeMs, 2 * 60 * 60 * 1000);

      // Simulate a newly detected Google review using local test data.
      await note(r, {
        kind: 'alert',
        topic: 'review_radar',
        severity: 'attention',
        source: 'review_radar',
        title: 'New 1-star Google review',
        body: 'Test customer: Very poor experience.',
        screen: 'marketing-reviews',
        deepLink: '/marketing-kit/reviews',
        dedupeKey: 'review-radar:test-review-001',
      });
    };

    const now = AFTERNOON;
    const res = await deliverSlot({
      slot: 'sweep',
      runs: [run(r, '2026-10-28T14:00')],
      now,
    }, f.deps);

    const created = await ChotuNote.find({
      restaurantId: r._id,
      topic: 'review_radar',
      source: 'review_radar',
    }).lean();

    assert.equal(refreshCalls, 1);
    assert.equal(created.length, 1);
    assert.equal(created[0].title, 'New 1-star Google review');

    // Confirms the same sweep picked up the newly created alert.
    assert.ok(
      res.outcomes.some((outcome) =>
        outcome.noteIds?.includes(String(created[0]._id))
      ),
      'the same sweep should process the newly created review alert',
    );
  });

  it('review radar: repeated sweeps do not create duplicate review alerts', async () => {
    const r = await store({
      settings: {
        timezone: 'Asia/Kolkata',
        marketing: { googlePlaceId: 'test-google-place' },
      },
    });

    const f = fakes();
    let refreshCalls = 0;

    f.deps.refreshReviews = async () => {
      refreshCalls += 1;

      const dedupeKey = 'review-radar:test-review-002';
      const existing = await ChotuNote.findOne({
        restaurantId: r._id,
        staffId: r._id,
        businessDay: DAY,
        dedupeKey,
      });

      if (!existing) {
        await note(r, {
          kind: 'alert',
          topic: 'review_radar',
          severity: 'attention',
          source: 'review_radar',
          title: 'New 2-star Google review',
          body: 'Test customer: Needs improvement.',
          screen: 'marketing-reviews',
          deepLink: '/marketing-kit/reviews',
          dedupeKey,
        });
      }
    };

    await deliverSlot({
      slot: 'sweep',
      runs: [run(r, '2026-10-28T14:00')],
      now: AFTERNOON,
    }, f.deps);

    await deliverSlot({
      slot: 'sweep',
      runs: [run(r, '2026-10-28T14:15')],
      now: new Date(AFTERNOON.getTime() + 15 * 60e3),
    }, f.deps);

    const alerts = await ChotuNote.find({
      restaurantId: r._id,
      topic: 'review_radar',
      source: 'review_radar',
    }).lean();

    assert.equal(refreshCalls, 2);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].dedupeKey, 'review-radar:test-review-002');
  });
  it('sends a morning owner note to owner.phone and stamps it', async () => {
    const r = await store();
    const n = await note(r);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].to, OWNER_PHONE);
    assert.equal(f.sends[0].instanceKey, 'platform');
    assert.equal(f.sends[0].restaurantId, String(r._id));
    assert.equal(f.sends[0].kind, 'text');
    assert.deepEqual(f.sends[0].payload, { text: 'Namaste' });
    assert.ok(!f.sends[0].allowQuietHours);
    assert.equal((await reload(n)).delivered.whatsapp.toISOString(), MORNING.toISOString());
    assert.deepEqual(res.failed, []);
    assert.equal(outcomesOf(res, 'sent').length, 1);
    assert.deepEqual(outcomesOf(res, 'sent')[0].noteIds, [String(n._id)]);
    assert.ok(f.lines.every((l) => l.startsWith('[chotu-deliver] ')));
    const sentLine = outcomeLines(f.lines).find((o) => o.outcome === 'sent');
    assert.equal(sentLine.restaurantId, String(r._id));
    assert.equal(sentLine.role, 'owner');
    assert.equal(sentLine.personKey, undefined);
    assert.equal(sentLine.via, 'template');
  });

  it('composes with prefs lang, owner name, tz and the first outlet budget', async () => {
    const r = await store();
    await ChotuPrefs.create({ restaurantId: r._id, staffId: r._id, lang: 'en' });
    await note(r);
    const f = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    const { message, ctx } = f.composes[0];
    assert.equal(message.kind, 'morning');
    assert.equal(message.items.length, 1);
    assert.equal(ctx.lang, 'en');
    assert.equal(ctx.audience, 'owner');
    assert.equal(ctx.name, 'Swati');
    assert.equal(ctx.tz, 'Asia/Kolkata');
    assert.deepEqual(ctx.budget, { restaurantId: String(r._id), planTier: 'growth' });
  });

  it('a note read in the app before the slot is not sent and not stamped', async () => {
    const r = await store();
    const n = await note(r, { status: 'read', readAt: new Date(MORNING.getTime() - 60e3) });
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 0);
    assert.equal((await reload(n)).delivered.whatsapp, null);
    assert.equal(outcomesOf(res, 'held')[0].reason, 'read_in_app');
  });

  it('a note read while the message is being composed is not sent', async () => {
    const r = await store();
    const n = await note(r);
    const f = fakes({
      composeImpl: () => ChotuNote.updateOne({ _id: n._id }, { $set: { status: 'read', readAt: MORNING } }),
    });
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 0);
    assert.equal((await reload(n)).delivered.whatsapp, null);
    assert.equal(outcomesOf(res, 'nothing_to_send').length, 1);
  });

  it('trial: a manager alert is not sent, logged trial_owner_only, note untouched', async () => {
    const r = await store();
    const m = await manager(r);
    const n = await note(r, { staffId: m._id, ...freshAlert, topic: 'stock' });
    const f = fakes();
    const now = ist('2026-10-28T14:00');
    const res = await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now }, f.deps);
    assert.equal(f.sends.length, 0);
    assert.equal(f.composes.length, 0);
    const t = outcomesOf(res, 'trial_owner_only');
    assert.equal(t.length, 1);
    assert.equal(t[0].personKey, `staff:${m._id}`);
    const after = await reload(n);
    assert.equal(after.delivered.whatsapp, null);
    assert.equal(after.status, 'unread');
    assert.ok(f.lines.some((l) => l.includes('"outcome":"trial_owner_only"')));
  });

  it('trial: an owner alert is not sent', async () => {
    const r = await store();
    await note(r, { kind: 'alert', topic: 'stock', severity: 'urgent' });
    const f = fakes();
    const res = await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now: ist('2026-10-28T14:00') }, f.deps);
    assert.equal(f.sends.length, 0);
    assert.equal(outcomesOf(res, 'trial_owner_only').length, 1);
  });

  it('sweep escalates an unread manager alert into one owner note, once', async () => {
    const r = await store();
    const m = await manager(r);
    const now = ist('2026-10-28T14:00');
    const old = new Date(now.getTime() - 70 * 60e3);
    const mn = await note(r, {
      staffId: m._id, role: 'manager', kind: 'alert', topic: 'stock', severity: 'urgent',
      body: 'Paneer khatam.', dedupeKey: 'stockout:paneer', createdAt: old, updatedAt: old,
    });
    const f = fakes();
    const res = await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now }, f.deps);
    const owners = await ChotuNote.find({ role: 'owner' }).lean();
    assert.equal(owners.length, 1);
    assert.equal(String(owners[0].escalatedFromNoteId), String(mn._id));
    assert.equal(String(owners[0].staffId), String(r._id));
    assert.equal(owners[0].kind, 'alert');
    assert.equal(owners[0].businessDay, DAY);
    assert.match(owners[0].body, /^Paneer khatam\. /);
    assert.equal((await reload(mn)).escalatedAt.toISOString(), now.toISOString());
    assert.equal(f.sends.length, 0);
    assert.deepEqual(res.failed, []);

    await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:15')], now: new Date(now.getTime() + 15 * 60e3) }, f.deps);
    assert.equal(await ChotuNote.countDocuments({ role: 'owner' }), 1);
    assert.equal(f.sends.length, 0);
  });

  it('a retried sweep whose owner note already exists still stamps escalatedAt', async () => {
    const r = await store();
    const m = await manager(r);
    const now = ist('2026-10-28T14:00');
    const old = new Date(now.getTime() - 70 * 60e3);
    const mn = await note(r, {
      staffId: m._id, role: 'manager', kind: 'alert', topic: 'stock', severity: 'urgent',
      dedupeKey: 'stockout:paneer', createdAt: old, updatedAt: old,
    });
    // The crash came after the insert, before the stamp.
    await note(r, { kind: 'alert', topic: 'stock', dedupeKey: `esc:${r._id}:${DAY}:stockout:paneer` });
    const f = fakes();
    const res = await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now }, f.deps);
    assert.deepEqual(res.failed, []);
    assert.equal(await ChotuNote.countDocuments({ role: 'owner' }), 1);
    assert.ok((await reload(mn)).escalatedAt);
  });

  it('a blocked send leaves the note unstamped and is an outcome, not a failure', async () => {
    const r = await store();
    const n = await note(r);
    const f = fakes({ sendImpl: () => ({ status: 'blocked', reason: 'not_opted_in' }) });
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal((await reload(n)).delivered.whatsapp, null);
    const b = outcomesOf(res, 'blocked');
    assert.equal(b.length, 1);
    assert.equal(b[0].reason, 'not_opted_in');
    assert.deepEqual(res.failed, []);
  });

  it('a retry after a crash does not send notes already stamped', async () => {
    const r = await store();
    await note(r, { delivered: { app: null, whatsapp: new Date(MORNING.getTime() - 60e3) } });
    const f = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 0);
  });

  it('a chain owner with one phone across two outlets gets one message', async () => {
    const a = await store();
    const b = await store({ owner: { name: 'Swati', email: 'b@x.test', phone: '09876543210' } });
    const na = await note(a);
    const nb = await note(b);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(a), run(b)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    const first = [String(a._id), String(b._id)].sort()[0];
    assert.equal(f.sends[0].restaurantId, first);
    assert.equal(f.composes[0].message.items.length, 2);
    assert.ok((await reload(na)).delivered.whatsapp);
    assert.ok((await reload(nb)).delivered.whatsapp);
    assert.equal(outcomesOf(res, 'sent').length, 1);
  });

  it('night owner check-in at 01:30 local passes allowQuietHours', async () => {
    const r = await store();
    await note(r, { kind: 'night' });
    const f = fakes();
    await deliverSlot({ slot: 'night', runs: [run(r)], now: ist('2026-10-29T01:30') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].allowQuietHours, true);
  });

  it('a caught-up night owner check-in at 04:30 local does not pass quiet hours', async () => {
    const r = await store();
    await note(r, { kind: 'night' });
    const f = fakes();
    await deliverSlot({ slot: 'night', runs: [run(r)], now: ist('2026-10-29T04:30') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.ok(!f.sends[0].allowQuietHours);
  });

  it('the 2 AM cut-off reads the outlet\'s own timezone', async () => {
    // 01:30 in Dubai is 03:00 in IST: still the night there.
    const r = await store({ settings: { timezone: 'Asia/Dubai' } });
    await note(r, { kind: 'night' });
    const f = fakes();
    await deliverSlot({ slot: 'night', runs: [run(r)], now: new Date('2026-10-29T01:30:00+04:00') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].allowQuietHours, true);
  });

  it('full mode: a manager night message does not pass quiet hours', async () => {
    const r = await store({ flags: { chotuNotes: true, chotuWhatsappFull: true } });
    const m = await manager(r, { phone: '9222222222' });
    await note(r, { staffId: m._id, role: 'manager', kind: 'night' });
    const f = fakes();
    await deliverSlot({ slot: 'night', runs: [run(r)], now: ist('2026-10-28T23:45') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].to, '9222222222');
    assert.ok(!f.sends[0].allowQuietHours);
  });

  it('stamps each note with the time its own send returned, not the tick time', async () => {
    const a = await store();
    const b = await store({ owner: { name: 'B', email: 'b5@x.test', phone: '9000000005' } });
    const na = await note(a);
    const nb = await note(b);
    let t = MORNING.getTime();
    const f = fakes({ clock: () => t, sendImpl: () => { t += 30e3; return { status: 'sent', reason: '' }; } });
    await deliverSlot({ slot: 'morning', runs: [run(a), run(b)], now: MORNING }, f.deps);
    const stamps = [(await reload(na)).delivered.whatsapp.getTime(), (await reload(nb)).delivered.whatsapp.getTime()].sort();
    assert.deepEqual(stamps, [MORNING.getTime() + 30e3, MORNING.getTime() + 60e3]);
  });

  it('no [chotu-deliver] line carries a phone number; managers are logged by staffId', async () => {
    const r = await store({ flags: { chotuNotes: true, chotuWhatsappFull: true } });
    const m = await manager(r, { phone: '9222222222' });
    await note(r, { staffId: m._id, ...freshAlert, topic: 'stock' });
    await note(r, { kind: 'alert', topic: 'stock', severity: 'urgent' });
    const f = fakes({ sendImpl: () => ({ status: 'blocked', reason: 'not_opted_in' }) });
    await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now: AFTERNOON }, f.deps);
    const g = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(await store())], now: MORNING }, g.deps);
    const lines = [...f.lines, ...g.lines];
    assert.ok(lines.length >= 3);
    for (const l of lines) {
      assert.ok(!l.includes('9876543210'), l);
      assert.ok(!l.includes('9222222222'), l);
    }
    const rows = outcomeLines(f.lines);
    const mgr = rows.find((o) => o.role === 'manager');
    assert.equal(mgr.staffId, String(m._id));
    assert.equal(mgr.restaurantId, String(r._id));
  });

  it('logs one slot summary line per call', async () => {
    const a = await store();
    const b = await store({ owner: { name: 'B', email: 'b6@x.test', phone: '9000000006' } });
    const c = await store({ owner: { name: 'C', email: 'c6@x.test', phone: '9000000007' } });
    await note(a);
    await note(b);
    await note(c, { kind: 'alert', topic: 'stock', severity: 'urgent' });
    await note(c);
    const f = fakes({ sendImpl: (_x, i) => (i === 0 ? { status: 'blocked', reason: 'quiet_hours' } : { status: 'sent', reason: '' }) });
    await deliverSlot({ slot: 'morning', runs: [run(a), run(b), run(c)], now: MORNING }, f.deps);
    const summaries = f.lines.filter((l) => l.startsWith('[chotu-deliver] slot '));
    assert.equal(summaries.length, 1);
    assert.deepEqual(JSON.parse(summaries[0].slice('[chotu-deliver] slot '.length)),
      { slot: 'morning', runs: 3, sent: 2, blocked: 1, gated: 0, held: 0, deferred: 0, failed: 0 });

    const g = fakes();
    await deliverSlot({ slot: 'sweep', runs: [], now: AFTERNOON }, g.deps);
    assert.deepEqual(g.lines, ['[chotu-deliver] slot {"slot":"sweep","runs":0,"sent":0,"blocked":0,"gated":0,"held":0,"deferred":0,"failed":0}']);
  });

  it('night passes allowQuietHours; morning does not', async () => {
    const r = await store();
    await note(r, { kind: 'night' });
    const f = fakes();
    await deliverSlot({ slot: 'night', runs: [run(r)], now: ist('2026-10-28T23:45') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].allowQuietHours, true);

    await note(r);
    const g = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, g.deps);
    assert.equal(g.sends.length, 1);
    assert.ok(!g.sends[0].allowQuietHours);
  });

  it('full mode: a manager gets their alert; an out-of-scope topic is held for scope', async () => {
    const r = await store({ flags: { chotuNotes: true, chotuWhatsappFull: true } });
    const m = await manager(r, { phone: '9222222222', name: 'Ravi' });
    const ok = await note(r, { staffId: m._id, ...freshAlert, topic: 'stock' });
    const no = await note(r, { staffId: m._id, ...freshAlert, topic: 'wages' });
    const f = fakes();
    const res = await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now: ist('2026-10-28T14:00') }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(f.sends[0].to, '9222222222');
    assert.equal(f.composes[0].ctx.audience, 'manager');
    assert.equal(f.composes[0].ctx.name, 'Ravi');
    assert.deepEqual(f.composes[0].message.items.map((i) => i.id), [String(ok._id)]);
    assert.ok((await reload(ok)).delivered.whatsapp);
    assert.equal((await reload(no)).delivered.whatsapp, null);
    const held = outcomesOf(res, 'held').find((o) => o.noteIds[0] === String(no._id));
    assert.equal(held.reason, 'scope');
  });

  it('full mode: a manager does not get another manager\'s note', async () => {
    const r = await store({ flags: { chotuNotes: true, chotuWhatsappFull: true } });
    const m1 = await manager(r, { phone: '9222222222' });
    await manager(r, { phone: '9333333333' });
    await note(r, { staffId: m1._id, ...freshAlert, topic: 'stock' });
    const f = fakes();
    await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now: ist('2026-10-28T14:00') }, f.deps);
    assert.deepEqual(f.sends.map((s) => s.to), ['9222222222']);
  });

  it('a manager sharing the owner\'s phone is dropped; the owner wins', async () => {
    const r = await store({ flags: { chotuNotes: true, chotuWhatsappFull: true } });
    const m = await manager(r, { phone: '9876543210' });
    await note(r, { staffId: m._id, ...freshAlert, topic: 'stock' });
    const f = fakes();
    await deliverSlot({ slot: 'sweep', runs: [run(r, '2026-10-28T14:00')], now: ist('2026-10-28T14:00') }, f.deps);
    assert.equal(f.sends.length, 0);
  });

  it('past the 10-minute budget the remaining messages are deferred and unstamped', async () => {
    const a = await store();
    const b = await store({ owner: { name: 'B', email: 'b2@x.test', phone: '9000000002' } });
    const na = await note(a);
    const nb = await note(b);
    let t = 0;
    const f = fakes({ clock: () => t, sendImpl: () => { t = 600000; return { status: 'sent', reason: '' }; } });
    const res = await deliverSlot({ slot: 'morning', runs: [run(a), run(b)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(outcomesOf(res, 'deferred').length, 1);
    const stamped = [(await reload(na)).delivered.whatsapp, (await reload(nb)).delivered.whatsapp].filter(Boolean);
    assert.equal(stamped.length, 1);
  });

  it('an owner with no phone is recorded no_owner_phone and not sent', async () => {
    const r = await store({ owner: { name: 'X', email: 'np@x.test', phone: '' } });
    await note(r);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 0);
    assert.equal(outcomesOf(res, 'no_owner_phone').length, 1);
    assert.equal(outcomesOf(res, 'no_owner_phone')[0].restaurantId, String(r._id));
  });

  it('a send that throws fails that message only; the next is still sent', async () => {
    const a = await store();
    const b = await store({ owner: { name: 'B', email: 'b3@x.test', phone: '9000000003' } });
    await note(a);
    await note(b);
    const f = fakes({ sendImpl: (_c, i) => { if (i === 0) throw new Error('socket gone'); return { status: 'sent', reason: '' }; } });
    const res = await deliverSlot({ slot: 'morning', runs: [run(a), run(b)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 2);
    assert.equal(outcomesOf(res, 'failed').length, 1);
    assert.equal(outcomesOf(res, 'failed')[0].reason, 'socket gone');
    assert.equal(outcomesOf(res, 'sent').length, 1);
    assert.deepEqual(res.failed, []);
  });

  it('a snooze that has run out is sent; one still running is not', async () => {
    const r = await store();
    const past = await note(r, { status: 'snoozed', snoozedUntil: new Date(MORNING.getTime() - 60e3) });
    const f = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.ok((await reload(past)).delivered.whatsapp);

    const r2 = await store({ owner: { name: 'C', email: 'c@x.test', phone: '9000000004' } });
    const fut = await note(r2, { status: 'snoozed', snoozedUntil: new Date(MORNING.getTime() + 3600e3) });
    const g = fakes();
    await deliverSlot({ slot: 'morning', runs: [run(r2)], now: MORNING }, g.deps);
    assert.equal(g.sends.length, 0);
    assert.equal((await reload(fut)).delivered.whatsapp, null);
  });

  it('a run whose notes cannot be read is returned in failed, with its key', async () => {
    const r = await store();
    const bad = { restaurant: { ...r, _id: 'not-an-id' }, key: DAY, businessDay: DAY };
    await note(r);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r), bad], now: MORNING }, f.deps);
    assert.equal(f.sends.length, 1);
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].restaurantId, 'not-an-id');
    assert.equal(res.failed[0].key, DAY);
  });
});

describe('deliverSlot through the real gateway (send log rows)', () => {
  let origSender, origSleep;
  before(() => {
    origSender = whatsappGateway._sender;
    origSleep = whatsappGateway._sleep;
  });
  after(() => {
    whatsappGateway.__setSender(origSender);
    whatsappGateway.__setSleeper(origSleep);
  });

  const raw = [];
  async function platform() {
    raw.length = 0;
    whatsappGateway.__setSender(async (k, j, c) => { raw.push({ k, j, c }); return { ok: true }; });
    whatsappGateway.__setSleeper(async () => {});
    await WhatsappInstance.create({
      instanceKey: 'platform', purpose: 'platform', status: 'connected',
      linkedAt: new Date('2025-01-01T00:00:00Z'), healthScore: 100,
      warmup: { dailyCount: 0, dailyYmd: '', hourlyCount: 0, hourStart: 0 },
    });
  }
  // 09:00 IST: outside the gateway's 22:00-08:00 IST quiet hours.
  const realSend = (args) => whatsappGateway.whatsappSend({ ...args, now: MORNING.getTime() });

  it('an owner morning note writes one sent row for the platform number and is stamped', async () => {
    await platform();
    const r = await store();
    const n = await note(r);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, { ...f.deps, send: realSend });
    const rows = await WhatsappSendLog.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'sent');
    assert.equal(rows[0].instanceKey, 'platform');
    assert.equal(String(rows[0].restaurantId), String(r._id));
    assert.equal(rows[0].to, OWNER_NORM);
    assert.equal(raw.length, 1);
    assert.equal(raw[0].j, `${OWNER_NORM}@s.whatsapp.net`);
    assert.ok((await reload(n)).delivered.whatsapp);
    assert.equal(outcomesOf(res, 'sent').length, 1);
  });

  it('an owner who opted out gets one blocked not_opted_in row and the note stays unstamped', async () => {
    await platform();
    const r = await store();
    await setConsent(r._id, OWNER_PHONE, 'out');
    const n = await note(r);
    const f = fakes();
    const res = await deliverSlot({ slot: 'morning', runs: [run(r)], now: MORNING }, { ...f.deps, send: realSend });
    const rows = await WhatsappSendLog.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'blocked');
    assert.equal(rows[0].reason, 'not_opted_in');
    assert.equal(String(rows[0].restaurantId), String(r._id));
    assert.equal(raw.length, 0);
    assert.equal((await reload(n)).delivered.whatsapp, null);
    assert.equal(outcomesOf(res, 'blocked')[0].reason, 'not_opted_in');
  });
});

describe('makeHandlers', () => {
  it('backs every slot with deliverSlot', async () => {
    const r = await store();
    await note(r);
    const f = fakes();
    const handlers = makeHandlers(f.deps);
    assert.deepEqual(Object.keys(handlers).sort(), ['monday', 'morning', 'night', 'sweep']);
    const out = await handlers.morning({ runs: [run(r)], now: MORNING });
    assert.deepEqual(out, { failed: [] });
    assert.equal(f.sends.length, 1);
  });
});
