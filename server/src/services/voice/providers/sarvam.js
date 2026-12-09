/**
 * Sarvam AI speech-to-text provider (cloud) — best-in-class Hindi/Hinglish ASR.
 * Implements the transcribe half of the VoiceProvider contract.
 *
 * API: POST https://api.sarvam.ai/speech-to-text (multipart/form-data)
 *   header: api-subscription-key
 *   fields: file (binary), model (saarika:v2.5 | saaras:v3), language_code, mode (saaras only)
 *   For Hinglish/code-mixed, saaras:v3 + mode=codemix is the sweet spot.
 * Batch multipart + WebSocket streaming (saaras:v3 codemix) — the gateway feeds
 * batch VAD-segmented utterances, or streams frames for lower end-to-end latency.
 *
 * Key lives in server/.env as SARVAM_API_KEY (you add it; never committed).
 */
import { Blob } from 'node:buffer';

const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_STT_WS_URL = 'wss://api.sarvam.ai/speech-to-text/ws';

export function createSarvamProvider({
  apiKey = process.env.SARVAM_API_KEY,
  model = process.env.SARVAM_STT_MODEL || 'saaras:v3',
  // 'translit' (romanize to Latin) — NOT 'codemix'. Measured 2026-07-16: codemix
  // returns native script ("हो गया", "मसाला चाय"), which our romanized grammar +
  // menu index cannot match (kitchen intents 0%, floor resolution 50%). translit
  // romanizes everything ("Ho gaya", "Masala chai") → kitchen 100%, floor 83–100%.
  mode = process.env.SARVAM_STT_MODE || 'translit',
  languageCode = process.env.SARVAM_STT_LANG || 'unknown',
  fetchImpl = globalThis.fetch,
  WebSocketImpl = null,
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

  async function* transcribeStream(audioChunks, { model: m = model, mode: md = mode } = {}) {
    const WsImpl = WebSocketImpl || (await import('ws')).WebSocket;
    const url = `${SARVAM_STT_WS_URL}?model=${encodeURIComponent(m)}${md ? `&mode=${encodeURIComponent(md)}` : ''}`;
    const ws = new WsImpl(url, { headers: { 'api-subscription-key': apiKey } });

    const queue = [];
    let resolveNext = null;
    let done = false;
    const push = (v) => { if (resolveNext) { resolveNext(v); resolveNext = null; } else queue.push(v); };

    ws.on('open', async () => {
      try {
        for await (const chunk of audioChunks) ws.send(chunk);
      } finally {
        try { ws.close(); } catch { /* already closing */ }
      }
    });
    ws.on('message', (data) => {
      let msg; try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg && typeof msg.transcript === 'string') {
        push({ transcript: msg.transcript, isFinal: msg.type === 'final' });
      }
    });
    ws.on('close', () => { done = true; push(null); });
    ws.on('error', () => { done = true; push(null); });

    while (true) {
      const v = queue.length ? queue.shift() : await new Promise((r) => { resolveNext = r; });
      if (v === null) { if (done && queue.length === 0) break; else continue; }
      yield v;
    }
  }

  return { name: 'sarvam', model, transcribe, transcribeStream };
}
