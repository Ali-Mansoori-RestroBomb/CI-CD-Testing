import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, OpsOutcome, OpsRule, OpsCase, OpsDayClose;
const oid = () => new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('./Restaurant.js'));
  ({ default: OpsOutcome } = await import('./OpsOutcome.js'));
  ({ default: OpsRule } = await import('./OpsRule.js'));
  ({ default: OpsCase } = await import('./OpsCase.js'));
  ({ default: OpsDayClose } = await import('./OpsDayClose.js'));
  await Promise.all([OpsOutcome, OpsRule, OpsCase, OpsDayClose].map((m) => m.init()));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

const outcome = (o = {}) => ({
  restaurantId: o.restaurantId || oid(), ymd: '2026-10-20', itemKey: 'chk:a:1',
  source: 'checklist', label: 'Clean the grill', category: 'Hygiene',
  staffId: oid(), staffName: 'Ramesh', outcome: 'done', ...o,
});
const rule = (o = {}) => ({
  restaurantId: oid(), name: 'Missed 3 days', effect: 'penalty', amount: 100,
  mode: 'auto', condition: { kind: 'missed_streak', n: 3 }, items: { kind: 'any' }, ...o,
});

describe('Restaurant flag + setting', () => {
  it('flags.opsIncentives defaults false; judgeFrom is YMD-only', async () => {
    const r = new Restaurant({ name: 'X' });
    assert.equal(r.flags.opsIncentives, false);
    r.set('settings.opsIncentives.judgeFrom', 'tomorrow');
    assert.ok(r.validateSync()?.errors['settings.opsIncentives.judgeFrom']);
    r.set('settings.opsIncentives.judgeFrom', '2026-11-01');
    assert.equal(r.validateSync()?.errors['settings.opsIncentives.judgeFrom'], undefined);
  });
});

describe('OpsOutcome', () => {
  it('creates with defaults', async () => {
    const d = await OpsOutcome.create(outcome());
    assert.equal(d.flagNo, 0);
    assert.equal(d.unowned, false);
    assert.deepEqual([...d.photoUrls], []);
  });
  it('duplicate key collides', async () => {
    const o = outcome();
    await OpsOutcome.create(o);
    await assert.rejects(OpsOutcome.create(o), (e) => e.code === 11000);
  });
  it('two unowned rows for the same item/day collide', async () => {
    const o = outcome({ staffId: null, staffName: '', unowned: true });
    await OpsOutcome.create(o);
    await assert.rejects(OpsOutcome.create(o), (e) => e.code === 11000);
  });
  it('a different flagNo is a different row', async () => {
    const o = outcome();
    await OpsOutcome.create(o);
    await OpsOutcome.create({ ...o, flagNo: 1 });
  });
  it('rejects a bad outcome', () => {
    assert.ok(new OpsOutcome(outcome({ outcome: 'meh' })).validateSync().errors.outcome);
  });
});

describe('OpsRule', () => {
  it('creates a valid outlet rule', async () => {
    const d = await OpsRule.create(rule());
    assert.equal(d.isActive, true);
  });
  it('creates a valid group rule', async () => {
    await OpsRule.create(rule({ restaurantId: null, groupId: oid() }));
  });
  it('refuses both groupId and restaurantId', async () => {
    await assert.rejects(new OpsRule(rule({ groupId: oid() })).validate(), /exactly one/);
  });
  it('refuses neither', async () => {
    await assert.rejects(new OpsRule(rule({ restaurantId: null })).validate(), /exactly one/);
  });
  it('refuses amount 0', () => {
    assert.ok(new OpsRule(rule({ amount: 0 })).validateSync().errors.amount);
  });
});

describe('OpsCase', () => {
  const c = (o = {}) => ({
    restaurantId: oid(), ruleId: oid(), ruleName: 'R', effect: 'penalty', staffId: oid(),
    staffName: 'Ramesh', proposedAmount: 100, windowEnd: '2026-10-22', firingKey: '2026-10-16..2026-10-22', ...o,
  });
  it('creates with pending default; unique on rule+staff+firingKey', async () => {
    const o = c();
    const d = await OpsCase.create(o);
    assert.equal(d.status, 'pending');
    assert.equal(d.cooOnly, false);
    await assert.rejects(OpsCase.create({ ...o, restaurantId: oid() }), (e) => e.code === 11000);
  });
});

describe('OpsDayClose', () => {
  it('creates; unique on restaurant+ymd', async () => {
    const o = { restaurantId: oid(), ymd: '2026-10-22', counts: { outcomes: 5, cases: 1 } };
    const d = await OpsDayClose.create(o);
    assert.ok(d.closedAt);
    await assert.rejects(OpsDayClose.create(o), (e) => e.code === 11000);
  });
});
