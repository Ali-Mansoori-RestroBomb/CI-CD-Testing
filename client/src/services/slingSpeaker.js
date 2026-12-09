// client/src/services/slingSpeaker.js
// Sling's ONE mouth + attention span, shared by every surface (floor bubble, grid
// mic, order screen, legacy QSR POS). Module-level state on purpose:
//  - lines QUEUE instead of overlapping — the bubble's upsell line no longer talks
//    over the voice ack (the "two Slings clashing / repeats itself" pilot bug),
//  - identical text within a couple of seconds is deduped (double-render guard),
//  - the mic can ask "is Sling talking right now?" and drop its own echo,
//  - the "chotu" attention window survives the grid → OrderScreen voice handoff.
import { speakLine } from '../api/brain.js';
import { notifyNativeSpeaking } from './chotuNative.js';

const DUP_MS = 2500;             // same line twice within this window → speak once
const TTS_TAIL_MS = 400;         // grace after audio ends (room echo / VAD lag)
// What we claim a line runs for before its metadata loads. Long enough to cover
// the gap, short enough that a stuck clip cannot hold "table 4 ready" back.
const SPEAKING_GUESS_MS = 2500;
const TTS_ATTENTION_MS = 12000;  // Sling spoke → expect an answer (variant/punch/upsell "haan")
const WAKE_ATTENTION_MS = 22000; // "chotu …" → the conversation stays open this long

let audioEl = null;
let speakingUntil = 0;   // epoch ms; Infinity while audio is playing
let pendingB64 = null;   // latest-wins queue of ONE waiting line
let lastText = '';
let lastTextAt = 0;
let attentionUntil = 0;  // epoch ms — mic only obeys commands before this
// #267 barge-in. What is being said right now (to tell Chotu's echo from a captain),
// and a generation that an interruption bumps so a line still being fetched from
// before it can never start playing after it.
let currentText = '';
let pendingText = '';
let generation = 0;
const DUCK_VOLUME = 0.25;

// text → audioBase64. The server also caches synthesis; this kills the network
// round trip too, so repeated lines ("Haan boliye", acks) start INSTANTLY.
const ttsCache = new Map();
const TTS_CACHE_MAX = 60;
function cachePut(text, b64) {
  ttsCache.set(text, b64);
  if (ttsCache.size > TTS_CACHE_MAX) ttsCache.delete(ttsCache.keys().next().value);
}

// Sling engaging (speaking) keeps the conversation open — a question deserves an
// answer without the staff having to say "chotu" again.
function noteTtsEngagement() {
  attentionUntil = Math.max(attentionUntil, Date.now() + TTS_ATTENTION_MS);
}

function playNow(b64, text = '') {
  try { audioEl?.pause(); } catch { /* ignore */ }
  let a = null;
  const done = () => {
    if (audioEl !== a) return; // stale event from an interrupted element
    speakingUntil = Date.now() + TTS_TAIL_MS;
    noteTtsEngagement();
    if (pendingB64) {
      const n = pendingB64; const t = pendingText;
      pendingB64 = null; pendingText = '';
      playNow(n, t);
    }
  };
  try {
    a = new Audio(`data:audio/wav;base64,${b64}`);
    audioEl = a;
    currentText = text;
    speakingUntil = Infinity;
    a.addEventListener('ended', done);
    a.addEventListener('error', done);
    // F2 (#179): inside the Chotu app, tell the native layer we are talking so
    // routine whispers defer. Reported twice on purpose — immediately with a
    // conservative guess, because `duration` is not known until metadata loads
    // and a whisper arriving in that gap would still talk over this line, then
    // again with the real length. The server replaces the pending flush each
    // time, so the second report simply corrects the first.
    notifyNativeSpeaking(SPEAKING_GUESS_MS);
    a.addEventListener('loadedmetadata', () => {
      if (audioEl !== a) return; // interrupted
      const ms = a.duration * 1000;
      if (Number.isFinite(ms) && ms > 0) notifyNativeSpeaking(ms + TTS_TAIL_MS);
    });
    a.play().catch(done);
  } catch { speakingUntil = Date.now(); }
}

export function playB64(b64, text = '') {
  if (!b64) return;
  if (isSpeaking()) { pendingB64 = b64; pendingText = text; return; } // queue — never talk over ourselves
  playNow(b64, text);
}

/** TTS a line through the one shared channel. Resolves with the API payload (or null). */
export function speakText(restaurantId, text) {
  if (!restaurantId || !text) return Promise.resolve(null);
  const now = Date.now();
  if (text === lastText && now - lastTextAt < DUP_MS) return Promise.resolve(null);
  lastText = text; lastTextAt = now;
  noteTtsEngagement(); // immediate — don't depend on Audio events firing
  const hit = ttsCache.get(text);
  if (hit) { playB64(hit, text); return Promise.resolve({ audioBase64: hit, cached: true }); }
  const gen = generation;
  return speakLine(restaurantId, text)
    .then((d) => {
      if (d?.audioBase64) {
        cachePut(text, d.audioBase64);
        // Interrupted while this was being synthesised: the captain has moved on.
        if (gen === generation) playB64(d.audioBase64, text);
      }
      return d;
    })
    .catch(() => null);
}

/**
 * #267: a captain cut in. Stop mid-word, drop whatever was queued or still being
 * synthesised, and lift the echo guard now — the next thing said is theirs.
 */
export function stopSpeaking() {
  generation += 1;
  const a = audioEl;
  audioEl = null; // makes the element's own ended/error events stale
  try { a?.pause(); } catch { /* ignore */ }
  pendingB64 = null; pendingText = '';
  currentText = '';
  speakingUntil = 0;
  // A re-asked line must not be swallowed by the duplicate guard.
  lastText = ''; lastTextAt = 0;
  notifyNativeSpeaking(0);
}

/** Speech started over Chotu: drop his volume so the captain hears they have the floor. */
export function duckSpeaking() {
  try { if (audioEl) audioEl.volume = DUCK_VOLUME; } catch { /* ignore */ }
}

/** It was only Chotu's own echo after all: back to full volume. */
export function unduckSpeaking() {
  try { if (audioEl) audioEl.volume = 1; } catch { /* ignore */ }
}

/** The line being spoken now, plus the one queued behind it — what an echo would repeat. */
export function speakingText() { return [currentText, pendingText].filter(Boolean).join(' '); }

/** True while Sling's own audio is playing (plus a short tail) — echo-guard input. */
export function isSpeaking() { return Date.now() < speakingUntil; }

/** "chotu" heard → open the conversation window. */
export function wakeAttention() { attentionUntil = Date.now() + WAKE_ATTENTION_MS; }

/** An understood command keeps the conversation going without re-waking. */
export function refreshAttention() { attentionUntil = Math.max(attentionUntil, Date.now() + WAKE_ATTENTION_MS); }

/** True while Sling is listening for commands (wake word / active conversation). */
export function isAwake() { return Date.now() < attentionUntil; }

export function _resetForTest() {
  audioEl = null; speakingUntil = 0; pendingB64 = null;
  lastText = ''; lastTextAt = 0; attentionUntil = 0; ttsCache.clear();
  currentText = ''; pendingText = ''; generation = 0;
}
