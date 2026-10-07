// server/src/controllers/cashEnvelopeSettingsGuard.test.js
//
// Fix round 1: cash envelope's start/opening-balance/deposited-total moved off
// Restaurant.settings entirely into their own CashEnvelope collection (see
// envelope.service.js's top comment for why — the old settings.cashEnvelope +
// rev scheme let a stray/stale settings save race a deposit/void/start).
// `patchMe` still drops a stray `settings.cashEnvelope` block defensively —
// several settings screens resend the whole settings object — but there is no
// longer a Restaurant field for it to clobber. What matters now is simply
// that posting one through this route never creates or alters the live
// CashEnvelope document, same shape as payrollSettingsGuard.test.js.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import CashEnvelope from '../models/CashEnvelope.js';
import { patchMe } from './restaurant.controller.js';
import { startEnvelope } from '../services/cashEnvelope/envelope.service.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await CashEnvelope.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), CashEnvelope.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { cashEnvelope: true },
  });
  rid = r._id.toString();
  await startEnvelope(rid, { openingBalance: 200, startedAt: new Date('2026-10-01T00:00:00Z') });
});

async function patch(role, body) {
  const req = { user: { restaurantId: rid, id: rid, role }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return {
    res,
    doc: await Restaurant.findById(rid).lean(),
    env: await CashEnvelope.findOne({ restaurantId: rid }).lean(),
  };
}

describe('settings.cashEnvelope cannot reach the CashEnvelope doc through PATCH /restaurants/me', () => {
  test('a manager posting a stray cashEnvelope block does not create or alter the CashEnvelope doc', async () => {
    const { res, env } = await patch('manager', { settings: { cashEnvelope: { openingBalance: 999, startedAt: null } } });
    assert.equal(res.statusCode, 200, 'the save itself succeeds; the cashEnvelope key is dropped');
    assert.equal(env.openingBalance, 200, 'the live CashEnvelope doc must be untouched');
    assert.equal(new Date(env.startedAt).toISOString(), '2026-10-01T00:00:00.000Z');
  });

  test('not even the owner edits it here — there is one door, and it is envelope.service', async () => {
    const { env } = await patch('owner', { settings: { cashEnvelope: { openingBalance: 1, startedAt: new Date('2030-01-01') } } });
    assert.equal(env.openingBalance, 200);
    assert.equal(new Date(env.startedAt).toISOString(), '2026-10-01T00:00:00.000Z');
  });

  test('the rest of a settings save still lands, and no CashEnvelope doc is created/altered', async () => {
    const { res, doc, env } = await patch('owner', {
      settings: { cashEnvelope: { openingBalance: 999 }, tableSessionIdleTimeoutMinutes: 45 },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.tableSessionIdleTimeoutMinutes, 45);
    assert.equal(env.openingBalance, 200);
  });

  test('settings.cashEnvelope never lands on the Restaurant document itself (no such schema field any more)', async () => {
    const { doc } = await patch('owner', { settings: { cashEnvelope: { openingBalance: 999 } } });
    assert.equal(doc.settings?.cashEnvelope, undefined);
  });
});
