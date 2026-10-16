import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderLine, LINES } from '../lines.js';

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
});

import { spokenItems, hasDeviceFallback } from '../lines.js';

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
