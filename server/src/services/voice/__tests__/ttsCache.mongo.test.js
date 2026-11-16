import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { makeTtsCache, makeMongoClipStore, clipKey } from '../ttsCache.js';

// F5 (#173) done-when, server half: the cache survives a server restart.
// "Restart" here = a brand-new cache (empty memory) over the same database.
describe('TTS cache persisted in Mongo (TtsClip)', () => {
  let mongod, TtsClip;
  const tts = () => {
    const calls = [];
    return { calls, voiceId: 'sarvam|bulbul:v3|rohan|hi-IN|22050', async synthesize(t) { calls.push(t); return { audio: Buffer.from(`RIFF:${t}`) }; } };
  };

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    TtsClip = (await import('../../../models/TtsClip.js')).default;
    await TtsClip.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await TtsClip.deleteMany({}); });

  it('survives a restart: the second process never calls TTS', async () => {
    const first = tts();
    await makeTtsCache({ getTts: () => first, store: makeMongoClipStore(TtsClip) }).warm('Paneer Tikka');
    assert.deepEqual(first.calls, ['Paneer Tikka']);

    const second = tts();
    const restarted = makeTtsCache({ getTts: () => second, store: makeMongoClipStore(TtsClip) });
    const b64 = await restarted.synthesize('Paneer Tikka');
    assert.equal(Buffer.from(b64, 'base64').toString(), 'RIFF:Paneer Tikka');
    assert.deepEqual(second.calls, []);
  });

  it('stores the audio as binary with its text, voice and size', async () => {
    await makeTtsCache({ getTts: tts, store: makeMongoClipStore(TtsClip) }).warm('Naan');
    const row = await TtsClip.findOne({ key: clipKey('sarvam|bulbul:v3|rohan|hi-IN|22050', 'Naan') }).lean();
    assert.equal(row.text, 'Naan');
    assert.equal(row.voice, 'sarvam|bulbul:v3|rohan|hi-IN|22050');
    assert.equal(row.bytes, 'RIFF:Naan'.length);
  });

  it('two nodes rendering the same line at once keep one row and both answer', async () => {
    const a = makeTtsCache({ getTts: tts, store: makeMongoClipStore(TtsClip) });
    const b = makeTtsCache({ getTts: tts, store: makeMongoClipStore(TtsClip) });
    const [x, y] = await Promise.all([a.synthesize('Dal'), b.synthesize('Dal')]);
    assert.equal(x, y);
    assert.equal(await TtsClip.countDocuments({}), 1);
  });

  it('expires unused clips (TTL on usedAt)', async () => {
    const idx = (await TtsClip.collection.indexes()).find((i) => i.key.usedAt === 1);
    assert.equal(idx.expireAfterSeconds, 90 * 24 * 3600);
  });

  it('is skipped, not waited on, while the connection is down', async () => {
    const store = makeMongoClipStore(TtsClip, { isReady: () => false });
    assert.equal(await store.get('k'), null);
    await store.put('k', { voice: 'v', text: 't', audio: Buffer.from('a') });
    assert.equal(await TtsClip.countDocuments({}), 0);
  });
});

// Production connects with autoIndex: false (config/db.js), so TtsClip's
// indexes are built explicitly at boot. Same lesson as ensureVoiceIndexes (#190).
describe('TtsClip indexes under autoIndex: false, as in production', () => {
  let mongod, TtsClip;
  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri(), { autoIndex: false });
    TtsClip = (await import('../../../models/TtsClip.js')).default;
    await TtsClip.collection.insertOne({ key: 'k0', voice: 'v', text: 't', audio: Buffer.from('a'), bytes: 1 });
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  it('are absent until built, then the TTL and the unique key both exist', async () => {
    const idx = async () => TtsClip.collection.indexes();
    assert.ok(!(await idx()).some((i) => i.key.usedAt === 1), 'precondition: TTL absent');
    await TtsClip.createIndexes(); // what config/db.js runs at boot
    const built = await idx();
    assert.equal(built.find((i) => i.key.usedAt === 1).expireAfterSeconds, 90 * 24 * 3600);
    assert.equal(built.find((i) => i.key.key === 1).unique, true);
  });
});
