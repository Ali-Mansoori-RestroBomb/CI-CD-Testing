/**
 * Contract C1 — the device is dumb; the server decides everything.
 *
 * A "turn" is one thing a person said. The device sends the sound (or, for the
 * web mirror and tests, the words) and plays back whatever comes out. It holds
 * no cart, resolves no intent, applies no action.
 *
 * This is not a style preference. `WebAppActivity` sets `live` in onResume and
 * clears it in onPause, so every WebView-routed POS action is dropped the moment
 * the phone locks — and "from the pocket" is the entire premise. Keeping the
 * draft on the server is what makes the pocket case possible at all, and it buys
 * restart survival and the captain-to-cashier handoff on the way.
 *
 * The existing `/pos/voice/utterance` does the opposite on purpose: it returns an
 * action for the web POS to apply, and the screen-on flow still depends on it.
 * Both live side by side; `flags.posVoiceServerDraft` decides which one a client
 * uses. This module is the seam, so the two cannot drift: the route, the F3
 * handler (#172) and the P6 device mock (#166) all read their shape from here.
 *
 * Spec: docs/superpowers/specs/2026-10-14-chotu-c1-device-contract.md
 */

/** The turn path, written once. Mounted under the restaurants router. */
export const TURN_ROUTE = '/:restaurantId/pos/voice/turn';

/** Header the device attributes a turn with. */
export const DEVICE_ID_HEADER = 'x-chotu-device-id';

/**
 * Header carrying the device-minted turn id (optional; `turnId` in a JSON body
 * works too). Decided in #172: a retry over a flaky link must not apply a turn
 * twice — a doubled "char naan" is 8 naan, a doubled "punch kar do" is two
 * orders — so the device names each turn and the server replays a seen one.
 */
export const TURN_ID_HEADER = 'x-chotu-turn-id';

/**
 * Sent as `asleep` by a client with no wake engine of its own, whose mic hears
 * everything: only speech addressed to Chotu is then applied. Absent, the device
 * has already decided the person was talking to it.
 */
export const LISTEN_HEADER = 'x-chotu-listen';

const TURN_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

function readTurnId(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !TURN_ID_RE.test(raw)) {
    throw bad(400, 'C1_BAD_TURN_ID', 'turn id must be 1-64 chars of [A-Za-z0-9_.:-]');
  }
  return raw;
}

/**
 * Keys the device is not allowed to send. A turn carrying any of them means
 * something upstream has started deciding on the device again, which is the
 * exact regression C1 exists to prevent — so it is a 400, not a warning.
 */
export const DEVICE_DECIDED_KEYS = Object.freeze(['action', 'intent', 'cart', 'items', 'draft']);

function bad(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * @param {import('express').Request} req
 * @returns {{ deviceId: string, audio: Buffer|null, transcript: string|null, clientTurnId: string|null, asleep: boolean }}
 * @throws {Error & { status: number, code: string }}
 */
export function parseTurnRequest(req) {
  const isAudio = req.is('audio/wav');
  const isJson = req.is('application/json');
  if (!isAudio && !isJson) {
    throw bad(415, 'C1_CONTENT_TYPE', 'turn body must be audio/wav or application/json');
  }

  if (isAudio) {
    const deviceId = req.headers?.[DEVICE_ID_HEADER];
    if (!deviceId) throw bad(400, 'C1_NO_DEVICE', `${DEVICE_ID_HEADER} required`);
    if (!req.body?.length) throw bad(400, 'C1_NO_AUDIO', 'audio required');
    const clientTurnId = readTurnId(req.headers?.[TURN_ID_HEADER]);
    return { deviceId: String(deviceId), audio: req.body, transcript: null, clientTurnId, asleep: req.headers?.[LISTEN_HEADER] === 'asleep' };
  }

  const body = req.body || {};
  const sent = DEVICE_DECIDED_KEYS.filter((k) => body[k] !== undefined);
  if (sent.length) {
    throw bad(400, 'C1_DEVICE_DECIDED', `the device may not send: ${sent.join(', ')}`);
  }
  const deviceId = body.deviceId || req.headers?.[DEVICE_ID_HEADER];
  if (!deviceId) throw bad(400, 'C1_NO_DEVICE', 'deviceId required');
  const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
  if (!transcript) throw bad(400, 'C1_NO_SPEECH', 'transcript or audio required');
  const clientTurnId = readTurnId(body.turnId ?? req.headers?.[TURN_ID_HEADER]);
  return { deviceId: String(deviceId), audio: null, transcript, clientTurnId, asleep: req.headers?.[LISTEN_HEADER] === 'asleep' };
}

/** Whisper modes the device's Player can actually render (see Player.kt). */
export const WHISPER_MODES = Object.freeze(['device', 'tts', 'file']);

/**
 * One line Chotu says, in the envelope whisper.service.js already emits over
 * `voice:whisper`. Contract C2 keeps that envelope unchanged, so a turn response
 * and a pushed whisper are the same thing to the device — one player, one queue.
 */
function assertWhisper(w, i) {
  const at = `speak[${i}]`;
  if (!w || typeof w !== 'object') throw bad(500, 'C1_BAD_WHISPER', `${at} must be an object`);
  if (!WHISPER_MODES.includes(w.mode)) {
    throw bad(500, 'C1_BAD_WHISPER', `${at}.mode must be one of ${WHISPER_MODES.join('|')}`);
  }
  // Every line traces back to the registry in lines.js, including a tts one —
  // that is what lets the device fall back to a bundled clip when TTS fails, and
  // what makes a missing clip a findable bug rather than silence in an earpiece.
  if (typeof w.lineId !== 'string' || !w.lineId) {
    throw bad(500, 'C1_BAD_WHISPER', `${at}.lineId required`);
  }
  if (w.mode === 'tts' && !w.audio && !w.text) {
    throw bad(500, 'C1_BAD_WHISPER', `${at} is tts with nothing to say`);
  }
}

/**
 * @param {{ turnId: string, transcript?: string|null, speak?: object[], draft?: object|null }} out
 * @returns {{ turnId: string, transcript: string|null, speak: object[], draft?: object }}
 * @throws {Error & { status: number, code: string }}
 */
export function buildTurnResponse(out = {}) {
  if (!out.turnId) throw bad(500, 'C1_NO_TURN_ID', 'turnId required');
  for (const key of DEVICE_DECIDED_KEYS) {
    // `draft` is the one of these the server may send back: it is a projection of
    // state the server owns, for a screen that happens to be on. The rest would
    // be the device deciding, in the other direction.
    if (key === 'draft') continue;
    if (out[key] !== undefined) {
      throw bad(500, 'C1_SERVER_DECIDES', `the server applies "${key}" itself; it is not returned`);
    }
  }
  const speak = out.speak ?? [];
  if (!Array.isArray(speak)) throw bad(500, 'C1_BAD_WHISPER', 'speak must be an array');
  speak.forEach(assertWhisper);

  const res = { turnId: String(out.turnId), transcript: out.transcript ?? null, speak };
  if (out.draft !== undefined && out.draft !== null) res.draft = out.draft;
  return res;
}
