import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, ChotuSlotRun, Restaurant, ShiftReport, Order, runChotuTick, loadSignals;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  ChotuSlotRun = (await import('../../../models/ChotuSlotRun.js')).default;
  Restaurant = (await import('../../../models/Restaurant.js')).default;
  ShiftReport = (await import('../../../models/ShiftReport.js')).default;
  Order = (await import('../../../models/Order.js')).default;
  ({ runChotuTick, loadSignals } = await import('../schedulerRun.js'));
  await ChotuSlotRun.createIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await Promise.all([ChotuSlotRun.deleteMany({}), Restaurant.collection.deleteMany({}),
    ShiftReport.collection.deleteMany({}), Order.collection.deleteMany({})]);
});

const ist = (s) => new Date(`${s}:00+05:30`);
const addMin = (d, m) => new Date(d.getTime() + m * 60000);
const hours = Array.from({ length: 7 }, (_, d) => ({ dayOfWeek: d, opens: '12:00', closes: '23:00' }));
let seq = 0;
const store = (over = {}, settings = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  owner: { email: `o${++seq}@x.test` },
  groupId: null,
  flags: { chotuNotes: true },
  plan: { tier: 'growth', isActive: true },
  settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00', operatingHours: hours, ...settings },
  ...over,
});
const quiet = async () => ({ shifts: [], lastBillAtByDay: {}, openNow: false });

/** Handlers that record every call; `fail(slot, runs)` may return or throw. */
function recorder(fail) {
  const calls = [];
  const h = (slot) => async ({ runs, now }) => {
    calls.push({ slot, now, runs: runs.map((r) => ({ id: String(r.restaurant._id), key: r.key, businessDay: r.businessDay })) });
    return fail ? fail(slot, runs) : {};
  };
  return { calls, handlers: { morning: h('morning'), monday: h('monday'), night: h('night'), sweep: h('sweep') } };
}
const tick = (now, stores, handlers, extra = {}) =>
  runChotuTick({ now, handlers, loadStores: async () => stores, loadSignals: quiet, ...extra });
/** Runs `fn` with console.error captured instead of printed; returns the lines. */
async function captureErrors(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try { await fn(); } finally { console.error = orig; }
  return lines;
}
const of = (calls, slot) => calls.filter((c) => c.slot === slot);

