import { createHash } from 'node:crypto';

/**
 * Two-tier TTS cache (F5, #173): a small in-memory LRU in front of a persisted
 * clip store. Before this the cache was memory only — per process, cold after
 * every deploy, so the first "paneer tikka" after each restart waited on Bulbul
 * again, on every node of the cluster.
 *
 * The store is optional and never load-bearing: if Mongo is slow or down, a
 * line is still synthesised live. A cache must not be the reason Chotu goes quiet.
 *
 * Concurrent asks for the same text share one TTS call — a pre-render and a live
 * turn racing for the same dish pay once.
 */

/** Whatever changes how a line sounds; a voice change must be a miss, not the old voice. */
export function voiceIdOf(tts) {
  return tts.voiceId || [tts.name, tts.model, tts.speaker].filter(Boolean).join('|');
}

export function clipKey(voiceId, text) {
  return createHash('sha256').update(`${voiceId}\n${text}`).digest('hex');
}

/**
 * @param {{
 *   getTts: () => ({ synthesize: (text: string) => Promise<{ audio: Buffer|Uint8Array }> } | null),
 *   store?: { get(key): Promise<{ audio: Buffer, usedAt?: Date }|null>, put(key, clip): Promise<void>, touch(key): Promise<void> } | null,
 *   memMax?: number,
 *   touchAfterMs?: number,
 *   now?: () => number,
 *   log?: (msg: string) => void,
 * }} deps
 */
export function makeTtsCache({
  getTts,
  store = null,
  memMax = 500,
  touchAfterMs = 24 * 3600 * 1000,
  now = Date.now,
  log = (m) => console.warn(m),
}) {
  const mem = new Map();     // key -> { b64, usedAt }
  const inflight = new Map(); // key -> Promise<{ b64, source }>

  function remember(key, b64, usedAt) {
    mem.set(key, { b64, usedAt });
    if (mem.size > memMax) mem.delete(mem.keys().next().value);
  }

  // usedAt drives the store's TTL. Bump it at most once per touchAfterMs, so a
  // busy line costs one write a day, not one per order.
  function maybeTouch(key, entry) {
    if (!store || now() - entry.usedAt < touchAfterMs) return;
    entry.usedAt = now();
    store.touch(key).catch((err) => log(`[tts-cache] touch failed: ${err.message}`));
  }

  async function fill(tts, key, text) {
    if (store) {
      const stored = await store.get(key).catch((err) => {
        log(`[tts-cache] store read failed: ${err.message}`);
        return null;
      });
      if (stored?.audio?.length) {
        const usedAt = stored.usedAt ? new Date(stored.usedAt).getTime() : now();
        const entry = { b64: Buffer.from(stored.audio).toString('base64'), usedAt };
        remember(key, entry.b64, usedAt);
        maybeTouch(key, mem.get(key));
        return { b64: entry.b64, source: 'stored' };
      }
    }
    const { audio } = await tts.synthesize(text);
    const buf = Buffer.from(audio);
    const b64 = buf.toString('base64');
    remember(key, b64, now());
    if (store) {
      await store.put(key, { voice: voiceIdOf(tts), text, audio: buf })
        .catch((err) => log(`[tts-cache] store write failed: ${err.message}`));
    }
    return { b64, source: 'rendered' };
  }

  /** @returns {Promise<{ b64: string, source: 'memory'|'stored'|'rendered' } | null>} null = no TTS configured */
  async function lookup(text) {
    const tts = getTts();
    if (!tts) return null;
    const key = clipKey(voiceIdOf(tts), String(text));
    const hit = mem.get(key);
    if (hit) {
      mem.delete(key); mem.set(key, hit); // LRU bump
      maybeTouch(key, hit);
      return { b64: hit.b64, source: 'memory' };
    }
    if (inflight.has(key)) return inflight.get(key);
    const p = fill(tts, key, String(text)).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  return {
    /** base64 WAV, or null when TTS is not configured. Throws when the provider does. */
    async synthesize(text) {
      return (await lookup(text))?.b64 ?? null;
    },
    /** Pre-render: make sure a line is stored. 'off' when TTS is not configured. */
    async warm(text) {
      return (await lookup(text))?.source ?? 'off';
    },
  };
}

/**
 * The persisted tier, over the TtsClip model. `isReady` gates every call: with
 * no connection mongoose would buffer the query for seconds before failing, and
 * a captain would hear that as Chotu hesitating.
 */
export function makeMongoClipStore(TtsClip, { isReady = () => true } = {}) {
  return {
    async get(key) {
      if (!isReady()) return null;
      const doc = await TtsClip.findOne({ key }).select('audio usedAt').lean();
      if (!doc) return null;
      // .lean() hands back the BSON Binary, not a Buffer.
      const a = doc.audio;
      const audio = Buffer.isBuffer(a) ? a : Buffer.from(a?.buffer ?? a);
      return { audio, usedAt: doc.usedAt };
    },
    async put(key, { voice, text, audio }) {
      if (!isReady()) return;
      await TtsClip.updateOne(
        { key },
        { $setOnInsert: { key, voice, text, audio, bytes: audio.length }, $set: { usedAt: new Date() } },
        { upsert: true },
      ).catch((err) => { if (err?.code !== 11000) throw err; }); // two nodes rendered the same line: either copy is fine
    },
    async touch(key) {
      if (!isReady()) return;
      await TtsClip.updateOne({ key }, { $set: { usedAt: new Date() } });
    },
  };
}
