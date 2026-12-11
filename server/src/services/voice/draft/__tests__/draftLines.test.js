import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LINES, renderLine, ACK_TAILS } from '../../lines.js';

// F3 (#172): what Chotu says back while a captain takes an order from the pocket.
describe('draft lines', () => {
  const draftLines = Object.keys(LINES).filter((id) => id.startsWith('draft_'));

  it('exist for every step of the draft', () => {
    for (const id of [
      'draft_table_opened', 'draft_line_added', 'draft_line_removed', 'draft_qty_set',
      'draft_note_added', 'draft_readback', 'draft_punched', 'draft_punch_failed',
      'draft_no_table', 'draft_empty', 'draft_pending_other_table', 'draft_unknown_table',
      'draft_which_item', 'draft_which_variant', 'draft_not_in_order', 'draft_cancelled',
      'draft_already_punched', 'draft_unavailable', 'draft_not_supported',
    ]) assert.ok(LINES[id], id);
  });

  // The phone has no bundled clip for a line that did not exist yesterday, so a
  // `device: true` here would be silence in the earpiece.
  it('are all live TTS, each falling back to a clip the phone already has', () => {
    for (const id of draftLines) {
      assert.equal(LINES[id].device, false, `${id} must not claim a bundled clip`);
      const fb = LINES[id].fallback;
      assert.ok(['ack_ok', 'ack_not_understood'].includes(fb), `${id} fallback ${fb}`);
      assert.equal(LINES[fb].device, true);
    }
  });

  it('acks a line conversationally and does not always say the same thing', () => {
    const items = [{ name: 'Paneer Tikka', qty: 1 }];
    const said = ACK_TAILS.map((_, tail) => renderLine('draft_line_added', { items, tail }).text);
    assert.equal(said[0], 'Paneer Tikka punch kar diya hai, aage bolo.');
    assert.equal(new Set(said).size, ACK_TAILS.length);
    // Any count wraps instead of throwing.
    assert.equal(renderLine('draft_line_added', { items, tail: ACK_TAILS.length }).text, said[0]);
  });

  it('reads the order back, and says so when it is empty', () => {
    const items = [{ name: 'Paneer Tikka', qty: 1 }, { name: 'Naan', qty: 4 }];
    assert.equal(renderLine('draft_readback', { tableNumber: 4, items }).text, 'Table 4 — Paneer Tikka aur 4 Naan.');
    assert.equal(renderLine('draft_readback', { tableNumber: 4, items: [] }).text, 'Table 4 abhi khaali hai.');
  });

  it('asks which one instead of guessing', () => {
    assert.equal(
      renderLine('draft_which_variant', { name: 'Paneer Tikka', labels: ['Half', 'Full'] }).text,
      'Paneer Tikka — Half ya Full?',
    );
    assert.equal(
      renderLine('draft_which_item', { candidates: ['Cold Coffee', 'Filter Coffee'] }).text,
      'Kaunsa — Cold Coffee ya Filter Coffee?',
    );
  });

  it('confirms the punch with the table', () => {
    assert.equal(renderLine('draft_punched', { tableNumber: 4 }).text, 'Table 4 ka order punch ho gaya.');
  });
});
