import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import OpenQuestion from '../OpenQuestion.js';
import StaffVoiceSession, { SESSION_STATUSES } from '../StaffVoiceSession.js';

let mem;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

describe('OpenQuestion', () => {
  it('round-trips the machine state fields', async () => {
    const rid = new mongoose.Types.ObjectId();
    const q = await OpenQuestion.create({
      restaurantId: rid,
      askedOf: new mongoose.Types.ObjectId(),
      about: { orderId: new mongoose.Types.ObjectId() },
      expecting: 'item_ready',
      phase: 'asked',
      asksUsed: 1,
      nextAskAt: new Date(),
      baseGapSec: 60,
      replyWindowSec: 90,
      replyOpenUntil: new Date(),
    });
    const found = await OpenQuestion.findById(q._id).lean();
    assert.equal(found.phase, 'asked');
    assert.equal(found.asksUsed, 1);
    assert.equal(found.baseGapSec, 60);
    assert.equal(found.replyWindowSec, 90);
    assert.ok(found.replyOpenUntil instanceof Date);
  });

  it('rejects a phase the machine can never produce', async () => {
    await assert.rejects(OpenQuestion.create({
      restaurantId: new mongoose.Types.ObjectId(),
      askedOf: new mongoose.Types.ObjectId(),
      expecting: 'item_ready',
      phase: 'dancing',
      nextAskAt: new Date(),
    }));
  });
});

describe('StaffVoiceSession', () => {
  it('defaults status to free', async () => {
    const s = await StaffVoiceSession.create({
      restaurantId: new mongoose.Types.ObjectId(),
      staffId: new mongoose.Types.ObjectId(),
      deviceId: 'dev-1',
    });
    assert.equal(s.status, 'free');
    assert.equal(SESSION_STATUSES.includes('break'), true);
  });

  it('rejects an unknown status', async () => {
    await assert.rejects(StaffVoiceSession.create({
      restaurantId: new mongoose.Types.ObjectId(),
      staffId: new mongoose.Types.ObjectId(),
      deviceId: 'dev-2',
      status: 'dancing',
    }));
  });
});
