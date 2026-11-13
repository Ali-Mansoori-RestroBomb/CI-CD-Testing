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
    Order.collection.deleteMany({}),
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
    assert.equal(notes[0].topic, 'wait');
    assert.equal(notes[0].screen, 'tables');
    assert.equal(notes[0].facts.walkaways, 7);
    assert.equal(notes[0].facts.coversLost, 14);
    assert.match(notes[0].body, /7 party bina khaye chali gayi/);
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
