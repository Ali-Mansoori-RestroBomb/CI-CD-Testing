// server/src/controllers/cashEnvelopeSettingsGuard.test.js
//
// `PATCH /restaurants/me` is owner-OR-MANAGER and its settings block has no
// whitelist: `updates.settings = { ...current.settings, ...incoming }`, so any
// key a caller invents is written. settings.cashEnvelope.startedAt/openingBalance/
// rev are written only by envelope.service (startEnvelope/createDeposit/voidDeposit)
// — several settings screens resend the whole settings object, so a stray/stale
// cashEnvelope block in the payload must not silently change the envelope's start
// or desync its rev from its deposits. Same shape as payrollSettingsGuard.test.js.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { cashEnvelope: true },
    settings: { cashEnvelope: { startedAt: new Date('2026-10-01T00:00:00Z'), openingBalance: 200, rev: 3 } },
  });
  rid = r._id.toString();
});

async function patch(role, body) {
  const req = { user: { restaurantId: rid, id: rid, role }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return { res, doc: await Restaurant.findById(rid).lean() };
}

describe('settings.cashEnvelope cannot be reached through PATCH /restaurants/me', () => {
  test('a manager posting a stray cashEnvelope block leaves the stored value unchanged', async () => {
    const { res, doc } = await patch('manager', { settings: { cashEnvelope: { openingBalance: 999 } } });
    assert.equal(res.statusCode, 200, 'the save itself succeeds; the cashEnvelope key is dropped');
    assert.equal(doc.settings.cashEnvelope.openingBalance, 200, 'stored opening balance must be untouched');
    assert.equal(doc.settings.cashEnvelope.rev, 3, 'rev must be untouched — only envelope.service bumps it');
  });

  test('not even the owner edits it here — there is one door, and it is envelope.service', async () => {
    const { doc } = await patch('owner', {
      settings: { cashEnvelope: { startedAt: null, openingBalance: 0, rev: 0 } },
    });
    assert.equal(doc.settings.cashEnvelope.openingBalance, 200);
    assert.equal(doc.settings.cashEnvelope.rev, 3);
    assert.equal(doc.settings.cashEnvelope.startedAt.toISOString(), '2026-10-01T00:00:00.000Z');
  });

  test('the rest of a settings save still lands', async () => {
    const { res, doc } = await patch('owner', {
      settings: { cashEnvelope: { openingBalance: 999 }, tableSessionIdleTimeoutMinutes: 45 },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.tableSessionIdleTimeoutMinutes, 45);
    assert.equal(doc.settings.cashEnvelope.openingBalance, 200);
  });
});
