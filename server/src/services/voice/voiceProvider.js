/**
 * VoiceProvider contract — a swappable seam for ASR/TTS.
 * Real implementations (Sarvam / Deepgram / ElevenLabs / Whisper) implement:
 *   synthesize(text, opts)            -> Promise<{ text, audio }>            // TTS
 *   transcribeStream(audioStream,opts)-> AsyncIterable<{ transcript, isFinal }>  // streaming ASR
 *
 * GAP (documented): no real provider is wired here — it needs API keys + the kitchen-noise
 * Hinglish ASR feasibility spike from the spec. The mock below lets the gateway, callouts,
 * and command grammar be built and tested with zero external dependencies.
 */
export function createMockVoiceProvider({ scriptedTranscripts = [] } = {}) {
  const spoken = [];
  return {
    name: 'mock',
    async synthesize(text) {
      spoken.push(text);
      return { text, audio: null };
    },
    async *transcribeStream() {
      for (const t of scriptedTranscripts) {
        yield { transcript: t, isFinal: true };
      }
    },
    get spoken() {
      return spoken;
    },
  };
}
