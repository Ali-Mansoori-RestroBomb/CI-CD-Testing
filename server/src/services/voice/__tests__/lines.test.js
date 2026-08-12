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
