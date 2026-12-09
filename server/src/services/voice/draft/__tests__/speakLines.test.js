import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeSpeaker } from '../speakLines.js';
import { LINES } from '../../lines.js';
import { buildTurnResponse } from '../../turnContract.js';

describe('makeSpeaker', () => {
  const items = [{ name: 'Naan', qty: 4 }];

  it('renders a live line as tts with its lineId and audio (C1 needs lineId on tts)', async () => {
    const speak = makeSpeaker({ synthesize: async (t) => `b64:${t}` });
    const [w] = await speak([{ lineId: 'draft_punched', params: { tableNumber: 4 } }]);
    assert.deepEqual(w, { mode: 'tts', lineId: 'draft_punched', text: 'Table 4 ka order punch ho gaya.', audio: 'b64:Table 4 ka order punch ho gaya.' });
  });

  // F5 (#173): the two-clip ack.
  describe('the per-dish ack, as clips', () => {
    it('is a bundled count, one live dish name, then a bundled tail', async () => {
      const asked = [];
      const speak = makeSpeaker({ synthesize: async (t) => { asked.push(t); return `b64:${t}`; } });
      const out = await speak([{ lineId: 'draft_line_added', params: { items, tail: 1 } }]);
      assert.deepEqual(out, [
        { mode: 'device', lineId: 'floor_count_4', params: {} },
        { mode: 'tts', lineId: 'draft_item_name', text: 'Naan', audio: 'b64:Naan' },
        { mode: 'device', lineId: 'floor_ack_tail_2', params: {} },
      ]);
      assert.deepEqual(asked, ['Naan'], 'the only TTS call is the dish name — the same text the menu pre-render warms');
    });

    it('rotates the tail without a single extra TTS call', async () => {
      const asked = new Set();
      const speak = makeSpeaker({ synthesize: async (t) => { asked.add(t); return 'x'; } });
      const tails = [];
      for (const tail of [0, 1, 2, 3]) {
        const out = await speak([{ lineId: 'draft_line_added', params: { items: [{ name: 'Naan', qty: 1 }], tail } }]);
        tails.push(out.at(-1).lineId);
      }
      assert.deepEqual(tails, ['floor_ack_tail_1', 'floor_ack_tail_2', 'floor_ack_tail_3', 'floor_ack_tail_1']);
      assert.deepEqual([...asked], ['Naan']);
    });

    it('joins several dishes with a bundled "aur"', async () => {
      const speak = makeSpeaker({ synthesize: async (t) => t });
      const out = await speak([{ lineId: 'draft_line_added', params: {
        items: [{ name: 'Dal Makhani Half', qty: 1 }, { name: 'Naan', qty: 2 }], tail: 0 } }]);
      assert.deepEqual(out.map((w) => w.lineId), ['draft_item_name', 'floor_join_aur', 'floor_count_2', 'draft_item_name', 'floor_ack_tail_1']);
      assert.deepEqual(out.filter((w) => w.mode === 'tts').map((w) => w.text), ['Dal Makhani Half', 'Naan']);
    });

    it('speaks a count with no bundled clip inside the name', async () => {
      const speak = makeSpeaker({ synthesize: async (t) => t });
      const out = await speak([{ lineId: 'draft_line_added', params: { items: [{ name: 'Naan', qty: 12 }], tail: 0 } }]);
      assert.deepEqual(out.map((w) => w.text ?? w.lineId), ['12 Naan', 'floor_ack_tail_1']);
    });

    it('reads a long list as one sentence — past four dishes the seams show', async () => {
      const speak = makeSpeaker({ synthesize: async (t) => t });
      const five = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, qty: 1 }));
      const out = await speak([{ lineId: 'draft_line_added', params: { items: five, tail: 0 } }]);
      assert.equal(out.length, 1);
      assert.equal(out[0].lineId, 'draft_line_added');
      assert.equal(out[0].mode, 'tts');
    });

    it('falls back as one line when the dish name has no audio — never a bare tail', async () => {
      const speak = makeSpeaker({ synthesize: async () => { throw new Error('bulbul down'); }, log: () => {} });
      const out = await speak([{ lineId: 'draft_line_added', params: { items, tail: 1 } }]);
      assert.deepEqual(out, [{ mode: 'device', lineId: 'ack_ok', params: {}, text: '4 Naan likh liya, aur bolo.' }]);
    });

    it('every clip it can name is a bundled line the render script ships', () => {
      for (const id of ['floor_ack_tail_1', 'floor_ack_tail_2', 'floor_ack_tail_3', 'floor_join_aur', 'floor_count_2', 'floor_count_10']) {
        assert.equal(LINES[id]?.device, true, id);
      }
      assert.equal(LINES.floor_count_11, undefined);
    });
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
    assert.deepEqual(out.map((w) => w.lineId), ['draft_table_opened', 'floor_count_4', 'draft_item_name', 'floor_ack_tail_1', 'draft_readback']);
  });

  it('produces envelopes the C1 response accepts', async () => {
    const speak = makeSpeaker({ synthesize: async () => null });
    const out = await speak([{ lineId: 'draft_readback', params: { tableNumber: 2, items } }, { lineId: 'ack_ok' }]);
    assert.doesNotThrow(() => buildTurnResponse({ turnId: 't', speak: out }));
  });
});