describe('runChotuTick', () => {
  it('fires each slot once per key across a day of 5-minute ticks', async () => {
    const s = store();
    const { calls, handlers } = recorder();
    for (let t = ist('2026-10-27T00:00'); t <= ist('2026-10-28T03:00'); t = addMin(t, 5)) {
      await tick(t, [s], handlers);
    }
    assert.equal(of(calls, 'morning').length, 1);
    assert.equal(of(calls, 'morning')[0].runs[0].key, '2026-10-27');
    assert.equal(of(calls, 'monday').length, 0);
    // Monday's night is still in its catch-up window at Tue 00:00; Tuesday's fires 23:30.
    const nights = of(calls, 'night').map((c) => c.runs[0].key);
    assert.deepEqual(nights, ['2026-10-26', '2026-10-27']);
    assert.equal(of(calls, 'night')[1].now.toISOString(), ist('2026-10-27T23:30').toISOString());
    const sweeps = of(calls, 'sweep').map((c) => c.runs[0].key);
    assert.equal(new Set(sweeps).size, sweeps.length);
    assert.equal(sweeps.length, 44); // 12:00-23:00, every quarter-hour
    assert.equal(await ChotuSlotRun.countDocuments({ status: { $ne: 'done' } }), 0);
  });

  it('two runners racing one tick fire the slot once', async () => {
    const s = store();
    const { calls, handlers } = recorder();
    const now = ist('2026-10-27T09:00');
    await Promise.all([tick(now, [s], handlers), tick(now, [s], handlers)]);
    assert.equal(of(calls, 'morning').length, 1);
    assert.equal(await ChotuSlotRun.countDocuments({ slot: 'morning' }), 1);
  });

  it('a restart after done does not re-fire', async () => {
    const s = store();
    const { calls, handlers } = recorder();
    const first = await tick(ist('2026-10-27T09:00'), [s], handlers);
    assert.deepEqual(first.fired.map((f) => [f.slot, f.status]), [['morning', 'done']]);
    const second = await tick(ist('2026-10-27T09:05'), [s], handlers);
    assert.equal(second.fired.length, 0);
    assert.equal(of(calls, 'morning').length, 1);
  });

  it('retries a stale claim after 15 min, at most 3 attempts', async () => {
    const s = store();
    await ChotuSlotRun.create({ restaurantId: s._id, slot: 'morning', key: '2026-10-27', status: 'claimed',
      claimedAt: ist('2026-10-27T09:00'), expiresAt: ist('2026-12-27T09:00') });
    const { calls, handlers } = recorder(() => { throw new Error('boom'); });
    await tick(ist('2026-10-27T09:10'), [s], handlers);
    assert.equal(of(calls, 'morning').length, 0);

    let r16;
    const logs = await captureErrors(async () => {
      r16 = await tick(ist('2026-10-27T09:16'), [s], handlers);
      await tick(ist('2026-10-27T09:20'), [s], handlers);
    });
    assert.deepEqual(logs, Array(2).fill('[chotu-scheduler] morning handler threw: boom'));
    assert.deepEqual(r16.fired.map((f) => f.status), ['failed']);
    let row = await ChotuSlotRun.findOne({ slot: 'morning' }).lean();
    assert.equal(row.attempts, 3);
    assert.equal(row.status, 'failed');
    assert.equal(row.error, 'boom');
    assert.ok(row.finishedAt);
    await tick(ist('2026-10-27T09:25'), [s], handlers);
    await tick(ist('2026-10-27T10:00'), [s], handlers);
    assert.equal(of(calls, 'morning').length, 2);
    row = await ChotuSlotRun.findOne({ slot: 'morning' }).lean();
    assert.equal(row.attempts, 3);
    assert.equal(row.status, 'failed');
  });

  it('a per-run failure fails only that run, and only it is retried', async () => {
    const a = store();
    const b = store();
    const { calls, handlers } = recorder((slot, runs) =>
      ({ failed: runs.filter((r) => String(r.restaurant._id) === String(a._id)).map(() => ({ restaurantId: a._id, error: 'no phone' })) }));
    const out = await tick(ist('2026-10-27T09:00'), [a, b], handlers);
    const status = Object.fromEntries(out.fired.map((f) => [String(f.restaurantId), f.status]));
    assert.deepEqual(status, { [a._id]: 'failed', [b._id]: 'done' });
    const rowA = await ChotuSlotRun.findOne({ restaurantId: a._id }).lean();
    assert.equal(rowA.error, 'no phone');

    await tick(ist('2026-10-27T09:05'), [a, b], handlers);
    const m = of(calls, 'morning');
    assert.equal(m.length, 2);
    assert.deepEqual(m[1].runs.map((r) => r.id), [String(a._id)]);
  });

  it('a string restaurantId in failed[] is matched too', async () => {
    const a = store();
    const { handlers } = recorder(() => ({ failed: [{ restaurantId: String(a._id), error: 'x' }] }));
    const out = await tick(ist('2026-10-27T09:00'), [a], handlers);
    assert.equal(out.fired[0].status, 'failed');
  });

  it('two nights of one store in one batch fail by key, not by store', async () => {
    // Tue (no hours, forgotten shift) fires Wed 02:00; Wed (00:30-01:00) fires Wed 01:30.
    const s = store({}, { operatingHours: [{ dayOfWeek: 3, opens: '00:30', closes: '01:00' }] });
    const sig = async () => ({ shifts: [{ shiftDate: ist('2026-10-27T12:00'), openedAt: ist('2026-10-27T12:00'), status: 'open' }],
      lastBillAtByDay: {}, openNow: false });
    const { calls, handlers } = recorder((slot) =>
      (slot === 'night' ? { failed: [{ restaurantId: s._id, key: '2026-10-27', error: 'no phone' }] } : {}));
    const out = await tick(ist('2026-10-28T02:00'), [s], handlers, { loadSignals: sig });
    assert.deepEqual(of(calls, 'night')[0].runs.map((r) => r.key), ['2026-10-27', '2026-10-28']);
    const status = Object.fromEntries(out.fired.filter((f) => f.slot === 'night').map((f) => [f.key, f.status]));
    assert.deepEqual(status, { '2026-10-27': 'failed', '2026-10-28': 'done' });
  });

  it('two outlets of one group arrive in one morning call', async () => {
    const groupId = new mongoose.Types.ObjectId();
    const { calls, handlers } = recorder();
    await tick(ist('2026-10-27T09:00'), [store({ groupId }), store({ groupId })], handlers);
    assert.equal(of(calls, 'morning').length, 1);
    assert.equal(of(calls, 'morning')[0].runs.length, 2);
  });

  it('a first tick at 11:30 fires the morning once and only the current sweep', async () => {
    const s = store({}, { operatingHours: [] });
    const { calls, handlers } = recorder();
    await tick(ist('2026-10-27T11:30'), [s], handlers);
    assert.equal(of(calls, 'morning').length, 1);
    assert.deepEqual(of(calls, 'sweep').map((c) => c.runs[0].key), ['2026-10-27T11:30']);
  });

  it('a store with the flag off fires nothing, even with a stale claim', async () => {
    const s = store({ flags: { chotuNotes: false } });
    await Restaurant.collection.insertOne(s);
    await ChotuSlotRun.create({ restaurantId: s._id, slot: 'morning', key: '2026-10-27', status: 'claimed',
      claimedAt: ist('2026-10-27T09:00'), expiresAt: ist('2026-12-27T09:00') });
    const { calls, handlers } = recorder();
    const out = await runChotuTick({ now: ist('2026-10-27T10:00'), handlers, loadSignals: quiet });
    assert.equal(calls.length, 0);
    assert.equal(out.fired.length, 0);
  });

  it('the default store load keeps flagged stores and drops the rest', async () => {
    const on = store();
    await Restaurant.collection.insertMany([on, store({ flags: { chotuNotes: false } })]);
    const { calls, handlers } = recorder();
    await runChotuTick({ now: ist('2026-10-27T09:00'), handlers, loadSignals: quiet });
    assert.deepEqual(of(calls, 'morning')[0].runs.map((r) => r.id), [String(on._id)]);
  });

  it('IST and London outlets of one group each fire at their own 09:00', async () => {
    const groupId = new mongoose.Types.ObjectId();
    const india = store({ groupId });
    const london = store({ groupId }, { timezone: 'Europe/London' });
    const { calls, handlers } = recorder();
    await tick(ist('2026-10-27T09:00'), [india, london], handlers);
    assert.deepEqual(of(calls, 'morning').map((c) => c.runs.map((r) => r.id)), [[String(india._id)]]);
    await tick(new Date('2026-10-27T09:00:00Z'), [india, london], handlers); // 09:00 GMT
    assert.deepEqual(of(calls, 'morning')[1].runs.map((r) => r.id), [String(london._id)]);
  });

  it('one store failing to load signals does not stop the others', async () => {
    const bad = store();
    const good = store();
    const { calls, handlers } = recorder();
    const logs = await captureErrors(() => tick(ist('2026-10-27T09:00'), [bad, good], handlers, {
      loadSignals: async (r) => { if (r._id === bad._id) throw new Error('db hiccup'); return quiet(); },
    }));
    assert.deepEqual(logs, [`[chotu-scheduler] skipped ${bad._id}: db hiccup`]);
    assert.deepEqual(of(calls, 'morning')[0].runs.map((r) => r.id), [String(good._id)]);
  });

  it('a claim that errors skips that slot only; the rest of the tick still runs', async () => {
    const a = store({}, { operatingHours: [] }); // due for morning and sweep
    const b = store();
    const { calls, handlers } = recorder();
    const create = ChotuSlotRun.create;
    ChotuSlotRun.create = function (doc, ...rest) {
      if (String(doc.restaurantId) === String(a._id) && doc.slot === 'morning') throw new Error('write blip');
      return create.call(this, doc, ...rest);
    };
    let logs;
    try {
      logs = await captureErrors(() => tick(ist('2026-10-27T09:00'), [a, b], handlers));
    } finally { ChotuSlotRun.create = create; }
    assert.deepEqual(logs, [`[chotu-scheduler] claim morning ${a._id} 2026-10-27 failed: write blip`]);
    assert.deepEqual(of(calls, 'morning')[0].runs.map((r) => r.id), [String(b._id)]);
    assert.deepEqual(of(calls, 'sweep')[0].runs.map((r) => r.id), [String(a._id)]);
  });

  it('sweep rows expire in 7 days, the rest in 90', async () => {
    const s = store({}, { operatingHours: [] });
    const now = ist('2026-10-27T09:00');
    await tick(now, [s], recorder().handlers);
    const sweep = await ChotuSlotRun.findOne({ slot: 'sweep' }).lean();
    const morning = await ChotuSlotRun.findOne({ slot: 'morning' }).lean();
    assert.equal(sweep.expiresAt.getTime(), now.getTime() + 7 * 864e5);
    assert.equal(morning.expiresAt.getTime(), now.getTime() + 90 * 864e5);
  });
});

