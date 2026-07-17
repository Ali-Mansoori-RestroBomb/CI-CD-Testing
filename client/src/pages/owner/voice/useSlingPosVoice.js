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
import { isSpeaking, isAwake, wakeAttention, refreshAttention } from '../../../services/slingSpeaker.js';
import { detectWake } from './posVoiceLogic.js';
import { playEarcon } from './earcon.js';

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
async function defaultPostUtterance(restaurantId, wavBlob) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/pos/voice/utterance`, wavBlob, {
    headers: { 'Content-Type': 'audio/wav' },
  });
  return data;
}

export default function useSlingPosVoice({
  restaurantId, enabled, onAction,
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  autoStart = false,
  requireWake = true,
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [awake, setAwake] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const mutedRef = useRef(false);
  const ttsAtStartRef = useRef(false); // was Sling talking when this utterance began?
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  // Reflect the shared attention window on the UI (mic pulses while awake).
  useEffect(() => {
    if (!voiceOn) return undefined;
    const iv = setInterval(() => setAwake(isAwake()), 1000);
    return () => clearInterval(iv);
  }, [voiceOn]);

  const onSpeechStart = useCallback(() => { ttsAtStartRef.current = isSpeaking(); }, []);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    // Half-duplex echo guard — drop utterances that overlap our own voice.
    if (ttsAtStartRef.current || isSpeaking()) {
      ttsAtStartRef.current = false;
      console.debug('[sling-voice] dropped: Sling was speaking (own-echo guard)');
      return;
    }
    try {
      // Instant "heard you" tick while STT is in flight — only inside an active
      // conversation, so ambient chatter never clicks.
      if (isAwake()) playEarcon(520, 45);
      const wav = pcmToWav(float32, 16000);
      console.debug(`[sling-voice] utterance captured (${(float32.length / 16000).toFixed(1)}s) — posting`);
      const res = await postUtterance(restaurantId, wav);
      console.debug('[sling-voice] result:', res?.transcript, res?.action);
      if (!res) return;
      if (res.transcript) setLastHeard(res.transcript);
      if (requireWake) {
        const { wake: wakeHeard, rest } = detectWake(res.transcript);
        const wasAwake = isAwake();
        if (wakeHeard) {
          wakeAttention();
          setAwake(true);
          // Bare "chotu" → acknowledge and listen; the command comes next.
          if (!rest) { onAction({ action: { action: 'wake_only' }, transcript: res.transcript, kind: res.kind }); return; }
        } else if (!wasAwake) {
          console.debug('[sling-voice] asleep — ignored (say "chotu" first):', res.transcript);
          return;
        }
      }
      // An understood command keeps the conversation open without re-waking.
      if (res.action?.action && res.action.action !== 'none') refreshAttention();
      onAction({ action: res.action, transcript: res.transcript, kind: res.kind, question: res.question });
    } catch (err) {
      // Keep listening, but never fail silently — the console is the diagnostic.
      console.warn('[sling-voice] utterance failed:', err?.response?.status, err?.response?.data || err?.message);
    }
  }, [restaurantId, postUtterance, onAction, requireWake]);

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
    } catch (err) {
      console.error('[sling-voice] mic/VAD start failed:', err?.message || err);
    }
  }, [enabled, createVad, onSpeechEnd, onSpeechStart]);

  useEffect(() => {
    if (autoStart && enabled) start();
    return () => { genRef.current += 1; vadRef.current?.destroy?.(); vadRef.current = null; setVoiceOn(false); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabled]);

  // Hard OFF — destroys the mic (vs mute, which keeps it open but drops audio).
  const stop = useCallback(() => {
    genRef.current += 1; // discard any in-flight VAD creation
    vadRef.current?.destroy?.();
    vadRef.current = null;
    setVoiceOn(false);
    setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  return { voiceOn, muted, awake, lastHeard, toggleMute, start, stop };
}
