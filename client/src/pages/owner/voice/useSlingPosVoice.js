// client/src/pages/owner/voice/useSlingPosVoice.js
// The mic → STT → action loop for Fast POS. Clone of the kitchen's useKdsVoice:
// browser VAD cuts each utterance, we WAV-encode and POST it, and forward the
// resolved action to the page. TTS-out is the PAGE's job (via slingSpeaker), not here.
//
// Two live-pilot guards live in this hook:
//  - ECHO GUARD: an utterance that started while Sling's own TTS was playing is
//    Sling hearing itself ("cappuccino add kiya" → re-parsed → re-added, looping).
//  - WAKE GATE: commands only land when addressed ("chotu …") or inside the shared
//    attention window a wake/command/question opened — ambient counter chatter
//    must never punch items onto a bill. Attention state is module-level in
//    slingSpeaker so it survives the grid → OrderScreen session handoff.
import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from '../../kitchen/voice/pcmToWav.js';
import {
  isSpeaking, isAwake, wakeAttention, refreshAttention,
  stopSpeaking, duckSpeaking, unduckSpeaking, speakingText,
} from '../../../services/slingSpeaker.js';
import { isBargeIn } from './bargeIn.js';
import { detectWake } from './posVoiceLogic.js';
import { shouldSend } from './wakeGate.js';
import { playEarcon } from './earcon.js';

const NOT_HEARD_QUIET_MS = 20000;

