/**
 * Lazy TTS singleton for Sling's spoken output ("AI in the waiter's ear").
 * Returns null when the provider cannot be constructed (e.g. no SARVAM_API_KEY)
 * so callers can 503 gracefully.
 */
import { createSarvamTtsProvider } from './providers/sarvamTts.js';
import { createPiperProvider } from './providers/piper.js';
import mongoose from 'mongoose';
import TtsClip from '../../models/TtsClip.js';
import { makeTtsCache, makeMongoClipStore } from './ttsCache.js';

/**
 * Which voice Chotu speaks in. Sarvam (Bulbul) is the default; piper is
 * self-hosted and is the seam a cloned voice drops into — at that point
 * switching becomes a config change rather than a code change.
 *
 * An unknown name throws instead of silently falling back, because a typo that
 * quietly reverted every store to the wrong voice would be near-invisible.
 */
export function selectTtsProvider(env = process.env) {
  const name = (env.VOICE_TTS_PROVIDER || 'sarvam').toLowerCase();
  if (name === 'sarvam') return { name, create: () => createSarvamTtsProvider() };
  if (name === 'piper') return { name, create: () => createPiperProvider() };
  throw new Error(`unknown TTS provider: ${name}`);
}

let _tts;
let _tried = false;

export function getTts() {
  if (_tried) return _tts;
  _tried = true;
  try {
    const { name, create } = selectTtsProvider();
    _tts = create();
    console.log(`[sling-voice] TTS provider: ${name}`);
  } catch (err) {
    console.warn('[sling-voice] TTS disabled:', err.message);
    _tts = null;
  }
  return _tts;
}

// Coach/floor lines are a small, highly-repetitive set → cache the WAV by text so each
// unique line hits Sarvam once. This is the main cost lever (repeats become free).
// F5 (#173): the cache is now persisted (TtsClip) behind the in-memory LRU, so it
// survives a restart and is shared across the cluster.
const _cache = makeTtsCache({
  getTts,
  store: makeMongoClipStore(TtsClip, { isReady: () => mongoose.connection.readyState === 1 }),
});

export async function synthesizeCached(text) {
  return _cache.synthesize(text);
}

/** Pre-render (F5): make sure a line is in the persisted cache. 'off' without a TTS key. */
export async function warmTts(text) {
  return _cache.warm(text);
}
