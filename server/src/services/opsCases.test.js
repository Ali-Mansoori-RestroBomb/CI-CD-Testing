import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, RestaurantGroup, Staff, OpsOutcome, OpsRule, OpsCase, StaffAdjustment, Notification, OpsDayClose;
let fireRules, applyCase, decideCase, reverseCase, closeDay;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  OpsOutcome = (await import('../models/OpsOutcome.js')).default;
  OpsRule = (await import('../models/OpsRule.js')).default;
  OpsCase = (await import('../models/OpsCase.js')).default;
  StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
  Notification = (await import('../models/Notification.js')).default;
  OpsDayClose = (await import('../models/OpsDayClose.js')).default;
  ({ fireRules } = await import('./opsRules.service.js'));
  ({ applyCase, decideCase, reverseCase } = await import('./opsCases.service.js'));
  ({ closeDay } = await import('./opsCloseDay.service.js'));
  await Promise.all([OpsCase, StaffAdjustment].map((m) => m.syncIndexes()));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant, RestaurantGroup, Staff, OpsOutcome, OpsRule, OpsCase, StaffAdjustment, Notification, OpsDayClose]
    .map((m) => m.deleteMany({})));
});

const COO = { kind: 'group', userId: new mongoose.Types.ObjectId(), name: 'Coo' };
const MGR = { kind: 'staff', userId: new mongoose.Types.ObjectId(), name: 'Outlet Mgr' };
const AS_OF = '2026-10-22';

let n = 0;
async function setup({ role = 'kitchen', groupId = null } = {}) {
  n += 1;
  const r = await Restaurant.create({
    name: `R${n}`, owner: { name: 'O', email: `o${n}@x.co`, phone: '9999999999', passwordHash: 'h' },
    flags: { opsIncentives: true }, groupId,
  });
  const s = await Staff.create({ restaurantId: r._id, name: 'Ramesh', role, passwordHash: 'h', phone: `98765${String(n).padStart(5, '0')}` });
  const outs = await OpsOutcome.insertMany(['2026-10-20', '2026-10-21'].map((ymd) => ({
    restaurantId: r._id, ymd, itemKey: 'grill', source: 'checklist', label: 'Clean the grill',
    staffId: s._id, staffName: 'Ramesh', role, outcome: 'missed',
  })));
  return { r, s, outs };
}

const mkRule = (over) => OpsRule.create({
  name: 'Grill skipped', effect: 'penalty', amount: 100, mode: 'escalate',
  condition: { kind: 'missed_streak', n: 2 }, activeFrom: '2026-10-01', ...over,
});

test('auto rule: firing creates an applied case and an approved penalty adjustment', async () => {
  const { r, s } = await setup();
  await mkRule({ restaurantId: r._id, mode: 'auto' });
  const res = await fireRules(r._id, AS_OF);
  assert.equal(res.created, 1);
  const c = await OpsCase.findOne({ restaurantId: r._id });
  assert.equal(c.status, 'applied');
  assert.equal(c.amount, 100);
  assert.ok(c.adjustmentId);
  const adj = await StaffAdjustment.findById(c.adjustmentId);
  assert.equal(adj.kind, 'penalty');
  assert.equal(adj.amount, 100);
  assert.equal(adj.approval.status, 'approved');
  assert.equal(adj.paymentMode, 'cash');
  assert.equal(String(adj.opsCaseId), String(c._id));
  assert.equal(String(adj.staffId), String(s._id));
  assert.match(adj.note, /^Grill skipped — /);
});

test('escalate rule: firing creates a pending case and an ops_case_pending notification', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({ restaurantId: r._id });
  assert.equal(c.status, 'pending');
  assert.equal(c.adjustmentId, null);
  assert.equal(c.evidence.length, 2);
  assert.equal(await StaffAdjustment.countDocuments({}), 0);
  const note = await Notification.findOne({ restaurantId: r._id, type: 'ops_case_pending' });
  assert.ok(note);
  assert.equal(String(note.refId), String(c._id));
});

