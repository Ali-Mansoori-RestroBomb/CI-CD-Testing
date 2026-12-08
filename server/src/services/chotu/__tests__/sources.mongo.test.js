/**
 * B9 (#223, #226, #227) — the runner and the three sources, against a real
 * database: that the notes are written once, to the right person, and that one
 * broken source cannot cost the others their slot.
 *
 * The arithmetic has its own pure tests. This is about the writing.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Staff, ChotuNote, ChotuGoal, Ingredient, WaitlistEntry, Order;
let runSources, SOURCES, goalPaceSource, stockToManagerSource, walkawayCostSource;
let wellbeingSource, leakWatchSource, trialExpirySource, ShiftReport, canRouteNote;
let createBrainInsightsSource;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../../../models/Restaurant.js')).default;
  Staff = (await import('../../../models/Staff.js')).default;
  ChotuNote = (await import('../../../models/ChotuNote.js')).default;
  ChotuGoal = (await import('../../../models/ChotuGoal.js')).default;
  Ingredient = (await import('../../../models/Ingredient.js')).default;
  WaitlistEntry = (await import('../../../models/WaitlistEntry.js')).default;
  Order = (await import('../../../models/Order.js')).default;
  ({ runSources } = await import('../sources/runner.js'));
  ({ SOURCES } = await import('../sources/index.js'));
  goalPaceSource = (await import('../sources/goalPace.js')).default;
  stockToManagerSource = (await import('../sources/stockToManager.js')).default;
  walkawayCostSource = (await import('../sources/walkawayCost.js')).default;
  wellbeingSource = (await import('../sources/wellbeing.js')).default;
  leakWatchSource = (await import('../sources/leakWatch.js')).default;
  trialExpirySource = (await import('../sources/trialExpiry.js')).default;
  ({ createBrainInsightsSource } = await import('../sources/brainInsights.js'));
  ShiftReport = (await import('../../../models/ShiftReport.js')).default;
  ({ canRouteNote } = await import('../scope.js'));
  await ChotuNote.createIndexes();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const oid = () => new mongoose.Types.ObjectId();
const DAY = '2026-11-12';
const ist = (s) => new Date(`${s}:00+05:30`);
const NOW = ist('2026-11-12T22:30');

let seq = 0;
async function store(over = {}) {
  const doc = {
    _id: oid(), name: `S${++seq}`,
    owner: { name: 'Swati', email: `o${seq}@x.test`, phone: '9876543210' },
    flags: { chotuNotes: true }, plan: { tier: 'growth', isActive: true },
    settings: { timezone: 'Asia/Kolkata' }, ...over,
  };
  await Restaurant.collection.insertOne(doc);
  return doc;
}
let mseq = 0;
// Staff phones carry a unique index, so two managers in one store need two numbers.
const manager = (r) => Staff.collection.insertOne({
  _id: oid(), restaurantId: r._id, phone: `9${String(++mseq).padStart(9, '0')}`, name: 'Mgr',
  role: 'manager', passwordHash: 'x', isActive: true,
}).then((res) => ({ _id: res.insertedId }));

const run = (slot, r, deps = {}) =>
  runSources({ slot, restaurant: r, businessDay: DAY, tier: 'full', now: NOW }, { log: () => {}, ...deps });

const notesOf = (r) => ChotuNote.find({ restaurantId: r._id }).sort({ createdAt: 1 }).lean();

beforeEach(async () => {
  await Promise.all([
    Restaurant.collection.deleteMany({}), Staff.collection.deleteMany({}),
    ChotuNote.collection.deleteMany({}), ChotuGoal.collection.deleteMany({}),
    Ingredient.collection.deleteMany({}), WaitlistEntry.collection.deleteMany({}),
    Order.collection.deleteMany({}), ShiftReport.collection.deleteMany({}),
  ]);
});

describe('runSources', () => {
  const fake = (key, slots, specs, { minTier = 'full' } = {}) => ({
    key, slots, minTier,
    collect: typeof specs === 'function' ? specs : async () => specs,
  });
  const spec = (over = {}) => ({
    kind: 'morning', topic: 'sales', body: 'B', dedupeKey: `k${Math.random()}`, ...over,
  });

  it('writes a source\'s specs as notes on this outlet and day', async () => {
    const r = await store();
    const out = await run('morning', r, { sources: [fake('s', ['morning'], [spec({ body: 'Hello' })])] });
    assert.equal(out.written, 1);
    const [n] = await notesOf(r);
    assert.equal(n.body, 'Hello');
    assert.equal(n.source, 's');
    assert.equal(n.businessDay, DAY);
    assert.equal(n.role, 'owner');
    assert.equal(String(n.staffId), String(r._id), 'the owner IS the restaurant id');
  });

  it('offers a source only its own slots', async () => {
    const r = await store();
    const s = fake('s', ['night'], [spec()]);
    assert.equal((await run('morning', r, { sources: [s] })).written, 0);
    assert.equal((await run('night', r, { sources: [s] })).written, 1);
  });

  it('a full-tier source is not offered a light store', async () => {
    const r = await store();
    const out = await runSources(
      { slot: 'morning', restaurant: r, businessDay: DAY, tier: 'light', now: NOW },
      { log: () => {}, sources: [fake('s', ['morning'], [spec()])] },
    );
    assert.equal(out.written, 0);
    const light = await runSources(
      { slot: 'morning', restaurant: r, businessDay: DAY, tier: 'light', now: NOW },
      { log: () => {}, sources: [fake('s', ['morning'], [spec()], { minTier: 'light' })] },
    );
    assert.equal(light.written, 1);
  });

  it('running the same slot again writes nothing twice', async () => {
    const r = await store();
    const sources = [fake('s', ['sweep'], [spec({ dedupeKey: 'fixed' })])];
    assert.equal((await run('sweep', r, { sources })).written, 1);
    const again = await run('sweep', r, { sources });
    assert.equal(again.written, 0);
    assert.equal(again.duplicate, 1);
    assert.equal((await notesOf(r)).length, 1);
  });

  it('persists Brain insights as ChotuNotes and deduplicates repeated morning runs', async () => {
    const r = await store();

    const empty = async () => null;
    const fakeBrain = {
      pulse: async () => ({ highlights: ['Revenue improved today'] }),
      inventoryAlerts: async () => ({ low_stock: ['Tomatoes running low'] }),
      getPrepPrediction: empty,
      bottlenecks: empty,
      menuDoctor: empty,
      offerSuggestions: empty,
      churnReport: empty,
      forecast: empty,
      complaintPatterns: empty,
      staffInsights: empty,
      pricingSuggestions: empty,
    };

    const source = createBrainInsightsSource(fakeBrain);

    const first = await run('morning', r, { sources: [source] });

    assert.equal(first.written, 2);

    const notes = await notesOf(r);
    assert.equal(notes.length, 2);
    assert.ok(notes.every((n) => n.source === 'brain_insights'));
    assert.ok(notes.every((n) => n.kind === 'morning'));
    assert.ok(notes.every((n) => String(n.staffId) === String(r._id)));

    const second = await run('morning', r, { sources: [source] });

    assert.equal(second.written, 0);
    assert.equal(second.duplicate, 2);
    assert.equal((await notesOf(r)).length, 2);
  });

  it('keeps successful Brain insights when one Brain endpoint fails', async () => {
    const r = await store();
    const empty = async () => null;

    const fakeBrain = {
      pulse: async () => {
        throw new Error('Pulse service unavailable');
      },
      inventoryAlerts: async () => ({
        low_stock: ['Milk stock is running low'],
      }),
      getPrepPrediction: empty,
      bottlenecks: empty,
      menuDoctor: empty,
      offerSuggestions: empty,
      churnReport: empty,
      forecast: empty,
      complaintPatterns: empty,
      staffInsights: empty,
      pricingSuggestions: empty,
    };

    const source = createBrainInsightsSource(fakeBrain);
    const out = await run('morning', r, { sources: [source] });

    assert.equal(out.written, 1);

    const notes = await notesOf(r);
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /Milk stock is running low/);
  });

  it('does not affect existing Chotu notes when Brain is unavailable', async () => {
    const r = await store();

    const existingSource = {
      key: 'existing_chotu',
      slots: ['morning'],
      minTier: 'full',
      collect: async () => [{
        kind: 'morning',
        topic: 'sales',
        body: 'Existing Chotu note',
        dedupeKey: 'existing-chotu-note',
      }],
    };

    await run('morning', r, { sources: [existingSource] });

    const unavailable = async () => null;
    const fakeBrain = {
      pulse: unavailable,
      inventoryAlerts: unavailable,
      getPrepPrediction: unavailable,
      bottlenecks: unavailable,
      menuDoctor: unavailable,
      offerSuggestions: unavailable,
      churnReport: unavailable,
      forecast: unavailable,
      complaintPatterns: unavailable,
      staffInsights: unavailable,
      pricingSuggestions: unavailable,
    };

    const brainSource = createBrainInsightsSource(fakeBrain);
    const out = await run('morning', r, { sources: [brainSource] });

    assert.equal(out.written, 0);

    const notes = await notesOf(r);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].body, 'Existing Chotu note');
  });

  it('a source that throws is logged and skipped — the others still get their slot', async () => {
    const r = await store();
    const logged = [];
    const out = await run('morning', r, {
      sources: [
        fake('broken', ['morning'], async () => { throw new Error('query blew up'); }),
        fake('fine', ['morning'], [spec({ body: 'still here' })]),
      ],
      log: (...a) => logged.push(a.join(' ')),
    });
    assert.equal(out.written, 1);
    assert.equal(out.failed.length, 1);
    assert.equal(out.failed[0].key, 'broken');
    assert.deepEqual((await notesOf(r)).map((n) => n.body), ['still here']);
    assert.ok(logged.some((l) => /query blew up/.test(l)));
  });

  it('one bad spec does not lose the good ones beside it', async () => {
    const r = await store();
    const out = await run('morning', r, {
      sources: [fake('s', ['morning'], [spec({ body: 'ok1' }), spec({ body: null }), spec({ body: 'ok2' })])],
    });
    assert.equal(out.written, 2);
    assert.equal(out.failed.length, 1);
  });

  it('the registry only holds sources that declare a real slot and tier', async () => {
    for (const s of SOURCES) {
      assert.ok(typeof s.key === 'string' && s.key, 'key');
      assert.ok(Array.isArray(s.slots) && s.slots.length, `${s.key}: slots`);
      for (const slot of s.slots) assert.ok(['morning', 'monday', 'night', 'sweep'].includes(slot), `${s.key}: ${slot}`);
      assert.ok(['light', 'full'].includes(s.minTier), `${s.key}: minTier`);
      assert.equal(typeof s.collect, 'function', `${s.key}: collect`);
    }
  });

  it('no two sources share a key', async () => {
    const keys = SOURCES.map((s) => s.key);
    assert.deepEqual([...new Set(keys)], keys);
  });

  it('every topic a source writes can actually be routed to the role it writes for', async () => {
    // A topic scope.js does not know reaches NOBODY the day an owner-side check
    // is added, and the note would vanish with no error anywhere. This is the
    // guard: collect what each source really emits and ask scope.js about it.
    const r = await store();
    const restaurant = { ...r, plan: { tier: 'growth', isActive: true }, flags: {} };
    const perms = ['reports', 'orders', 'inventory', 'team', 'menu'];
    const seen = new Set();
    for (const source of SOURCES) {
      for (const slot of source.slots) {
        let specs = [];
        try { specs = await source.collect({ restaurant: r, businessDay: DAY, now: NOW, slot }) || []; } catch { specs = []; }
        for (const spec of specs) seen.add(`${spec.role || 'owner'}|${spec.topic}`);
        // An empty shop writes nothing, so also check the topics declared in
        // the source file itself — whatever the fixtures happened to trigger.
        for (const m of String(source.collect).matchAll(/topic: '([a-z_]+)'/g)) {
          seen.add(`${/role: 'manager'/.test(String(source.collect)) ? 'manager' : 'owner'}|${m[1]}`);
        }
      }
    }
    assert.ok(seen.size > 0, 'found some topics to check');
    for (const entry of seen) {
      const [role, topic] = entry.split('|');
      assert.equal(
        canRouteNote({ role, modulePerms: perms, restaurant, outletId: String(r._id), topic }),
        true,
        `${role} cannot receive a '${topic}' note`,
      );
    }
  });
});

describe('goal pace (#223)', () => {
  const goal = (r, over = {}) => ChotuGoal.collection.insertOne({
    _id: oid(), restaurantId: r._id, createdBy: r._id, type: 'revenue', title: 'Is hafte 2 lakh',
    target: 200000, startDay: '2026-11-09', endDay: '2026-11-15',
    progress: { value: 80000, pace: null, computedAt: new Date() }, status: 'active',
    createdAt: new Date(), updatedAt: new Date(), ...over,
  });

  it('the pace line appears whenever a revenue goal exists', async () => {
    const r = await store();
    await goal(r);
    await run('morning', r, { sources: [goalPaceSource] });
    const [n] = await notesOf(r);
    assert.match(n.body, /roz ₹30,000 chahiye/);
    assert.equal(n.kind, 'morning');
    assert.equal(n.role, 'owner');
    assert.equal(n.screen, 'reports');
    assert.equal(n.severity, 'attention');
    assert.equal(n.facts.state, 'behind');
  });

  it('no goal, no line', async () => {
    const r = await store();
    await run('morning', r, { sources: [goalPaceSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('an archived or done goal is not a goal', async () => {
    const r = await store();
    await goal(r, { status: 'archived' });
    await goal(r, { status: 'done' });
    await run('morning', r, { sources: [goalPaceSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('a non-revenue goal is left to its own source', async () => {
    const r = await store();
    await goal(r, { type: 'regulars', target: 40 });
    await run('morning', r, { sources: [goalPaceSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('two goals, two lines, and the morning repeated writes neither twice', async () => {
    const r = await store();
    await goal(r);
    await goal(r, { title: 'Dinner 50k', target: 50000, progress: { value: 49000 } });
    await run('morning', r, { sources: [goalPaceSource] });
    await run('morning', r, { sources: [goalPaceSource] });
    assert.equal((await notesOf(r)).length, 2);
  });
});

describe('stock to the manager (#226)', () => {
  const ingredient = (r, over = {}) => Ingredient.collection.insertOne({
    _id: oid(), restaurantId: r._id, name: 'Paneer', unit: 'kg',
    currentStock: 0, minimumStock: 5, isActive: true,
    createdAt: new Date(), updatedAt: new Date(), ...over,
  });

  it('the manager gets it, and the owner does not', async () => {
    const r = await store();
    const m = await manager(r);
    await ingredient(r);
    await run('sweep', r, { sources: [stockToManagerSource] });
    const notes = await notesOf(r);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].role, 'manager');
    assert.equal(String(notes[0].staffId), String(m._id));
    assert.equal(notes[0].kind, 'alert', 'kind: alert is what the B3.2 ladder escalates');
    assert.equal(notes[0].topic, 'stock');
    assert.equal(notes[0].severity, 'urgent');
    assert.match(notes[0].body, /Paneer khatam ho gaya/);
    assert.equal(notes[0].screen, 'inventory');
    assert.equal(notes[0].refType, 'ingredient');
    assert.ok(notes[0].refId, 'names the row, so a mark can sit on it');
  });

  it('every manager gets their own copy — a note is private to its recipient', async () => {
    const r = await store();
    const a = await manager(r);
    const b = await manager(r);
    await ingredient(r);
    await run('sweep', r, { sources: [stockToManagerSource] });
    const notes = await notesOf(r);
    assert.equal(notes.length, 2);
    assert.deepEqual(
      notes.map((n) => String(n.staffId)).sort(),
      [String(a._id), String(b._id)].sort(),
    );
  });

  it('no manager, no note — the owner is not the fallback here', async () => {
    const r = await store();
    await ingredient(r);
    await run('sweep', r, { sources: [stockToManagerSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('a low ingredient is attention, not urgent', async () => {
    const r = await store();
    await manager(r);
    await ingredient(r, { currentStock: 2 });
    await run('sweep', r, { sources: [stockToManagerSource] });
    const [n] = await notesOf(r);
    assert.equal(n.severity, 'attention');
    assert.match(n.body, /sirf 2 kg bacha hai \(5 kg hona chahiye\)/);
  });

  it('the sweep runs every fifteen minutes and the same paneer is not news four times an hour', async () => {
    const r = await store();
    await manager(r);
    await ingredient(r);
    for (let i = 0; i < 4; i += 1) await run('sweep', r, { sources: [stockToManagerSource] });
    assert.equal((await notesOf(r)).length, 1);
  });

  it('a well-stocked shop hears nothing', async () => {
    const r = await store();
    await manager(r);
    await ingredient(r, { currentStock: 50 });
    await run('sweep', r, { sources: [stockToManagerSource] });
    assert.equal((await notesOf(r)).length, 0);
  });
});

describe('walk-away cost (#227)', () => {
  const walked = (r, over = {}) => WaitlistEntry.collection.insertOne({
    _id: oid(), restaurantId: r._id, status: 'cancelled', cancelReason: 'customer_left',
    partySize: 2, createdAt: ist('2026-11-12T20:30'), cancelledAt: ist('2026-11-12T20:40'),
    updatedAt: new Date(), ...over,
  });
  const seated = (r, over = {}) => WaitlistEntry.collection.insertOne({
    _id: oid(), restaurantId: r._id, status: 'seated', partySize: 2, quotedWaitMinutes: 20,
    createdAt: ist('2026-11-12T19:00'), seatedAt: ist('2026-11-12T19:20'),
    updatedAt: new Date(), ...over,
  });
  const bill = (r, total) => Order.collection.insertOne({
    _id: oid(), restaurantId: r._id, orderNumber: `ORD-${Math.random()}`, status: 'served',
    total, payment: { status: 'paid', paidAt: ist('2026-11-12T20:00') },
    createdAt: ist('2026-11-12T20:00'), updatedAt: new Date(), items: [],
  });

  it('a fixture day with seven walk-aways yields the cost note, owner only', async () => {
    const r = await store();
    await manager(r);
    for (let i = 0; i < 7; i += 1) await walked(r);
    for (let i = 0; i < 4; i += 1) await seated(r);
    for (let i = 0; i < 4; i += 1) await bill(r, 1200);
    await run('night', r, { sources: [walkawayCostSource] });

    const notes = await notesOf(r);
    assert.equal(notes.length, 1, 'one note, and not one per manager');
    assert.equal(notes[0].role, 'owner');
    assert.equal(String(notes[0].staffId), String(r._id));
    assert.equal(notes[0].kind, 'night');
    assert.equal(notes[0].topic, 'tables', 'a routable domain, not the ask-path topic "wait"');
    assert.equal(notes[0].screen, 'tables');
    assert.equal(notes[0].facts.walkaways, 7);
    assert.equal(notes[0].facts.coversLost, 14);
    assert.match(notes[0].body, /7 party bina khaye chali gayi/);
  });

  it('the cost is actually COMPUTED from the day\'s bills', async () => {
    // The first version of this source handed `settledMatch` a {start, end}
    // pair where it wanted a range operator, so it matched no bills at all and
    // every note came out with `cost: null`. The old tests passed anyway —
    // they only ever asserted the *absence* of a figure. This asserts the
    // presence of the right one.
    const r = await store();
    for (let i = 0; i < 7; i += 1) await walked(r);          // 7 parties of 2 = 14 covers
    for (let i = 0; i < 10; i += 1) await seated(r);         // parties of 2
    for (let i = 0; i < 4; i += 1) await bill(r, 1200);      // ₹1,200 a bill => ₹600 a head
    await run('night', r, { sources: [walkawayCostSource] });
    const [n] = await notesOf(r);
    assert.equal(n.facts.bills, 4, 'the day\'s bills were found');
    assert.equal(n.facts.avgBill, 1200);
    assert.equal(n.facts.avgPartySize, 2);
    assert.equal(n.facts.basis, 'per_head');
    assert.equal(n.facts.cost, 8400);
    assert.match(n.body, /₹8,400/);
  });

  it('a quiet night says nothing at all', async () => {
    const r = await store();
    await walked(r);
    await bill(r, 1200);
    await run('night', r, { sources: [walkawayCostSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('a party the staff cancelled is not a walk-away', async () => {
    const r = await store();
    for (const cancelReason of ['customer_request', 'staff', 'customer_request', 'staff']) {
      await walked(r, { cancelReason });
    }
    await bill(r, 1200);
    await run('night', r, { sources: [walkawayCostSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('yesterday\'s walk-aways are not tonight\'s', async () => {
    const r = await store();
    for (let i = 0; i < 7; i += 1) {
      await walked(r, { createdAt: ist('2026-11-11T20:30'), cancelledAt: ist('2026-11-11T20:40') });
    }
    await bill(r, 1200);
    await run('night', r, { sources: [walkawayCostSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('another outlet\'s queue is not this one\'s', async () => {
    const mine = await store();
    const theirs = await store();
    for (let i = 0; i < 7; i += 1) await walked(theirs);
    await bill(mine, 1200);
    await run('night', mine, { sources: [walkawayCostSource] });
    assert.equal((await notesOf(mine)).length, 0);
  });

  it('Monday carries its own copy, so the night note is not re-sent as the week\'s', async () => {
    const r = await store();
    for (let i = 0; i < 7; i += 1) await walked(r);
    await bill(r, 1200);
    await run('night', r, { sources: [walkawayCostSource] });
    await run('monday', r, { sources: [walkawayCostSource] });
    const notes = await notesOf(r);
    assert.deepEqual(notes.map((n) => n.kind).sort(), ['monday', 'night']);
  });

  it('an unpaid bill is not revenue, so it cannot inflate the cost', async () => {
    const r = await store();
    for (let i = 0; i < 5; i += 1) await walked(r);
    await Order.collection.insertOne({
      _id: oid(), restaurantId: r._id, orderNumber: `ORD-${Math.random()}`, status: 'served',
      total: 99999, payment: { status: 'pending' }, createdAt: ist('2026-11-12T20:00'),
      updatedAt: new Date(), items: [],
    });
    await run('night', r, { sources: [walkawayCostSource] });
    const [n] = await notesOf(r);
    assert.equal(n.facts.cost, null, 'no settled bills: no money figure');
    assert.ok(!/₹/.test(n.body));
  });
});

describe('wellbeing (#222)', () => {
  const shift = (r, day, over = {}) => ShiftReport.collection.insertOne({
    _id: oid(), restaurantId: r._id, status: 'closed',
    shiftDate: ist(`${day}T14:00`), openedAt: ist(`${day}T10:00`), closedAt: ist(`${day}T23:00`),
    paymentSummary: { cash: { expected: 0, actual: 0, variance: 0 } },
    createdAt: new Date(), updatedAt: new Date(), ...over,
  });
  const dayBefore = (n) => {
    const d = new Date('2026-11-12T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };

  it('eleven days of the owner opening up gets the rest nudge, owner only', async () => {
    const r = await store();
    // Yesterday backwards: the morning note's claim is about days that ended.
    for (let i = 1; i <= 11; i += 1) await shift(r, dayBefore(i), { openedBy: r._id, closedBy: r._id });
    await run('morning', r, { sources: [wellbeingSource] });
    const notes = await notesOf(r);
    const rest = notes.find((n) => n.facts?.basis);
    assert.ok(rest, 'the nudge fired');
    assert.equal(rest.role, 'owner');
    assert.equal(String(rest.staffId), String(r._id));
    assert.equal(rest.facts.basis, 'owner');
    assert.equal(rest.facts.streak, 11);
    assert.match(rest.body, /Aap 11 din se/);
    assert.equal(rest.topic, 'wellbeing');
  });

  it('a shop open eleven days with no owner drawer says so about the SHOP', async () => {
    const r = await store();
    const other = oid();
    for (let i = 1; i <= 11; i += 1) await shift(r, dayBefore(i), { openedBy: other, closedBy: other });
    await run('morning', r, { sources: [wellbeingSource] });
    const rest = (await notesOf(r)).find((n) => n.facts?.basis);
    assert.equal(rest.facts.basis, 'shop');
    assert.match(rest.body, /Dukaan 11 din/);
  });

  it('a short streak says nothing', async () => {
    const r = await store();
    for (let i = 1; i <= 4; i += 1) await shift(r, dayBefore(i), { openedBy: r._id });
    await run('morning', r, { sources: [wellbeingSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('the nudge is weekly, not daily — nagging about rest gets Chotu muted', async () => {
    const r = await store();
    for (let i = 1; i <= 11; i += 1) await shift(r, dayBefore(i), { openedBy: r._id });
    await run('morning', r, { sources: [wellbeingSource] });
    await run('morning', r, { sources: [wellbeingSource] });
    assert.equal((await notesOf(r)).filter((n) => n.facts?.basis).length, 1);
  });

  it('the Monday shout-out names the week\'s top biller, owner only', async () => {
    const r = await store();
    const bill = (name, at) => Order.collection.insertOne({
      _id: oid(), restaurantId: r._id, orderNumber: `O-${Math.random()}`, status: 'served',
      total: 500, billedByName: name, payment: { status: 'paid', paidAt: at },
      createdAt: at, updatedAt: new Date(), items: [],
    });
    for (let i = 0; i < 30; i += 1) await bill('Ramesh', ist('2026-11-10T20:00'));
    for (let i = 0; i < 22; i += 1) await bill('Sunita', ist('2026-11-10T20:00'));
    await run('monday', r, { sources: [wellbeingSource] });
    const [n] = await notesOf(r);
    assert.equal(n.role, 'owner');
    assert.equal(n.kind, 'monday');
    assert.match(n.body, /Ramesh ne is hafte sabse zyada bill banaye — 30/);
  });

  it('the morning slot carries no shout-out, and Monday carries no rest nudge', async () => {
    const r = await store();
    for (let i = 1; i <= 11; i += 1) await shift(r, dayBefore(i), { openedBy: r._id });
    await run('monday', r, { sources: [wellbeingSource] });
    assert.equal((await notesOf(r)).filter((n) => n.facts?.basis).length, 0);
  });
});

describe('leak watch (#225)', () => {
  const settled = (r, over = {}) => Order.collection.insertOne({
    _id: oid(), restaurantId: r._id, orderNumber: `O-${Math.random()}`, status: 'served',
    total: 1000, discountAmount: 0, billedByName: 'Ramesh', punchedBy: oid(),
    payment: { status: 'paid', paidAt: ist('2026-11-12T20:00') },
    createdAt: ist('2026-11-12T20:00'), updatedAt: new Date(), items: [], ...over,
  });

  it('six discounted bills by one cashier triggers it, to the owner', async () => {
    const r = await store();
    const ramesh = oid();
    for (let i = 0; i < 6; i += 1) await settled(r, { punchedBy: ramesh, discountAmount: 400 });
    for (let i = 0; i < 20; i += 1) await settled(r, { punchedBy: ramesh });
    await run('night', r, { sources: [leakWatchSource] });

    const notes = await notesOf(r);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].role, 'owner');
    assert.equal(String(notes[0].staffId), String(r._id));
    assert.equal(notes[0].topic, 'leak_watch');
    assert.match(notes[0].body, /Ramesh ne aaj 6 bill par discount diya/);
  });

  it('a normal shift does not', async () => {
    const r = await store();
    const ramesh = oid();
    for (let i = 0; i < 2; i += 1) await settled(r, { punchedBy: ramesh, discountAmount: 50 });
    for (let i = 0; i < 30; i += 1) await settled(r, { punchedBy: ramesh });
    await run('night', r, { sources: [leakWatchSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('the OWNER\'s own discounts are never reported back to the owner', async () => {
    const r = await store();
    // punchedBy === the restaurant id is the owner themselves.
    for (let i = 0; i < 12; i += 1) await settled(r, { punchedBy: r._id, billedByName: 'Boss', discountAmount: 500 });
    await run('night', r, { sources: [leakWatchSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('a short drawer is reported with whoever closed it', async () => {
    const r = await store();
    await ShiftReport.collection.insertOne({
      _id: oid(), restaurantId: r._id, status: 'closed', shiftDate: ist('2026-11-12T14:00'),
      closedByName: 'Sunita', autoClosed: false,
      paymentSummary: { cash: { expected: 20000, actual: 18500, variance: -1500 } },
      createdAt: new Date(), updatedAt: new Date(),
    });
    await run('night', r, { sources: [leakWatchSource] });
    const [n] = await notesOf(r);
    assert.equal(n.facts.kind, 'drawer_gap');
    assert.match(n.body, /Sunita ke drawer mein ₹1,500 kam nikla/);
  });

  it('an auto-closed drawer is not a leak — nobody counted that cash', async () => {
    const r = await store();
    await ShiftReport.collection.insertOne({
      _id: oid(), restaurantId: r._id, status: 'closed', shiftDate: ist('2026-11-12T14:00'),
      closedByName: 'Sunita', autoClosed: true,
      paymentSummary: { cash: { expected: 20000, actual: 11000, variance: -9000 } },
      createdAt: new Date(), updatedAt: new Date(),
    });
    await run('night', r, { sources: [leakWatchSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('cancels are counted from cancelledAt, and yesterday\'s do not count', async () => {
    const r = await store();
    const ramesh = oid();
    for (let i = 0; i < 5; i += 1) {
      await settled(r, { punchedBy: ramesh, status: 'cancelled', cancelledAt: ist('2026-11-11T20:00'), payment: { status: 'pending' } });
    }
    await run('night', r, { sources: [leakWatchSource] });
    assert.equal((await notesOf(r)).length, 0);
  });

  it('the topic is owner-only in scope.js, so no routing change can widen it', () => {
    const restaurant = { _id: 'r1', plan: { tier: 'growth', isActive: true }, flags: {} };
    const ask = (role) => canRouteNote({
      role, modulePerms: ['reports', 'orders', 'inventory', 'team'],
      restaurant, outletId: 'r1', topic: 'leak_watch',
    });
    assert.equal(ask('owner'), true);
    for (const role of ['manager', 'supervisor', 'cashier', 'kitchen']) {
      assert.equal(ask(role), false, role);
    }
  });
});



describe('B10 trial expiry (#228)', () => {
  it('does not notify while the 30-day trial is active', async () => {
    const r = await store({
      plan: {
        chotuTrialEndsAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });

    const out = await run('sweep', r, { sources: [trialExpirySource] });

    assert.equal(out.written, 0);
    assert.equal((await notesOf(r)).length, 0);
  });

  it('writes one owner-only alert after the 30-day trial expires', async () => {
    const r = await store({
      plan: {
        chotuTrialEndsAt: new Date('2026-10-31T00:00:00.000Z'),
      },
    });

    const out = await run('sweep', r, { sources: [trialExpirySource] });

    assert.equal(out.written, 1);

    const [note] = await notesOf(r);
    assert.equal(note.role, 'owner');
    assert.equal(String(note.staffId), String(r._id));
    assert.equal(note.kind, 'alert');
    assert.equal(note.topic, 'chotu_trial');
    assert.equal(note.source, 'trial-expiry');
    assert.equal(note.dedupeKey, 'chotu-trial-ended');
    assert.match(note.body, /30-day trial khatam ho gaya/);
  });

  it('does not send the expiry note again on a later business day', async () => {
    const r = await store({
      plan: {
        chotuTrialEndsAt: new Date('2026-10-31T00:00:00.000Z'),
      },
    });

    await run('sweep', r, { sources: [trialExpirySource] });

    const again = await runSources(
      {
        slot: 'sweep',
        restaurant: r,
        businessDay: '2026-11-13',
        tier: 'light',
        now: new Date('2026-11-13T22:30:00.000Z'),
      },
      { sources: [trialExpirySource], log: () => {} },
    );

    assert.equal(again.written, 0);
    assert.equal((await notesOf(r)).length, 1);
  });
});
