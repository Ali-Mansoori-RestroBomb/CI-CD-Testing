import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSpeaker } from '../speakLines.js';
import { buildTurnResponse } from '../../turnContract.js';

describe('makeSpeaker', () => {
  const items = [{ name: 'Naan', qty: 4 }];

  it('renders a live line as tts with its lineId and audio (C1 needs lineId on tts)', async () => {
    const speak = makeSpeaker({ synthesize: async (t) => `b64:${t}` });
    const [w] = await speak([{ lineId: 'draft_line_added', params: { items, tail: 1 } }]);
    assert.deepEqual(w, { mode: 'tts', lineId: 'draft_line_added', text: '4 Naan likh liya, aur bolo.', audio: 'b64:4 Naan likh liya, aur bolo.' });
  });

  it('renders a bundled line as a device clip without calling TTS', async () => {
    let calls = 0;
    const speak = makeSpeaker({ synthesize: async () => { calls++; return 'x'; } });
    const [w] = await speak([{ lineId: 'ack_not_understood' }]);
    assert.deepEqual(w, { mode: 'device', lineId: 'ack_not_understood', params: {} });
    assert.equal(calls, 0);
  });

  it('falls back to the bundled clip a line names when TTS throws — never silence', async () => {
    const speak = makeSpeaker({ synthesize: async () => { throw new Error('bulbul down'); }, log: () => {} });
    const [ok, bad] = await speak([
      { lineId: 'draft_punched', params: { tableNumber: 4 } },
      { lineId: 'draft_no_table' },
    ]);
    assert.deepEqual(ok, { mode: 'device', lineId: 'ack_ok', params: {}, text: 'Table 4 ka order punch ho gaya.' });
    assert.equal(bad.lineId, 'ack_not_understood');
  });

  it('falls back the same way when TTS is not configured at all', async () => {
    const speak = makeSpeaker({ synthesize: async () => null });
    const [w] = await speak([{ lineId: 'draft_table_opened', params: { tableNumber: 4 } }]);
    assert.equal(w.mode, 'device');
    assert.equal(w.lineId, 'ack_ok');
  });

  it('keeps order across lines synthesised in parallel', async () => {
    const speak = makeSpeaker({
      synthesize: async (t) => { await new Promise((r) => setTimeout(r, t.length % 7)); return t; },
    });
    const out = await speak([
      { lineId: 'draft_table_opened', params: { tableNumber: 4 } },
      { lineId: 'draft_line_added', params: { items, tail: 0 } },
      { lineId: 'draft_readback', params: { tableNumber: 4, items } },
    ]);
    assert.deepEqual(out.map((w) => w.lineId), ['draft_table_opened', 'draft_line_added', 'draft_readback']);
  });

  it('produces envelopes the C1 response accepts', async () => {
    const speak = makeSpeaker({ synthesize: async () => null });
    const out = await speak([{ lineId: 'draft_readback', params: { tableNumber: 2, items } }, { lineId: 'ack_ok' }]);
    assert.doesNotThrow(() => buildTurnResponse({ turnId: 't', speak: out }));
  });
});
