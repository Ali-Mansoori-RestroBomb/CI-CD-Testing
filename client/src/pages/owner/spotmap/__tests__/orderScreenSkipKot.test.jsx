// "Skip KOT" is a PER-ORDER choice — order.controller.js says exactly that where it
// reads the flag — but OrderScreen never put it back after a punch. One tap therefore
// sent EVERY later punch from that screen to the kitchen with no ticket, silently: the
// order saves normally and only `kotPrints` is empty, so the counter finds out when the
// food never arrives.
//
// Found at Jalaram on 2026-09-04: KOTs printed from the main PC (TakeOrderPage has no
// such checkbox) and not from the tablets (the spot map does). 4 of 15 orders in one
// sample reached the kitchen with no ticket and no print job queued at all.
//
// The identical bug already happened in this same reset block with `isTakeaway`, was
// found, and was fixed — the comment recording it sits two lines above the fix here.
// These pin the property rather than the symptom: after a punch, the toggle is off.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = fs.readFileSync(
  path.resolve(__dirname, '../OrderScreen.jsx'),
  'utf8',
);

describe('OrderScreen — "Skip KOT" does not survive a punch', () => {
  it('resets the toggle on the main punch path', () => {
    // The reset block that already clears cart, charges, customer, offer and takeaway.
    const block = SRC.slice(
      SRC.indexOf("setIsTakeaway(fastOrderMode === 'takeaway')"),
      SRC.indexOf('onPunched?.(data);', SRC.indexOf("setIsTakeaway(fastOrderMode === 'takeaway')")),
    );
    expect(block).toContain('setSkipKot(false)');
  });

  it('resets the toggle on the add-round path too', () => {
    // Flash POS add-round posts to /round instead of /orders/manual and has its own,
    // much shorter reset — which is exactly why it was missed.
    const roundPost = SRC.indexOf('/round`');
    expect(roundPost).toBeGreaterThan(-1);
    const block = SRC.slice(roundPost, SRC.indexOf('return;', roundPost));
    expect(block).toContain('setSkipKot(false)');
  });

  it('sets the toggle from nowhere but the checkboxes and the two resets', () => {
    // If a future edit adds another punch path, this count changes and this test asks
    // whether that path resets too. Four checkbox handlers + two post-punch resets.
    const setters = SRC.match(/setSkipKot\(/g) || [];
    expect(setters.length).toBe(6);
  });
});
