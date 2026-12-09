import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeTtsCache, clipKey, voiceIdOf } from '../ttsCache.js';

// F5 (#173): the TTS cache, now two tiers. Store is faked here; the Mongo tier
// and the restart are proven in ttsCache.mongo.test.js.
function fakeTts(voiceId = 'v1') {
  const calls = [];
  return {
    calls,
    voiceId,
    async synthesize(text) { calls.push(text); return { audio: Buffer.from(`wav:${voiceId}:${text}`) }; },
  };
}
function fakeStore() {
  const rows = new Map();
  const ops = [];
  return {
    rows, ops,
    async get(key) { ops.push('get'); return rows.get(key) || null; },
    async put(key, clip) { ops.push('put'); rows.set(key, { audio: clip.audio, usedAt: new Date(0), voice: clip.voice, text: clip.text }); },
    async touch(key) { ops.push('touch'); },
  };
}
const b64 = (s) => Buffer.from(s).toString('base64');

describe('makeTtsCache', () => {
  it('returns null when no TTS is configured, as before', async () => {
    const cache = makeTtsCache({ getTts: () => null, store: fakeStore() });
    assert.equal(await cache.synthesize('Naan'), null);
    assert.equal(await cache.warm('Naan'), 'off');
  });

  it('renders once, then answers from memory', async () => {
    const tts = fakeTts();
    const cache = makeTtsCache({ getTts: () => tts });
    assert.equal(await cache.synthesize('Naan'), b64('wav:v1:Naan'));
    assert.equal(await cache.synthesize('Naan'), b64('wav:v1:Naan'));
    assert.deepEqual(tts.calls, ['Naan']);
  });

  it('writes what it renders through to the store', async () => {
    const tts = fakeTts();
    const store = fakeStore();
    const cache = makeTtsCache({ getTts: () => tts, store });
    assert.equal(await cache.warm('Paneer Tikka'), 'rendered');
    const row = store.rows.get(clipKey('v1', 'Paneer Tikka'));
    assert.equal(row.text, 'Paneer Tikka');
    assert.equal(row.voice, 'v1');
    assert.equal(Buffer.from(row.audio).toString(), 'wav:v1:Paneer Tikka');
  });

  it('a fresh process reads the store instead of calling TTS — the restart case', async () => {
    const store = fakeStore();
    await makeTtsCache({ getTts: () => fakeTts() }).synthesize('x'); // unrelated warm-up
    await makeTtsCache({ getTts: () => fakeTts(), store }).warm('Naan');

    const tts = fakeTts();
    const restarted = makeTtsCache({ getTts: () => tts, store });
    assert.equal(await restarted.warm('Naan'), 'stored');
    assert.equal(await restarted.synthesize('Naan'), b64('wav:v1:Naan'));
    assert.deepEqual(tts.calls, [], 'no TTS call after the restart');
  });

  it('keys on the voice — a changed speaker is a miss, never the old voice', async () => {
    const store = fakeStore();
    await makeTtsCache({ getTts: () => fakeTts('rohan'), store }).warm('Naan');
    const priya = fakeTts('priya');
    const cache = makeTtsCache({ getTts: () => priya, store });
    assert.equal(await cache.synthesize('Naan'), b64('wav:priya:Naan'));
    assert.deepEqual(priya.calls, ['Naan']);
  });

  it('shares one TTS call between concurrent asks for the same text', async () => {
    const tts = fakeTts();
    const cache = makeTtsCache({ getTts: () => tts, store: fakeStore() });
    await Promise.all([cache.synthesize('Naan'), cache.warm('Naan'), cache.synthesize('Naan')]);
    assert.deepEqual(tts.calls, ['Naan']);
  });

  it('still speaks when the store is down — a cache is never why Chotu goes quiet', async () => {
    const tts = fakeTts();
    const broken = {
      get: async () => { throw new Error('mongo down'); },
      put: async () => { throw new Error('mongo down'); },
      touch: async () => { throw new Error('mongo down'); },
    };
    const cache = makeTtsCache({ getTts: () => tts, store: broken, log: () => {} });
    assert.equal(await cache.synthesize('Naan'), b64('wav:v1:Naan'));
  });

  it('lets a provider failure through, and does not cache it', async () => {
    let fail = true;
    const tts = { voiceId: 'v', async synthesize(t) { if (fail) throw new Error('429'); return { audio: Buffer.from(t) }; } };
    const cache = makeTtsCache({ getTts: () => tts });
    await assert.rejects(cache.synthesize('Naan'), /429/);
    fail = false;
    assert.equal(await cache.synthesize('Naan'), b64('Naan'));
  });

  it('evicts the least recently used past memMax', async () => {
    const tts = fakeTts();
    const cache = makeTtsCache({ getTts: () => tts, memMax: 2 });
    await cache.synthesize('a'); await cache.synthesize('b');
    await cache.synthesize('a'); // bump a
    await cache.synthesize('c'); // evicts b
    await cache.synthesize('a');
    await cache.synthesize('b');
    assert.deepEqual(tts.calls, ['a', 'b', 'c', 'b']);
  });

  it('bumps usedAt in the store at most once a day, not on every hit', async () => {
    let t = 10 * 24 * 3600 * 1000;
    const store = fakeStore();
    const cache = makeTtsCache({ getTts: () => fakeTts(), store, now: () => t });
    await cache.warm('Naan');            // rendered: put, usedAt = now
    store.ops.length = 0;
    await cache.synthesize('Naan');
    await cache.synthesize('Naan');
    assert.deepEqual(store.ops, []);
    t += 25 * 3600 * 1000;
    await cache.synthesize('Naan');
    await cache.synthesize('Naan');
    assert.deepEqual(store.ops, ['touch']);
  });
});

describe('voiceIdOf', () => {
  it('prefers the provider voiceId, else name|model|speaker', () => {
    assert.equal(voiceIdOf({ voiceId: 'sarvam|bulbul:v3|rohan|hi-IN|22050', name: 'x' }), 'sarvam|bulbul:v3|rohan|hi-IN|22050');
    assert.equal(voiceIdOf({ name: 'sarvam-tts', model: 'bulbul:v3', speaker: 'rohan' }), 'sarvam-tts|bulbul:v3|rohan');
  });
});
