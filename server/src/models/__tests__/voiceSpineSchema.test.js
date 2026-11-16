import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../Restaurant.js';

let mem;
before(async () => { mem = await MongoMemoryServer.create(); await mongoose.connect(mem.getUri()); });
after(async () => { await mongoose.disconnect(); await mem.stop(); });

let n = 0;
/** Restaurant requires an owner subdoc; keep the fixture minimal and unique. */
const makeRestaurant = (extra = {}) => Restaurant.create({
  name: `Voice Spine Test ${++n}`,
  slug: `voice-spine-${Date.now()}-${n}`,
  owner: { name: 'Owner', email: `owner${n}-${Date.now()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
  segment: 'restro',
  plan: { tier: 'starter', isActive: true },
  ...extra,
});

describe('voice spine schema', () => {
  it('posVoiceSpine defaults false and persists when set', async () => {
    const r = await makeRestaurant();
    assert.equal(r.flags.posVoiceSpine, false);
    // Strict mode silently drops writes to undeclared paths — this is the check
    // that would have caught the posVoiceWakeWord bug before it went live.
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceSpine': true } });
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceSpine, true);
  });

  it('a station carries named chefs, not just a count', async () => {
    const chef = new mongoose.Types.ObjectId();
    const r = await makeRestaurant({
      settings: { kitchen: { stations: [{ name: 'Tandoor', staffIds: [chef] }] } },
    });
    const found = await Restaurant.findById(r._id).lean();
    assert.equal(String(found.settings.kitchen.stations[0].staffIds[0]), String(chef));
  });

  it('a station with no chefs assigned still saves (S3 owns the roster UI)', async () => {
    const r = await makeRestaurant({ settings: { kitchen: { stations: [{ name: 'Fry' }] } } });
    const found = await Restaurant.findById(r._id).lean();
    assert.deepEqual(found.settings.kitchen.stations[0].staffIds, []);
  });

  it('an enrollment records the channel it was captured on', async () => {
    const r = await makeRestaurant({
      voiceEnrollments: [{ label: 'Ramesh headset', vector: [0.1, 0.2], dim: 2, channel: 'sco16k' }],
    });
    assert.equal((await Restaurant.findById(r._id).lean()).voiceEnrollments[0].channel, 'sco16k');
  });

  it('an enrollment with no channel stated defaults to unknown, not undefined', async () => {
    const r = await makeRestaurant({
      voiceEnrollments: [{ label: 'legacy', vector: [0.1], dim: 1 }],
    });
    assert.equal((await Restaurant.findById(r._id).lean()).voiceEnrollments[0].channel, 'unknown');
  });
});
