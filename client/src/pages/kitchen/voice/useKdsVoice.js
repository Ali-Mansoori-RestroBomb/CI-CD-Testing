
import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from './pcmToWav.js';

// Default real deps (overridable in tests).
async function defaultCreateVad({ onSpeechEnd }) {
  const { MicVAD } = await import('@ricky0123/vad-web');

  const vad = await MicVAD.new({
    onSpeechEnd,
    baseAssetPath: 'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/',
    onnxWASMBasePath: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/',
  });

  return {
    start: () => vad.start(),
    pause: () => vad.pause(),
    destroy: () => vad.destroy(),
  };
}

async function defaultPostUtterance(restaurantId, wavBlob) {
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/kds/voice/utterance`,
    wavBlob,
    { headers: { 'Content-Type': 'audio/wav' } }
  );

  return data;
}

async function defaultFetchCallout(restaurantId, orderId) {
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/kds/voice/callout`,
    { orderId }
  );

  return data;
}

function defaultPlayAudio(audioBase64) {
  const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
  audio.play().catch(() => {});
}

function nextTicketId(plan) {
  for (const lane of plan?.lanes || []) {
    for (const ticket of lane.tickets || []) {
      if (ticket.isNext) return ticket.id;
    }
  }

  return null;
}

export default function useKdsVoice({
  restaurantId,
  plan,
  enabled,
  socket,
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
  const currentNextRef = useRef(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;

    try {
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);

      if (res?.transcript) {
        setLastHeard(res.transcript);
      }

      if (res?.kind === 'command' && res?.intent) {
        onCommand?.(res.intent);
      }
    } catch (_) {
      // Drop this utterance, keep listening.
    }
  }, [restaurantId, postUtterance, onCommand]);

  // Keep the active VAD listener connected to the latest callback.
  const onSpeechEndRef = useRef(onSpeechEnd);

  useEffect(() => {
    onSpeechEndRef.current = onSpeechEnd;
  }, [onSpeechEnd]);
// Announce or repeat the currently selected MAKE NEXT ticket.
const announceNextTicket = useCallback(async () => {
  if (!enabled || !restaurantId) return;

  try {
    // Always get the latest KDS plan before selecting MAKE NEXT.
    const { data: latestPlan } = await axios.get(
      `/restaurants/${restaurantId}/kds/plan`
    );

    const nextId = nextTicketId(latestPlan);

    if (!nextId) {
      console.warn('[KDS voice] No eligible MAKE NEXT ticket found.');
      return;
    }

    currentNextRef.current = nextId;

    const response = await fetchCallout(restaurantId, nextId);

    if (
      currentNextRef.current === nextId &&
      response?.audioBase64
    ) {
      playAudio(response.audioBase64);
    }
  } catch (error) {
    console.error(
      '[KDS voice] Could not announce next ticket:',
      error?.response?.data || error
    );
  }
}, [enabled, restaurantId, fetchCallout, playAudio]);

const announceTicket = useCallback(async (orderId) => {
  if (!enabled || !restaurantId || !orderId) return;

  try {
    const response = await fetchCallout(restaurantId, orderId);

    if (response?.audioBase64) {
      playAudio(response.audioBase64);
    }
  } catch (error) {
    console.error(
      '[KDS voice] Could not announce promoted chef ticket:',
      error?.response?.data || error
    );
  }
}, [enabled, restaurantId, fetchCallout, playAudio]);

  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;

    vadRef.current = await createVad({
      onSpeechEnd: (...args) => onSpeechEndRef.current(...args),
    });

    setVoiceOn(true);
  }, [enabled, createVad]);

  useEffect(() => {
    if (autoStart) start();

    return () => {
      vadRef.current?.destroy?.();
      vadRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Automatically announce a newly selected MAKE NEXT ticket.
  // Ignore late audio responses when the next ticket has changed.
  useEffect(() => {
    const shouldAnnounce = enabled && (voiceOn || autoStart);
    const nextId = shouldAnnounce ? nextTicketId(plan) : null;

    currentNextRef.current = nextId;

    if (!nextId) {
      lastNextRef.current = null;
      return;
    }

    if (nextId === lastNextRef.current) return;

    lastNextRef.current = nextId;

    fetchCallout(restaurantId, nextId)
      .then((response) => {
        if (
          currentNextRef.current === nextId &&
          response?.audioBase64
        ) {
          playAudio(response.audioBase64);
        }
      })
      .catch(() => {});
  }, [
    plan,
    enabled,
    voiceOn,
    autoStart,
    restaurantId,
    fetchCallout,
    playAudio,
  ]);

  // Receive Chotu's spoken prompts on the existing authenticated socket.
  useEffect(() => {
    if (!socket) return;

    const handleWhisper = (payload) => {
      if (payload?.mode !== 'tts') return;

      const audioBase64 = payload.audioBase64 || payload.audio;

      if (typeof audioBase64 !== 'string' || !audioBase64) {
        console.warn(
          '[KDS voice] Whisper arrived without playable audio:',
          payload?.lineId
        );
        return;
      }

      playAudio(audioBase64);
    };

    socket.on('voice:whisper', handleWhisper);

    return () => {
      socket.off('voice:whisper', handleWhisper);
    };
  }, [socket, playAudio]);

  return {
    voiceOn,
    muted,
    lastHeard,
    toggleMute: () => setMuted((m) => !m),
    start,
    announceNextTicket,
    announceTicket,
  };
}