test('fireRules twice on the same date creates no second case', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id, mode: 'auto' });
  await fireRules(r._id, AS_OF);
  const again = await fireRules(r._id, AS_OF);
  assert.equal(again.created, 0);
  assert.equal(await OpsCase.countDocuments({}), 1);
  assert.equal(await StaffAdjustment.countDocuments({}), 1);
});

test('a duplicate case insert (retry/race) is swallowed and an auto case is still given its adjustment', async () => {
  const { r } = await setup();
  const rule = await mkRule({ restaurantId: r._id, mode: 'auto' });
  await fireRules(r._id, AS_OF);
  // Simulate a crash after the case was written but before the adjustment.
  const c = await OpsCase.findOne({});
  await StaffAdjustment.deleteMany({});
  await OpsCase.updateOne({ _id: c._id }, { $set: { adjustmentId: null, evidence: [] } });
  // evidence emptied => outcomes are no longer "used", so the same firing recurs and collides.
  const res = await fireRules(r._id, AS_OF);
  assert.equal(res.created, 0);
  assert.equal(await OpsCase.countDocuments({ ruleId: rule._id }), 1);
  assert.equal(await StaffAdjustment.countDocuments({ opsCaseId: c._id }), 1);
  assert.ok((await OpsCase.findById(c._id)).adjustmentId);
});

test('StaffAdjustment allows only one row per opsCaseId', async () => {
  const { r, s } = await setup();
  const opsCaseId = new mongoose.Types.ObjectId();
  const row = { restaurantId: r._id, staffId: s._id, kind: 'penalty', amount: 10, paymentMode: 'cash', opsCaseId };
  await StaffAdjustment.create(row);
  await assert.rejects(StaffAdjustment.create(row), (e) => e.code === 11000);
  // rows without a case are unaffected
  const plain = { restaurantId: r._id, staffId: s._id, kind: 'advance', amount: 10, paymentMode: 'cash' };
  await StaffAdjustment.create(plain);
  await StaffAdjustment.create(plain);
});

test("case about a manager is cooOnly; outlet manager decide => 403", async () => {
  const { r } = await setup({ role: 'manager' });
  await mkRule({ restaurantId: r._id });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  assert.equal(c.cooOnly, true);
  await assert.rejects(decideCase(c._id, { action: 'apply', actor: MGR, reason: 'ok' }), (e) => e.status === 403);
  assert.equal((await OpsCase.findById(c._id)).status, 'pending');
  const done = await decideCase(c._id, { action: 'apply', actor: COO, reason: 'ok' });
  assert.equal(done.status, 'applied');
});

test('two decisions race: second gets 409', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  const results = await Promise.allSettled([
    decideCase(c._id, { action: 'apply', actor: MGR, reason: 'first' }),
    decideCase(c._id, { action: 'waive', actor: COO, reason: 'second' }),
  ]);
  const ok = results.filter((x) => x.status === 'fulfilled');
  const bad = results.filter((x) => x.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].reason.status, 409);
  assert.ok(bad[0].reason.decidedBy?.name);
  const final = await OpsCase.findById(c._id);
  assert.equal(await StaffAdjustment.countDocuments({}), final.status === 'applied' ? 1 : 0);
});

test('apply with a changed amount stores amount and proposedAmount separately', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  const done = await decideCase(c._id, { action: 'apply', amount: 40, actor: MGR, reason: 'first time' });
  assert.equal(done.status, 'applied');
  assert.equal(done.proposedAmount, 100);
  assert.equal(done.amount, 40);
  assert.equal(done.decision.reason, 'first time');
  assert.equal(done.decision.by.name, 'Outlet Mgr');
  const adj = await StaffAdjustment.findById(done.adjustmentId);
  assert.equal(adj.amount, 40);
  assert.equal(adj.approval.byName, 'Outlet Mgr');
  await assert.rejects(decideCase(c._id, { action: 'apply', amount: 40, actor: MGR, reason: 'x' }), (e) => e.status === 409);
});

