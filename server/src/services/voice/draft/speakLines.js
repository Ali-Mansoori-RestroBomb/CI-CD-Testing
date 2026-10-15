import { LINES, renderLine, hasDeviceFallback } from '../lines.js';

/**
 * Turn the lines a draft turn wants said into the C2 whisper envelopes the C1
 * response carries — the same shape `whisper.service.js` pushes over
 * `voice:whisper`, so the device plays both through one Player.
 *
 * Unlike the whisper service this never throws for want of audio. The captain is
 * standing at a table waiting to hear that the dish went in; when Bulbul is down
 * the line falls back to the bundled clip it names (`fallback` in lines.js), with
 * the text attached so the screen, if on, can still show it.
 *
 * @param {{ synthesize: (text: string) => Promise<string|null>, log?: (msg: string) => void }} deps
 * @returns {(specs: { lineId: string, params?: object }[]) => Promise<object[]>}
 */
export function makeSpeaker({ synthesize, log = (m) => console.warn(m) }) {
  async function one({ lineId, params = {} }) {
    const rendered = renderLine(lineId, params);
    if (rendered.mode === 'device') return { mode: 'device', lineId, params };
    try {
      const audio = await synthesize(rendered.text);
      if (audio) return { mode: 'tts', lineId, text: rendered.text, audio };
    } catch (err) {
      log(`[chotu-turn] tts failed for ${lineId}: ${err.message}`);
    }
    if (hasDeviceFallback(lineId)) return { mode: 'device', lineId, params, text: rendered.text };
    const fallback = LINES[lineId].fallback || 'ack_not_understood';
    return { mode: 'device', lineId: fallback, params: {}, text: rendered.text };
  }

  return (specs) => Promise.all(specs.map(one));
}
