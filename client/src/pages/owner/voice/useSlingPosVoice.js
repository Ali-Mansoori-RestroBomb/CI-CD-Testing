// client/src/pages/owner/voice/useSlingPosVoice.js
// The mic → STT → action loop for Fast POS. Clone of the kitchen's useKdsVoice:
// browser VAD cuts each utterance, we WAV-encode and POST it, and forward the
// resolved action to the page. TTS-out is the PAGE's job (via speakLine), not here.
import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from '../../kitchen/voice/pcmToWav.js';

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
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const mutedRef = useRef(false);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    try {
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);
      if (res?.transcript) setLastHeard(res.transcript);
      if (res) onAction({ action: res.action, transcript: res.transcript, kind: res.kind, question: res.question });
    } catch (_) { /* drop this utterance, keep listening */ }
  }, [restaurantId, postUtterance, onAction]);

  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;
    vadRef.current = await createVad({ onSpeechEnd });
    setVoiceOn(true);
  }, [enabled, createVad, onSpeechEnd]);

  useEffect(() => {
    if (autoStart && enabled) start();
    return () => { vadRef.current?.destroy?.(); vadRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabled]);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  return { voiceOn, muted, lastHeard, toggleMute, start };
}
