/**
 * Sarvam AI text-to-speech (Bulbul) provider — code-mixed Hindi+English (Hinglish) native.
 * Implements the synthesize half of the VoiceProvider contract → WAV audio buffer.
 *
 * API: POST https://api.sarvam.ai/text-to-speech (JSON)
 *   header: api-subscription-key
 *   body: { text, target_language_code, model (bulbul:v2|v3), speaker, speech_sample_rate }
 *   response: { audios: [base64 wav] }
 */
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';

// Chosen voices (Mumbai/North-Indian Hinglish, bulbul:v3): rohan (male) · priya (female).
export const SARVAM_VOICES = { male: 'rohan', female: 'priya' };

export function createSarvamTtsProvider({
  apiKey = process.env.SARVAM_API_KEY,
  model = process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
  speaker = process.env.SARVAM_TTS_SPEAKER || SARVAM_VOICES.male,
  targetLanguageCode = process.env.SARVAM_TTS_LANG || 'hi-IN',
  sampleRate = process.env.SARVAM_TTS_RATE || '22050',
  pace = Number(process.env.SARVAM_TTS_PACE || 1.15),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) throw new Error('SARVAM_API_KEY is not set (add it to server/.env)');

  async function synthesize(text) {
    const body = {
      text: String(text),
      target_language_code: targetLanguageCode,
      model,
      speaker,
      speech_sample_rate: String(sampleRate),
      pace,
    };
    const res = await fetchImpl(SARVAM_TTS_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Sarvam TTS ${res.status}: ${txt.slice(0, 400)}`);
    }
    const data = await res.json();
    const b64 = (data.audios || [])[0];
    if (!b64) throw new Error('Sarvam TTS: no audio in response');
    return { text, audio: Buffer.from(b64, 'base64'), format: 'wav' };
  }

  // Everything that changes how a line sounds. The persisted TTS cache keys on
  // it, so switching speaker or model never plays back yesterday's voice.
  const voiceId = ['sarvam', model, speaker, targetLanguageCode, sampleRate, pace].join('|');
  return { name: 'sarvam-tts', model, speaker, voiceId, synthesize };
}
