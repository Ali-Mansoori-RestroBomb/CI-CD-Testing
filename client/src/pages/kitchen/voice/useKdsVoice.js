import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from './pcmToWav.js';

// Default real deps (overridable in tests).
async function defaultCreateVad({ onSpeechEnd }) {
  const { MicVAD } = await import('@ricky0123/vad-web');
  const vad = await MicVAD.new({
    onSpeechEnd,
    // Vite doesn't serve the VAD model/worklet or the onnxruntime WASM from
    // node_modules — point at the CDN pinned to the EXACT installed versions
    // (model/runtime compatibility breaks across versions).
    baseAssetPath: 'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/',
    onnxWASMBasePath: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/',
  });
  vad.start();
  return { start: () => vad.start(), pause: () => vad.pause(), destroy: () => vad.destroy() };
}
async function defaultPostUtterance(restaurantId, wavBlob) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/kds/voice/utterance`, wavBlob, {
    headers: { 'Content-Type': 'audio/wav' },
  });
  return data;
}
async function defaultFetchCallout(restaurantId, orderId) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/kds/voice/callout`, { orderId });
  return data;
}
function defaultPlayAudio(audioBase64) {
  const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
  audio.play().catch(() => {});
}

function nextTicketId(plan) {
  for (const lane of plan?.lanes || []) {
    for (const t of lane.tickets || []) if (t.isNext) return t.id;
  }
  return null;
}

export default function useKdsVoice({
  restaurantId,
  plan,
  enabled,
  onCommand,
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  fetchCallout = defaultFetchCallout,
  playAudio = defaultPlayAudio,
  autoStart = false,
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const mutedRef = useRef(false);
  const lastNextRef = useRef(null);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    try {
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);
      if (res?.transcript) setLastHeard(res.transcript);
      if (res?.kind === 'command' && res.intent) onCommand(res.intent);
    } catch (_) { /* drop this utterance, keep listening */ }
  }, [restaurantId, postUtterance, onCommand]);

  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;
    vadRef.current = await createVad({ onSpeechEnd });
    setVoiceOn(true);
  }, [enabled, createVad, onSpeechEnd]);

  useEffect(() => {
    if (autoStart) start();
    return () => { vadRef.current?.destroy?.(); vadRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Speak a callout when the cook-next order changes.
  useEffect(() => {
    if (!enabled || (!voiceOn && !autoStart)) return;
    const nextId = nextTicketId(plan);
    if (nextId && nextId !== lastNextRef.current) {
      lastNextRef.current = nextId;
      fetchCallout(restaurantId, nextId).then((r) => r?.audioBase64 && playAudio(r.audioBase64)).catch(() => {});
    }
  }, [plan, enabled, voiceOn, autoStart, restaurantId, fetchCallout, playAudio]);

  return { voiceOn, muted, lastHeard, toggleMute: () => setMuted((m) => !m), start };
}
