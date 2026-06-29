/**
 * Sarvam AI speech-to-text provider (cloud) — best-in-class Hindi/Hinglish ASR.
 * Implements the transcribe half of the VoiceProvider contract.
 *
 * API: POST https://api.sarvam.ai/speech-to-text (multipart/form-data)
 *   header: api-subscription-key
 *   fields: file (binary), model (saarika:v2.5 | saaras:v3), language_code, mode (saaras only)
 *   For Hinglish/code-mixed, saaras:v3 + mode=codemix is the sweet spot.
 * Batch endpoint (no public WS streaming yet) — the gateway feeds it VAD-segmented utterances.
 *
 * Key lives in server/.env as SARVAM_API_KEY (you add it; never committed).
 */
import { Blob } from 'node:buffer';

const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';

export function createSarvamProvider({
  apiKey = process.env.SARVAM_API_KEY,
  model = process.env.SARVAM_STT_MODEL || 'saaras:v3',
  mode = process.env.SARVAM_STT_MODE || 'codemix',
  languageCode = process.env.SARVAM_STT_LANG || 'unknown',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) throw new Error('SARVAM_API_KEY is not set (add it to server/.env)');

  async function transcribe(audioBuffer, { filename = 'audio.wav', contentType = 'audio/wav' } = {}) {
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: contentType }), filename);
    form.append('model', model);
    if (String(model).startsWith('saaras') && mode) form.append('mode', mode);
    if (languageCode) form.append('language_code', languageCode);

    const res = await fetchImpl(SARVAM_STT_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey },
      body: form,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Sarvam STT ${res.status}: ${txt.slice(0, 300)}`);
    }
    const data = await res.json();
    return { transcript: data.transcript || '', languageCode: data.language_code, raw: data };
  }

  return { name: 'sarvam', model, transcribe };
}