async function defaultCreateVad({ onSpeechEnd, onSpeechStart }) {
  const { MicVAD } = await import('@ricky0123/vad-web');
  const vad = await MicVAD.new({
    onSpeechEnd,
    onSpeechStart: () => { console.debug('[sling-voice] speech detected…'); onSpeechStart?.(); },
    // Default 8 redemption frames ≈ 770ms of silence before speech "ends" — the
    // single biggest chunk of felt latency. 5 (~480ms) still survives natural
    // mid-sentence pauses in order-speak while shaving ~300ms off every turn.
    redemptionFrames: 5,
    // Vite doesn't serve the VAD model/worklet or the onnxruntime WASM from
    // node_modules — point at the CDN pinned to the EXACT installed versions
    // (model/runtime compatibility breaks across versions).
    baseAssetPath: 'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/',
    onnxWASMBasePath: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/',
  });
  vad.start();
  console.debug('[sling-voice] VAD ready + listening');
  return { start: () => vad.start(), pause: () => vad.pause(), destroy: () => vad.destroy() };
}
// #267: a clip said over Chotu is flagged, so the server keeps it side-effect-free
// (no dialog answer, no miss, no LLM) unless it was addressed to Chotu.
export function utteranceHeaders({ bargeIn = false } = {}) {
  return { 'Content-Type': 'audio/wav', ...(bargeIn ? { 'x-chotu-barge-in': '1' } : {}) };
}
async function defaultPostUtterance(restaurantId, wavBlob, opts) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/pos/voice/utterance`, wavBlob, {
    headers: utteranceHeaders(opts),
  });
  return data;
}

// Default = "no engine": ready:false → the hook keeps today's send-everything + server
// detectWake behavior. Consumers that provision a model inject the real factory (wakeWord.js).
async function defaultCreateWakeEngine() {
  return { start: () => {}, stop: () => {}, ready: false };
}

export default function useSlingPosVoice({
  restaurantId, enabled, onAction,
  customWakePhrase = '',
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  createWakeEngine = defaultCreateWakeEngine,
  autoStart = false,
  requireWake = true,
  // L2 biometric gate: verifySpeaker(float32) → Promise<{label,staffId,...}|null>. When set,
  // a wake only opens a session if it resolves to an enrolled voice; null → stay asleep silently.
  // Undefined → biometric off → today's behavior, byte-for-byte.
  verifySpeaker = undefined,
  // #267: speech over Chotu is sent and judged (interrupt vs own echo) instead of dropped.
  bargeIn = true,
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [awake, setAwake] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const wakeRef = useRef(null);
  const wakeReadyRef = useRef(false); // is the on-device wake engine live? (else fallback)
  const mutedRef = useRef(false);
  const ttsAtStartRef = useRef(false); // was Sling talking when this utterance began?
  const lastNotHeardRef = useRef(0);
  const spokenAtStartRef = useRef(''); // …and saying what (to recognise its own echo)
  // Biometric on → the on-device fire is PROBATIONARY (permits the send, opens no session);
  // the session opens only after verifySpeaker confirms an enrolled voice, so a stranger's
  // "Suno Chotu" reaches STT but never wakes or earcons.
  const verifySpeakerRef = useRef(verifySpeaker);
  const probationUntilRef = useRef(0);
  const lockedSubjectRef = useRef(null);
  useEffect(() => { verifySpeakerRef.current = verifySpeaker; }, [verifySpeaker]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  // Reflect the shared attention window on the UI (mic pulses while awake).
  useEffect(() => {
    if (!voiceOn) return undefined;
    const iv = setInterval(() => setAwake(isAwake()), 1000);
    return () => clearInterval(iv);
  }, [voiceOn]);

  const onSpeechStart = useCallback(() => {
    ttsAtStartRef.current = isSpeaking();
    spokenAtStartRef.current = ttsAtStartRef.current ? speakingText() : '';
    // Someone is talking over Chotu: turn him down at once, so the captain hears they
    // have the floor while the words are still being recognised.
    if (ttsAtStartRef.current && bargeIn && !mutedRef.current) duckSpeaking();
  }, [bargeIn]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    // Send gate: echo guard (never talk over ourselves) + on-device wake gate. When the
    // wake engine is live, asleep utterances are dropped BEFORE any STT POST — ambient
    // audio never leaves the device (cost + privacy). When it's not live, we send as today.
    const ttsPlaying = ttsAtStartRef.current || isSpeaking();
    const spokenText = [spokenAtStartRef.current, ttsPlaying ? speakingText() : ''].filter(Boolean).join(' ');
    ttsAtStartRef.current = false;
    spokenAtStartRef.current = '';
    // Over Chotu: with barge-in on, the clip still goes out — the transcript decides
    // below whether it was the captain or Chotu's own echo.
    const overlapped = ttsPlaying && bargeIn;
    const probation = Date.now() < probationUntilRef.current;
    if (!shouldSend({ wakeReady: wakeReadyRef.current, awake: isAwake() || probation, ttsPlaying: ttsPlaying && !overlapped })) {
      return;
    }
    try {
      // Instant "heard you" tick while STT is in flight — only inside an active
      // conversation, so ambient chatter never clicks.
      if (isAwake()) playEarcon(520, 45);

const wav = pcmToWav(float32, 16000);
const requestStartedAt = performance.now();

console.info('[sling-latency] request started', {
  audioSeconds: Number((float32.length / 16000).toFixed(2)),
  wavBytes: wav.size,
});

const res = overlapped
  ? await postUtterance(restaurantId, wav, { bargeIn: true, spokenText })
  : await postUtterance(restaurantId, wav);
console.info('[sling-latency] response received', {
  requestMs: Math.round(performance.now() - requestStartedAt),
  hasTranscript: !!res?.transcript,
  action: res?.action?.action || 'none',
});
console.debug('[sling-voice] result:', res?.transcript, res?.action);

      if (!res) { if (overlapped) unduckSpeaking(); return; }
      if (overlapped) {
        // A server-draft turn has already judged it (it required the wake word) and
        // spoke for itself; everything else is judged here.
        const cut = res.kind === 'turn'
          ? res.bargedIn === true
          : isBargeIn({ transcript: res.transcript, action: res.action, spokenText });
        if (!cut) {
          unduckSpeaking();
          console.debug('[sling-voice] heard over Chotu, not a command — ignored:', res.transcript);
          return;
        }
        if (res.kind !== 'turn') stopSpeaking();
        console.info('[sling-voice] barge-in: Chotu interrupted by', JSON.stringify(res.transcript));
      }
      if (res.transcript) setLastHeard(res.transcript);
      if (requireWake) {
        const { wake: wakeHeard, rest } = detectWake(
  res.transcript,
  customWakePhrase
);
        const wasAwake = isAwake();
        if (wakeHeard) {
          // L2 biometric: verify the wake utterance is an enrolled voice before opening a
          // session. No match → stay asleep silently (no earcon), so a stranger/customer/TV
          // saying "Suno Chotu" gets nothing. Only runs on the wake turn (not follow-ons).
          if (verifySpeakerRef.current && !wasAwake) {
            let who = null;
            try { who = await verifySpeakerRef.current(float32); } catch { who = null; }
            probationUntilRef.current = 0;
            if (!who) { console.debug('[sling-voice] biometric: not an enrolled voice — ignored'); return; }
            lockedSubjectRef.current = who;
            playEarcon(880, 90); // verified wake ack (deferred here, not on the raw fire)
          }
          wakeAttention();
          setAwake(true);
          // Bare "chotu" → acknowledge and listen; the command comes next.
          if (!rest) { onAction({ action: { action: 'wake_only' }, transcript: res.transcript, kind: res.kind, subject: lockedSubjectRef.current }); return; }
        } else if (!wasAwake) {
          probationUntilRef.current = 0;
          console.debug('[sling-voice] asleep — ignored (say "chotu" first):', res.transcript);
          return;
        }
      }
      // A server-draft turn was applied and spoken on the server's say: nothing left
      // for a screen to do, and a screen acting on it would do it twice.
      if (res.kind === 'turn') return;
      // Nothing usable heard. Say so once: in a loud kitchen every clatter is speech-length,
      // and answering each one keeps Chotu talking and the conversation open indefinitely.
      if (res.action?.reason === 'not_heard') {
        if (Date.now() - lastNotHeardRef.current < NOT_HEARD_QUIET_MS) return;
        lastNotHeardRef.current = Date.now();
        onAction({ action: res.action, transcript: res.transcript, kind: res.kind });
        return;
      }
      // An understood command keeps the conversation open without re-waking.
      if (res.action?.action && res.action.action !== 'none') refreshAttention();
      onAction({ action: res.action, transcript: res.transcript, kind: res.kind, question: res.question, speak: res.speak });
    } catch (err) {
      if (overlapped) unduckSpeaking();
      // Keep listening, but never fail silently — the console is the diagnostic.
      console.warn('[sling-voice] utterance failed:', err?.response?.status, err?.response?.data || err?.message);
    }
  }, [restaurantId, postUtterance, onAction, requireWake, bargeIn]);

  // Generation guard: VAD creation is async — if the effect cleans up (unmount,
  // StrictMode double-run, enabled flip) before MicVAD.new resolves, the freshly
  // created instance must be destroyed, not leaked. A leaked zombie VAD kept
  // listening alongside the new one → every utterance processed 2×+ (seen live
  // as duplicated VoiceMiss rows and double adds).
  const genRef = useRef(0);
  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;
    const gen = ++genRef.current;
    try {
      const vad = await createVad({ onSpeechEnd, onSpeechStart });
      if (gen !== genRef.current || vadRef.current) { vad.destroy?.(); return; }
      vadRef.current = vad;
      setVoiceOn(true);
      // Local wake engine — started after the mic is live so a slow/failed wake init never
      // blocks voice. onWake flips the shared attention window BEFORE onSpeechEnd fires, so
      // the compound "suno chotu <command>" is awake by send time. Any failure → fallback.
      try {
        const engine = await createWakeEngine({
          onWake: () => {
            // Biometric on → defer: open a short probation (permit the send) and let the
            // verified check in onSpeechEnd open the session. Off → open + earcon immediately.
            if (verifySpeakerRef.current) { probationUntilRef.current = Date.now() + 3000; }
            else {
              // #267: the on-device wake is the captain addressing Chotu — if he is
              // talking, he stops now, before the command is even transcribed.
              if (isSpeaking() && bargeIn) stopSpeaking();
              wakeAttention(); setAwake(true); playEarcon(880, 90);
            }
          },
        });
        if (gen !== genRef.current) { engine?.stop?.(); return; }
        wakeRef.current = engine;
        wakeReadyRef.current = !!engine?.ready;
        engine?.start?.();
        // Positive mode signal so live testing can tell "on-device gate armed" from
        // "silent send-everything fallback" (the only other logs here are failures).
        console.info('[sling-voice] wake mode:', wakeReadyRef.current ? 'ON-DEVICE (gate armed)' : 'FALLBACK (send-everything + server detectWake)');
      } catch (e) {
        wakeReadyRef.current = false;
        console.debug('[sling-voice] wake engine unavailable — fallback to detectWake', e?.message);
      }
    } catch (err) {
      console.error('[sling-voice] mic/VAD start failed:', err?.message || err);
    }
  }, [enabled, createVad, createWakeEngine, onSpeechEnd, onSpeechStart, bargeIn, customWakePhrase]);

  useEffect(() => {
    if (autoStart && enabled) start();
    return () => {
      genRef.current += 1;
      vadRef.current?.destroy?.(); vadRef.current = null;
      wakeRef.current?.stop?.(); wakeRef.current = null; wakeReadyRef.current = false;
      setVoiceOn(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabled]);

  // Hard OFF — destroys the mic (vs mute, which keeps it open but drops audio).
  const stop = useCallback(() => {
    genRef.current += 1; // discard any in-flight VAD creation
    vadRef.current?.destroy?.();
    vadRef.current = null;
    wakeRef.current?.stop?.();
    wakeRef.current = null;
    wakeReadyRef.current = false;
    setVoiceOn(false);
    setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  return { voiceOn, muted, awake, lastHeard, toggleMute, start, stop };
}