describe('loadSignals', () => {
  it('reads shifts across the business-day window and the last bill per day', async () => {
    const r = store();
    const shift = { restaurantId: r._id, shiftDate: ist('2026-10-27T00:00'), openedAt: ist('2026-10-27T12:00'),
      closedAt: ist('2026-10-28T00:40'), status: 'closed', autoClosed: false };
    await ShiftReport.collection.insertMany([shift,
      { ...shift, shiftDate: ist('2026-10-20T00:00') }, // outside the window
      { ...shift, restaurantId: new mongoose.Types.ObjectId() }]); // another store
    const paid = (minted, paidAt, extra = {}) => ({ restaurantId: r._id, status: 'served', createdAt: minted ?? paidAt,
      tokenMintedAt: minted, payment: { status: 'paid', paidAt }, orderNumber: `ORD-${++seq}`, ...extra });
    await Order.collection.insertMany([
      paid(ist('2026-10-27T21:00'), ist('2026-10-27T22:10')),
      paid(ist('2026-10-27T22:30'), ist('2026-10-28T00:20')), // carried over: the 27th's bill, paid 00:20
      paid(null, ist('2026-10-28T00:05')), // no token: paidAt decides
      paid(ist('2026-10-27T23:00'), ist('2026-10-27T23:10'), { status: 'cancelled' }),
      paid(ist('2026-10-27T23:15'), null, { payment: { status: 'pending' } }),
    ]);

    const sig = await loadSignals(r, ist('2026-10-28T01:00'));
    assert.equal(sig.shifts.length, 1);
    assert.equal(sig.shifts[0].closedAt.toISOString(), ist('2026-10-28T00:40').toISOString());
    assert.equal(sig.openNow, false);
    assert.deepEqual(Object.keys(sig.lastBillAtByDay).sort(), ['2026-10-27', '2026-10-28']);
    assert.equal(sig.lastBillAtByDay['2026-10-27'].toISOString(), ist('2026-10-28T00:20').toISOString());
    assert.equal(sig.lastBillAtByDay['2026-10-28'].toISOString(), ist('2026-10-28T00:05').toISOString());

    await ShiftReport.collection.insertOne({ ...shift, _id: new mongoose.Types.ObjectId(), shiftDate: ist('2026-10-28T00:00'), status: 'open', closedAt: null });
    assert.equal((await loadSignals(r, ist('2026-10-28T01:00'))).openNow, true);
  });

  it('the last bill is the latest payment, not the latest token', async () => {
    const r = store();
    const paid = (minted, paidAt) => ({ restaurantId: r._id, status: 'served', orderNumber: `ORD-${++seq}`,
      createdAt: minted, tokenMintedAt: minted, payment: { status: 'paid', paidAt } });
    await Order.collection.insertMany([
      paid(ist('2026-10-27T21:00'), ist('2026-10-27T22:10')), // minted first, paid last
      paid(ist('2026-10-27T21:30'), ist('2026-10-27T21:40')),
    ]);
    const sig = await loadSignals(r, ist('2026-10-27T23:00'));
    assert.equal(sig.lastBillAtByDay['2026-10-27'].toISOString(), ist('2026-10-27T22:10').toISOString());
  });

  it('a legacy order created long before the window is not counted', async () => {
    const r = store();
    const order = (createdAt, paidAt) => ({ restaurantId: r._id, status: 'served', orderNumber: `ORD-${++seq}`,
      createdAt, tokenMintedAt: null, payment: { status: 'paid', paidAt } });
    await Order.collection.insertMany([
      order(ist('2026-10-24T12:00'), ist('2026-10-27T22:30')), // created 3 days before the window
      order(ist('2026-10-27T21:00'), ist('2026-10-27T22:10')),
    ]);
    const sig = await loadSignals(r, ist('2026-10-27T23:00'));
    assert.equal(sig.lastBillAtByDay['2026-10-27'].toISOString(), ist('2026-10-27T22:10').toISOString());
  });

  it('a day with no bills reads null', async () => {
    const sig = await loadSignals(store(), ist('2026-10-28T01:00'));
    assert.deepEqual(sig, { shifts: [], lastBillAtByDay: { '2026-10-27': null, '2026-10-28': null }, openNow: false });
  });
});
