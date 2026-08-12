/**
 * Lazy TTS singleton for Sling's spoken output ("AI in the waiter's ear").
 * Returns null when the provider cannot be constructed (e.g. no SARVAM_API_KEY)
 * so callers can 503 gracefully.
 */
import { createSarvamTtsProvider } from './providers/sarvamTts.js';
import { createPiperProvider } from './providers/piper.js';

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
const _cache = new Map(); // text -> base64 wav
const MAX_CACHE = 500;

export async function synthesizeCached(text) {
  const tts = getTts();
  if (!tts) return null;
  const hit = _cache.get(text);
  if (hit !== undefined) {
    _cache.delete(text); _cache.set(text, hit); // LRU bump
    return hit;
  }
  const { audio } = await tts.synthesize(text);
  const b64 = Buffer.from(audio).toString('base64');
  _cache.set(text, b64);
  if (_cache.size > MAX_CACHE) _cache.delete(_cache.keys().next().value);
  return b64;
}
