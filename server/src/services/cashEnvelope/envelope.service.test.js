import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, ShiftReport, EnvelopeDeposit, svc;
const D = (s) => new Date(s);

describe('cash envelope service', () => {
  let r;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../../models/Restaurant.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    EnvelopeDeposit = (await import('../../models/EnvelopeDeposit.js')).default;
    svc = await import('./envelope.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, ShiftReport, EnvelopeDeposit].map((M) => M.deleteMany({})));
    r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { cashEnvelope: true } });
  });
  const close = (closedAt, actual, expected, retainedFloat) => ShiftReport.create({
    restaurantId: r._id, status: 'closed', openedAt: new Date(closedAt.getTime() - 3600e3), closedAt, shiftDate: closedAt,
    retainedFloat, paymentSummary: { cash: { actual, expected } },
  });

  it('addition = counted − float; expected when counted missing; 0 without float', () => {
    assert.equal(svc.envelopeAddition({ retainedFloat: 105, paymentSummary: { cash: { actual: 815, expected: 900 } } }), 710);
    assert.equal(svc.envelopeAddition({ retainedFloat: 100, paymentSummary: { cash: { expected: 400 } } }), 300);
    assert.equal(svc.envelopeAddition({ retainedFloat: null, paymentSummary: { cash: { actual: 815 } } }), 0);
    assert.equal(svc.envelopeAddition({ retainedFloat: 900, paymentSummary: { cash: { actual: 815 } } }), 0);
  });

  it('balance = opening + additions since start − deposits; earlier closes ignored', async () => {
    await close(D('2026-10-01T22:00:00Z'), 1000, 1000, 100); // before start
    await svc.startEnvelope(r._id, { openingBalance: 200, startedAt: D('2026-10-02T00:00:00Z') });
    await close(D('2026-10-02T22:00:00Z'), 815, 815, 105);   // +710
    await close(D('2026-10-03T22:00:00Z'), 300, 300, null);  // +0
    await svc.createDeposit(r._id, { amount: 500, recordedBy: { name: 'M' } });
    const e = await svc.getEnvelope(r._id);
    assert.equal(e.balance, 410);
    assert.equal(e.additions.length >= 1, true);
  });

  it('deposit over balance refused; void restores; start locked after a deposit', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 300, startedAt: D('2026-10-01T00:00:00Z') });
    await assert.rejects(svc.createDeposit(r._id, { amount: 300.01, recordedBy: {} }), (err) => err.status === 400 && /only has/i.test(err.message));
    const d = await svc.createDeposit(r._id, { amount: 300, recordedBy: {} });
    assert.equal((await svc.getEnvelope(r._id)).balance, 0);
    await assert.rejects(svc.startEnvelope(r._id, { openingBalance: 999 }), (err) => err.status === 409);
    await svc.voidDeposit(r._id, String(d._id), { byName: 'O', reason: 'wrong' });
    assert.equal((await svc.getEnvelope(r._id)).balance, 300);
  });

  it('concurrent deposits cannot overdraw', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') });
    const res = await Promise.allSettled([svc.createDeposit(r._id, { amount: 80, recordedBy: {} }), svc.createDeposit(r._id, { amount: 80, recordedBy: {} })]);
    assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
    assert.ok((await svc.getEnvelope(r._id)).balance >= 0);
  });

  it('not started → deposit refused', async () => {
    await assert.rejects(svc.createDeposit(r._id, { amount: 1, recordedBy: {} }), (err) => err.status === 400 && /start/i.test(err.message));
  });
});
