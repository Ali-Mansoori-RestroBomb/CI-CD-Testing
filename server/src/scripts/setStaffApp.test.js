import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, setStaffApp, parseArgs;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'setStaffAppTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  // Importing the module must not connect to anything (the CLI main is guarded).
  ({ setStaffApp, parseArgs } = await import('./set-staff-app.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

let seq = 0;
async function store(name, flags = { hrms: true }) {
  seq += 1;
  return Restaurant.create({
    name,
    owner: { name: 'Owner', email: `staff-app-${seq}@example.com`, phone: '9999999999', passwordHash: 'x' },
    flags,
  });
}
const reload = (id) => Restaurant.findById(id).lean();

beforeEach(async () => { await Restaurant.deleteMany({}); });

describe('set-staff-app', () => {
  it('dry run writes nothing but reports what would change', async () => {
    const r = await store('Sip & Kush');
    const out = await setStaffApp({ match: 'sip', state: 'on', apply: false });
    assert.equal(out.applied, false);
    assert.equal(out.changed, 1);
    assert.equal(out.stores[0].willBeOn, true);
    assert.equal((await reload(r._id)).flags.staffApp, false);
  });

  it('--apply on sets the flag; off clears it', async () => {
    const r = await store('Sip & Kush');
    const on = await setStaffApp({ match: 'Sip & Ku', state: 'on', apply: true });
    assert.equal(on.applied, true);
    assert.equal((await reload(r._id)).flags.staffApp, true);
    const off = await setStaffApp({ match: String(r._id), state: 'off', apply: true });
    assert.equal(off.applied, true);
    assert.equal((await reload(r._id)).flags.staffApp, false);
  });

  it('re-running into the same state changes nothing', async () => {
    await store('Sip & Kush', { hrms: true, staffApp: true });
    const out = await setStaffApp({ match: 'sip', state: 'on', apply: true });
    assert.equal(out.changed, 0);
    assert.equal(out.applied, false);
  });

  it('an ambiguous substring refuses and flips nothing', async () => {
    const a = await store('Sip & Kush');
    const b = await store('Sip & Kush - Branch B');
    const out = await setStaffApp({ match: 'sip & kush', state: 'on', apply: true });
    assert.equal(out.refused, true);
    assert.equal(out.matches.length, 2);
    assert.match(out.reason, /matches 2 stores/);
    assert.equal((await reload(a._id)).flags.staffApp, false);
    assert.equal((await reload(b._id)).flags.staffApp, false);
  });

  it('an exact _id picks one store even when the name is ambiguous', async () => {
    const a = await store('Sip & Kush');
    const b = await store('Sip & Kush - Branch B');
    const out = await setStaffApp({ match: String(b._id), state: 'on', apply: true });
    assert.equal(out.applied, true);
    assert.equal((await reload(a._id)).flags.staffApp, false);
    assert.equal((await reload(b._id)).flags.staffApp, true);
  });

  it('refuses ON without flags.hrms, and writes nothing', async () => {
    const r = await store('Sip & Kush', { hrms: false });
    const out = await setStaffApp({ match: 'sip', state: 'on', apply: true });
    assert.equal(out.refused, true);
    assert.match(out.reason, /hrms/);
    assert.equal((await reload(r._id)).flags.staffApp, false);
  });

  it('turning OFF is allowed even when HR is off', async () => {
    const r = await store('Sip & Kush', { hrms: false, staffApp: true });
    const out = await setStaffApp({ match: 'sip', state: 'off', apply: true });
    assert.equal(out.applied, true);
    assert.equal((await reload(r._id)).flags.staffApp, false);
  });

  it('refuses no match, a bad state and a blank store', async () => {
    const none = await setStaffApp({ match: 'nowhere', state: 'on' });
    assert.equal(none.refused, true);
    await assert.rejects(() => setStaffApp({ match: 'x', state: 'maybe' }), /on" or "off/);
    await assert.rejects(() => setStaffApp({ match: '  ', state: 'on' }), /Name a store/);
  });

  it('parseArgs reads match, state and --apply', () => {
    assert.deepEqual(parseArgs(['Sip', 'on', '--apply']), { match: 'Sip', state: 'on', apply: true });
    assert.deepEqual(parseArgs(['Sip', 'off']), { match: 'Sip', state: 'off', apply: false });
  });
});
