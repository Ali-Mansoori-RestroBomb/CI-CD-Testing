/**
 * offerWindowPersist.test.js
 *
 * Round-trip test: createOffer / updateOffer must persist dailyWindow + days.
 * Run with:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/offerWindowPersist.test.js \
 *         src/services/offerTiming.test.js src/services/offerPrice.test.js
 *
 * Uses MongoMemoryServer so no external DB needed.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Offer from '../models/Offer.js';

let mongod;

// ── Lifecycle ────────────────────────────────────────────────────────────────
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ── Helpers ──────────────────────────────────────────────────────────────────
const RID = new mongoose.Types.ObjectId();
const FAR_FUTURE = new Date('2099-01-01T00:00:00Z');
const FAR_PAST   = new Date('2020-01-01T00:00:00Z');

/** Simulate what createOffer builds from req.body (the fixed version). */
async function simulateCreate(body) {
  const { label, type, value, startAt, endAt, dailyWindow, days } = body;
  const offerData = {
    restaurantId: RID,
    label: String(label).trim().slice(0, 200),
    type,
    value: type === 'percentage' || type === 'fixed' ? Number(value) : undefined,
    startAt: startAt ? new Date(startAt) : FAR_PAST,
    endAt:   endAt   ? new Date(endAt)   : FAR_FUTURE,
    isActive: true,
  };
  if (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null)) {
    offerData.dailyWindow = { start: Number(dailyWindow.start), end: Number(dailyWindow.end) };
  }
  if (Array.isArray(days) && days.length) {
    offerData.days = days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  }
  return Offer.create(offerData);
}

/** Simulate what updateOffer does (the fixed version, PATCH semantics). */
async function simulateUpdate(offerId, body) {
  const offer = await Offer.findById(offerId);
  if (!offer) throw new Error('not found');
  const { dailyWindow, days } = body;
  if (dailyWindow !== undefined) {
    offer.dailyWindow = (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null))
      ? { start: Number(dailyWindow.start), end: Number(dailyWindow.end) }
      : undefined;
  }
  if (days !== undefined) {
    offer.days = (Array.isArray(days) && days.length)
      ? days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : undefined;
  }
  await offer.save();
  return Offer.findById(offerId).lean();
}

// ── Tests ────────────────────────────────────────────────────────────────────
describe('offer dailyWindow + days persistence', () => {

  test('createOffer persists dailyWindow and days', async () => {
    const created = await simulateCreate({
      label: 'Happy Hour',
      type:  'percentage',
      value: 20,
      dailyWindow: { start: 960, end: 1080 },  // 16:00–18:00 IST
      days: [1, 2, 3, 4, 5],                   // Mon–Fri
    });
    const doc = await Offer.findById(created._id).lean();

    assert.equal(doc.dailyWindow.start, 960, 'dailyWindow.start must be 960');
    assert.equal(doc.dailyWindow.end,   1080, 'dailyWindow.end must be 1080');
    assert.deepEqual(doc.days, [1, 2, 3, 4, 5], 'days must be [1,2,3,4,5]');
  });

  test('createOffer with no dailyWindow/days saves nothing', async () => {
    const created = await simulateCreate({
      label: 'Flat Deal',
      type:  'fixed',
      value: 50,
    });
    const doc = await Offer.findById(created._id).lean();
    assert.ok(!doc.dailyWindow || (doc.dailyWindow.start == null && doc.dailyWindow.end == null),
      'dailyWindow should be absent');
    assert.ok(!doc.days || doc.days.length === 0, 'days should be absent');
  });

  test('updateOffer changing the window persists the new values', async () => {
    const created = await simulateCreate({
      label: 'Lunch Special',
      type:  'percentage',
      value: 10,
      dailyWindow: { start: 720, end: 840 },  // 12:00–14:00
      days: [1, 2, 3, 4, 5],
    });

    const updated = await simulateUpdate(created._id, {
      dailyWindow: { start: 600, end: 720 },  // changed to 10:00–12:00
      days: [6, 0],                            // changed to Sat+Sun
    });

    assert.equal(updated.dailyWindow.start, 600, 'updated start must be 600');
    assert.equal(updated.dailyWindow.end,   720, 'updated end must be 720');
    assert.deepEqual(updated.days, [6, 0], 'updated days must be [6,0]');
  });

  test('updateOffer with days:[] clears the field', async () => {
    const created = await simulateCreate({
      label: 'Weekend Deal',
      type:  'percentage',
      value: 15,
      days: [0, 6],
    });

    const updated = await simulateUpdate(created._id, { days: [] });
    assert.ok(!updated.days || updated.days.length === 0, 'days should be cleared');
  });

  test('updateOffer with dailyWindow:null clears the field', async () => {
    const created = await simulateCreate({
      label: 'Evening Offer',
      type:  'fixed',
      value: 30,
      dailyWindow: { start: 1080, end: 1200 },
    });

    const updated = await simulateUpdate(created._id, { dailyWindow: null });
    assert.ok(!updated.dailyWindow || (updated.dailyWindow.start == null && updated.dailyWindow.end == null),
      'dailyWindow should be cleared');
  });

  test('updateOffer omitting dailyWindow/days leaves them unchanged', async () => {
    const created = await simulateCreate({
      label: 'Sticky Window',
      type:  'percentage',
      value: 25,
      dailyWindow: { start: 480, end: 600 },
      days: [3],
    });

    // Update label only — no dailyWindow/days in body
    const offer = await Offer.findById(created._id);
    offer.label = 'Sticky Window Updated';
    await offer.save();

    const doc = await Offer.findById(created._id).lean();
    assert.equal(doc.dailyWindow.start, 480, 'dailyWindow.start must remain 480');
    assert.deepEqual(doc.days, [3], 'days must remain [3]');
  });

  test('out-of-range day values are filtered out', async () => {
    const created = await simulateCreate({
      label: 'Bad Days Test',
      type:  'fixed',
      value: 5,
      days: [0, 3, 7, -1, 6],  // 7 and -1 are invalid
    });
    const doc = await Offer.findById(created._id).lean();
    assert.deepEqual(doc.days, [0, 3, 6], 'only valid 0-6 days kept');
  });

});
