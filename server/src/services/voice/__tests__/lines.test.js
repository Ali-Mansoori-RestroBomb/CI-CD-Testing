import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderLine,
  LINES,
  spokenItems,
  hasDeviceFallback,
} from '../lines.js';

describe('renderLine', () => {
  it('fixed phrases render on-device (free, instant, offline-safe)', () => {
    const out = renderLine('ask_item_ready', { itemName: 'Naan' });
    assert.equal(out.mode, 'device');
    assert.equal(out.lineId, 'ask_item_ready');
  });

  it('lines carrying real content go to server TTS', () => {
    const out = renderLine('delay_notice', { itemName: 'Naan', minutes: 5 });
    assert.equal(out.mode, 'tts');
    assert.match(out.text, /Naan/);
    assert.match(out.text, /5/);
  });

  it('an unknown line id throws rather than whispering nothing', () => {
    assert.throws(() => renderLine('nope', {}), /unknown line/i);
  });

  it('F6: whispers a suggestion for what the guest asked, live TTS', () => {
    const out = renderLine('floor_guest_suggest', { topic: 'Spicy', names: ['Chicken 65', 'Mirchi Paneer'] });
    assert.equal(out.mode, 'tts');
    assert.equal(out.text, 'Spicy mein Chicken 65 aur Mirchi Paneer — suggest karo.');
  });

  it('F6: one dish reads naturally too', () => {
    assert.equal(renderLine('floor_guest_suggest', { topic: 'Starter', names: ['Hara Bhara Kabab'] }).text,
      'Starter mein Hara Bhara Kabab — suggest karo.');
  });

  it('every device line is parameter-free in its text so the app can pre-render it', () => {
    for (const [id, def] of Object.entries(LINES)) {
      if (!def.device) continue;
      assert.equal(typeof def.text({}), 'string', `${id} must render with no params`);
    }
  });

  it('every lineId the dialog machine can emit exists here', () => {
    // The machine builds `ask_${expecting}` and the two escalate ids.
    for (const id of ['ask_item_ready', 'escalate_no_answer', 'escalate_session_lost']) {
      assert.ok(LINES[id], `${id} is referenced by dialogMachine but missing from LINES`);
    }
  });

  it('K2: tells a chef which dish to start next, live TTS', () => {
    const out = renderLine('queue_start_next', { label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }] });
    assert.equal(out.mode, 'tts');
    assert.equal(out.text, 'Ab Table 4, 4 tandoor naan shuru karo.');
  });

  it('K2: with no dish names it still reads as a sentence', () => {
    assert.equal(renderLine('queue_start_next', { label: 'Table 4', items: [] }).text, 'Ab Table 4 shuru karo.');
    assert.equal(renderLine('queue_start_next', {}).text, 'Ab agla order shuru karo.');
  });
});

describe('ask_item_ready names the dishes', () => {
  it('with dishes it is a live line: label, dishes, question', () => {
    const r = renderLine('ask_item_ready', { label: 'Table 4', items: [{ name: 'Americano', qty: 1 }, { name: 'Cappuccino', qty: 2 }] });
    assert.equal(r.mode, 'tts');
    assert.equal(r.text, 'Table 4, Americano aur 2 Cappuccino ready hai?');
  });
  it('without dishes it is still the bundled clip', () => {
    assert.equal(renderLine('ask_item_ready', {}).mode, 'device');
    assert.equal(hasDeviceFallback('ask_item_ready'), true);
  });
  it('lists up to four dishes, then counts the rest', () => {
    assert.equal(spokenItems([{ name: 'Naan', qty: 1 }]), 'Naan');
    const five = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, qty: 1 }));
    assert.equal(spokenItems(five), 'A, B, C aur 2 aur items');
  });
});

describe('Issue #180 — active acknowledgement fallbacks', () => {
  for (const lineId of ['ack_ok', 'ack_not_understood']) {
    it(`${lineId} remains a bundled device line`, () => {
      const out = renderLine(lineId);
      assert.equal(out.mode, 'device');
      assert.equal(out.lineId, lineId);
      assert.equal(hasDeviceFallback(lineId), true);
    });
  }

  it('all pending K3 lines remain defined for Issue #180', () => {
    const pendingK3 = ['new_ticket', 'delay_notice', 'ask_ack_start'];

    for (const lineId of pendingK3) {
      assert.ok(LINES[lineId], `${lineId} must exist in LINES`);
    }

    assert.ok(LINES.ack_ok, 'ack_ok must remain available as a fallback');
    assert.ok(
      LINES.ack_not_understood,
      'ack_not_understood must remain available as a fallback',
    );
  });
});


// Issue #180 line inventory:
// ack_ok and ack_not_understood are active controller-emitted
// acknowledgement lines with bundled device fallbacks.
// new_ticket, delay_notice, and ask_ack_start are pending K3 emitters
// tracked under EPIC #183; confirm the individual emitter owner.
describe('K3 dictated-ticket emitters — Issue #180', () => {
  // Pending: K3 implementation owned by the kitchen-queue track.
  // Plan: docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md
  // Issue #180 is owned by Vansh. K3 emitters are Phase 2 work per EPIC #183.



  // Remove each skip when the corresponding production emitter is implemented.
  it.skip('[Issue #180] emits new_ticket when a dictated ticket is assigned to a chef', () => {
    // Pending K3 emitter under EPIC #183; owner confirmation required.
  });

  it.skip('[Issue #180] emits delay_notice when a ticket is delayed', () => {
    // Pending K3 emitter under EPIC #183; owner confirmation required.
  });

  it.skip('[Issue #180] emits ask_ack_start when the chef is asked to start a ticket', () => {
    // Pending K3 emitter under EPIC #183; owner confirmation required.
  });

});