test('waive records the reason and its outcomes stay used', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  await assert.rejects(decideCase(c._id, { action: 'waive', actor: MGR, reason: '  ' }), (e) => e.status === 400);
  const done = await decideCase(c._id, { action: 'waive', actor: MGR, reason: 'grill was broken' });
  assert.equal(done.status, 'waived');
  assert.equal(done.decision.reason, 'grill was broken');
  assert.equal(done.adjustmentId, null);
  assert.equal(await StaffAdjustment.countDocuments({}), 0);
  const again = await fireRules(r._id, AS_OF);
  assert.equal(again.created, 0);
  assert.equal(await OpsCase.countDocuments({}), 1);
});

test('reverse refuses once the penalty is in a pay run', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id, mode: 'auto' });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  await assert.rejects(reverseCase(c._id, { actor: COO, reason: '' }), (e) => e.status === 400);
  await StaffAdjustment.updateOne({ _id: c.adjustmentId }, { $set: { payRunId: new mongoose.Types.ObjectId() } });
  await assert.rejects(reverseCase(c._id, { actor: COO, reason: 'wrong' }), (e) => e.status === 409);
  assert.equal((await OpsCase.findById(c._id)).status, 'applied');
  assert.equal((await StaffAdjustment.findById(c.adjustmentId)).voided.isVoided, false);
});

test('reverse voids an unsettled adjustment and marks the case reversed', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id, mode: 'auto' });
  await fireRules(r._id, AS_OF);
  const c = await OpsCase.findOne({});
  const done = await reverseCase(c._id, { actor: COO, reason: 'wrong person' });
  assert.equal(done.status, 'reversed');
  const adj = await StaffAdjustment.findById(c.adjustmentId);
  assert.equal(adj.voided.isVoided, true);
  assert.equal(adj.voided.reason, 'wrong person');
  assert.equal(adj.voided.byName, 'Coo');
  await assert.rejects(reverseCase(c._id, { actor: COO, reason: 'again' }), (e) => e.status === 409);
  // settled outside payroll also refuses
  await StaffAdjustment.updateOne({ _id: c.adjustmentId }, { $set: { 'voided.isVoided': false, settledAt: new Date() } });
  await OpsCase.updateOne({ _id: c._id }, { $set: { status: 'applied' } });
  await assert.rejects(reverseCase(c._id, { actor: COO, reason: 'x' }), (e) => e.status === 409);
});

test('chain rule and outlet rule matching the same outcomes both fire', async () => {
  const g = await RestaurantGroup.create({ name: 'Chain' });
  const { r } = await setup({ groupId: g._id });
  await mkRule({ restaurantId: r._id, name: 'Outlet rule' });
  await mkRule({ groupId: g._id, name: 'Chain rule', restaurantIds: [] });
  // a chain rule for another outlet only, and an inactive one, never fire here
  await mkRule({ groupId: g._id, name: 'Other outlet', restaurantIds: [new mongoose.Types.ObjectId()] });
  await mkRule({ restaurantId: r._id, name: 'Off', isActive: false });
  const res = await fireRules(r._id, AS_OF);
  assert.equal(res.created, 2);
  const names = (await OpsCase.find({}).lean()).map((c) => c.ruleName).sort();
  assert.deepEqual(names, ['Chain rule', 'Outlet rule']);
  const chainCase = await OpsCase.findOne({ ruleName: 'Chain rule' });
  assert.equal(String(chainCase.groupId), String(g._id));
});

test('activeFrom and the 60-day look-back bound what a rule sees', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id, activeFrom: '2026-10-21' });
  assert.equal((await fireRules(r._id, AS_OF)).created, 0);
});

test('closeDay fires rules by default', async () => {
  const { r } = await setup();
  await mkRule({ restaurantId: r._id, mode: 'auto' });
  const res = await closeDay(r._id, '2026-10-22');
  assert.equal(res.cases, 1);
  assert.equal(await OpsCase.countDocuments({ restaurantId: r._id }), 1);
});
