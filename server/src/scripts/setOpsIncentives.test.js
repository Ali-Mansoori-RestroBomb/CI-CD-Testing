import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, setOpsIncentives, parseArgs;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'setOpsIncentivesTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  // Importing the module must not connect to anything (the CLI main is guarded).
  ({ setOpsIncentives, parseArgs } = await import('./set-ops-incentives.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

let seq = 0;
async function store(name, extra = {}) {
  seq += 1;
  return Restaurant.create({
    name,
    owner: { name: 'Owner', email: `ops-inc-${seq}@example.com`, phone: '9999999999', passwordHash: 'x' },
    ...extra,
    flags: { ops: true, ...(extra.flags || {}) },
  });
}
const reload = (id) => Restaurant.findById(id).lean();

beforeEach(async () => { await Restaurant.deleteMany({}); });

describe('set-ops-incentives', () => {
  it('dry run writes nothing but reports what would change', async () => {
    const r = await store('Sip & Kush');
    const out = await setOpsIncentives({ match: 'sip', state: 'on', apply: false, today: '2026-10-24' });
    assert.equal(out.applied, false);
    assert.equal(out.stores.length, 1);
    assert.equal(out.stores[0].judgeFromAfter, '2026-10-24');
    const doc = await reload(r._id);
    assert.equal(doc.flags?.opsIncentives, false);
    assert.equal(doc.settings?.opsIncentives?.judgeFrom, undefined);
  });

  it('--apply on sets the flag and judgeFrom = today when absent', async () => {
    const r = await store('Sip & Kush');
    await setOpsIncentives({ match: 'sip', state: 'on', apply: true, today: '2026-10-24' });
    const doc = await reload(r._id);
    assert.equal(doc.flags.opsIncentives, true);
    assert.equal(doc.settings.opsIncentives.judgeFrom, '2026-10-24');
  });

  it('keeps an existing judgeFrom when already on', async () => {
    const r = await store('Sip & Kush', {
      flags: { opsIncentives: true },
      settings: { opsIncentives: { judgeFrom: '2026-10-01' } },
    });
    const out = await setOpsIncentives({ match: 'sip', state: 'on', apply: true, today: '2026-10-24' });
    assert.equal(out.changed, 0);
    assert.equal((await reload(r._id)).settings.opsIncentives.judgeFrom, '2026-10-01');
  });

  it('resets judgeFrom to today when turning on from off, so the off period is never judged', async () => {
    const r = await store('Sip & Kush', {
      flags: { opsIncentives: false },
      settings: { opsIncentives: { judgeFrom: '2026-10-01' } },
    });
    await setOpsIncentives({ match: 'sip', state: 'on', apply: true, today: '2026-10-24' });
    const doc = await reload(r._id);
    assert.equal(doc.flags.opsIncentives, true);
    assert.equal(doc.settings.opsIncentives.judgeFrom, '2026-10-24');
  });

  it('refuses to turn on while Ops itself is off, and writes nothing', async () => {
    const r = await store('Sip & Kush', { flags: { ops: false } });
    const out = await setOpsIncentives({ match: 'sip', state: 'on', apply: true, today: '2026-10-24' });
    assert.equal(out.refused, true);
    assert.match(out.reason, /turn ops on first/i);
    const doc = await reload(r._id);
    assert.equal(doc.flags.opsIncentives, false);
    assert.equal(doc.settings?.opsIncentives?.judgeFrom, undefined);
  });

  it('off still works while Ops is off', async () => {
    const r = await store('Sip & Kush', { flags: { ops: false, opsIncentives: true } });
    const out = await setOpsIncentives({ match: 'sip', state: 'off', apply: true, today: '2026-10-24' });
    assert.equal(out.refused, undefined);
    assert.equal((await reload(r._id)).flags.opsIncentives, false);
  });

  it('--judge-from overrides an existing judgeFrom', async () => {
    const r = await store('Sip & Kush', { settings: { opsIncentives: { judgeFrom: '2026-10-01' } } });
    await setOpsIncentives({ match: 'sip', state: 'on', judgeFrom: '2026-10-10', apply: true, today: '2026-10-24' });
    assert.equal((await reload(r._id)).settings.opsIncentives.judgeFrom, '2026-10-10');
  });

  it('off clears the flag and leaves judgeFrom alone', async () => {
    const r = await store('Sip & Kush', {
      flags: { opsIncentives: true },
      settings: { opsIncentives: { judgeFrom: '2026-10-01' } },
    });
    await setOpsIncentives({ match: 'sip', state: 'off', apply: true, today: '2026-10-24' });
    const doc = await reload(r._id);
    assert.equal(doc.flags.opsIncentives, false);
    assert.equal(doc.settings.opsIncentives.judgeFrom, '2026-10-01');
  });

  it('refuses an ambiguous substring and writes nothing', async () => {
    const a = await store('Sip & Kush');
    const b = await store('Sip & Kush - Test Branch B');
    const out = await setOpsIncentives({ match: 'sip & kush', state: 'on', apply: true, today: '2026-10-24' });
    assert.equal(out.refused, true);
    assert.equal(out.matches.length, 2);
    assert.equal((await reload(a._id)).flags.opsIncentives, false);
    assert.equal((await reload(b._id)).flags.opsIncentives, false);
  });

  it('a 24-hex id matches by exact _id even when the name is ambiguous', async () => {
    await store('Sip & Kush');
    const b = await store('Sip & Kush - Test Branch B');
    const out = await setOpsIncentives({ match: String(b._id), state: 'on', apply: true, today: '2026-10-24' });
    assert.equal(out.refused, undefined);
    assert.equal(out.stores.length, 1);
    assert.equal((await reload(b._id)).flags.opsIncentives, true);
    assert.equal(await Restaurant.countDocuments({ 'flags.opsIncentives': true }), 1);
  });

  it('refuses when nothing matches', async () => {
    await store('Sip & Kush');
    const out = await setOpsIncentives({ match: 'nope', state: 'on', apply: true, today: '2026-10-24' });
    assert.equal(out.refused, true);
    assert.equal(out.matches.length, 0);
  });

  it('rejects an invalid --judge-from before touching anything', async () => {
    const r = await store('Sip & Kush');
    for (const bad of ['2026-13-01', '24-10-2026', '2026-02-30', 'tomorrow']) {
      await assert.rejects(
        setOpsIncentives({ match: 'sip', state: 'on', judgeFrom: bad, apply: true, today: '2026-10-24' }),
        /judge-from/i,
      );
    }
    assert.equal((await reload(r._id)).flags.opsIncentives, false);
  });

  it('rejects --judge-from with off, and a bad state', async () => {
    await store('Sip & Kush');
    await assert.rejects(setOpsIncentives({ match: 'sip', state: 'off', judgeFrom: '2026-10-10', apply: true }), /judge-from/i);
    await assert.rejects(setOpsIncentives({ match: 'sip', state: 'maybe', apply: true }), /on.*off/i);
  });

  it('parseArgs: --judge-from with no value is an error, not undefined', () => {
    assert.throws(() => parseArgs(['sip', 'on', '--judge-from']), /judge-from/i);
    assert.throws(() => parseArgs(['sip', 'on', '--judge-from', '--apply']), /judge-from/i);
    assert.deepEqual(parseArgs(['sip', 'on', '--judge-from', '2026-10-10', '--apply']),
      { match: 'sip', state: 'on', judgeFrom: '2026-10-10', apply: true });
    assert.deepEqual(parseArgs(['sip', 'off']), { match: 'sip', state: 'off', judgeFrom: undefined, apply: false });
  });
});
