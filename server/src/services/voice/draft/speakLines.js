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
 * A line with `parts` (F5, #173: the two-clip ack) is spoken as several
 * envelopes — bundled clips around one live dish name — which the Player already
 * plays strictly in order. If any live part has no audio the whole line falls
 * back as one: a tail with no dish in front of it says nothing useful.
 *
 * @param {{ synthesize: (text: string) => Promise<string|null>, log?: (msg: string) => void }} deps
 * @returns {(specs: { lineId: string, params?: object }[]) => Promise<object[]>}
 */
export function makeSpeaker({ synthesize, log = (m) => console.warn(m) }) {
  async function live(lineId, text) {
    try {
      const audio = await synthesize(text);
      if (audio) return { mode: 'tts', lineId, text, audio };
    } catch (err) {
      log(`[chotu-turn] tts failed for ${lineId}: ${err.message}`);
    }
    return null;
  }

  function fallback(lineId, params, text) {
    if (hasDeviceFallback(lineId)) return { mode: 'device', lineId, params, text };
    return { mode: 'device', lineId: LINES[lineId].fallback || 'ack_not_understood', params: {}, text };
  }

  async function one({ lineId, params = {} }) {
    const rendered = renderLine(lineId, params);
    if (rendered.mode === 'device') return [{ mode: 'device', lineId, params }];

    const parts = LINES[lineId].parts?.(params);
    if (parts?.length) {
      const spoken = await Promise.all(parts.map(async (p) => {
        const r = renderLine(p.lineId, p.params || {});
        return r.mode === 'device' ? { mode: 'device', lineId: p.lineId, params: p.params || {} } : live(p.lineId, r.text);
      }));
      if (spoken.every(Boolean)) return spoken;
      return [fallback(lineId, params, rendered.text)];
    }

    return [(await live(lineId, rendered.text)) || fallback(lineId, params, rendered.text)];
  }

  return async (specs) => (await Promise.all(specs.map(one))).flat();
}
