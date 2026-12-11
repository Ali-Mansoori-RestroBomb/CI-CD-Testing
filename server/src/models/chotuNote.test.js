import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, ChotuNote;
const restaurantId = new mongoose.Types.ObjectId();
const staffId = new mongoose.Types.ObjectId();

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  ChotuNote = (await import('./ChotuNote.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await ChotuNote.deleteMany({}); });

const note = (overrides = {}) => ({
  restaurantId, staffId, kind: 'alert', topic: 'stock', body: 'x',
  businessDay: '2026-10-25', dedupeKey: 'low:paneer', ...overrides,
});

describe('ChotuNote', () => {
  test('syncIndexes builds all four indexes', async () => {
    await ChotuNote.syncIndexes();
    const idx = await ChotuNote.collection.listIndexes().toArray();
    const find = (key) => idx.find((i) => JSON.stringify(i.key) === JSON.stringify(key));
    assert.ok(find({ restaurantId: 1, createdAt: -1 }));
    assert.ok(find({ restaurantId: 1, staffId: 1, createdAt: -1 }));
    assert.ok(find({ restaurantId: 1, staffId: 1, status: 1, createdAt: -1 }));
    assert.equal(find({ staffId: 1, status: 1, createdAt: -1 }), undefined);
    const dedupe = find({ restaurantId: 1, staffId: 1, businessDay: 1, dedupeKey: 1 });
    assert.ok(dedupe);
    assert.equal(dedupe.unique, true);
  });

  test('defaults', async () => {
    const n = await ChotuNote.create(note());
    assert.equal(n.status, 'unread');
    assert.equal(n.severity, 'info');
    assert.equal(n.lang, 'hinglish');
    assert.equal(n.delivered.whatsapp, null);
  });

  test('rejects a duplicate for the same person and day', async () => {
    await ChotuNote.syncIndexes();
    await ChotuNote.create(note());
    await assert.rejects(ChotuNote.create(note()), (e) => e.code === 11000);
  });

  test('allows the same key for a different person', async () => {
    await ChotuNote.syncIndexes();
    await ChotuNote.create(note());
    await assert.doesNotReject(ChotuNote.create(note({ staffId: new mongoose.Types.ObjectId() })));
  });

  test('allows the same key on the next business day', async () => {
    await ChotuNote.syncIndexes();
    await ChotuNote.create(note());
    await assert.doesNotReject(ChotuNote.create(note({ businessDay: '2026-10-26' })));
  });

  test('rejects a bad businessDay', async () => {
    await assert.rejects(ChotuNote.create(note({ businessDay: '25-10-2026' })),
      (e) => e instanceof mongoose.Error.ValidationError);
  });

  test('rejects an unknown kind and severity', async () => {
    await assert.rejects(ChotuNote.create(note({ kind: 'weekly' })),
      (e) => e instanceof mongoose.Error.ValidationError);
    await assert.rejects(ChotuNote.create(note({ severity: 'red' })),
      (e) => e instanceof mongoose.Error.ValidationError);
  });
});
