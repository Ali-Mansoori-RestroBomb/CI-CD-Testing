import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { shouldSend } from '../wakeGate.js';

describe('shouldSend', () => {
  it('never sends while Sling is speaking (echo guard wins)', () => {
    assert.equal(shouldSend({ wakeReady: true, awake: true, ttsPlaying: true }), false);
    assert.equal(shouldSend({ wakeReady: false, awake: true, ttsPlaying: true }), false);
  });
  it("FALLBACK: engine not ready → always send (today's behavior)", () => {
    assert.equal(shouldSend({ wakeReady: false, awake: false, ttsPlaying: false }), true);
    assert.equal(shouldSend({ wakeReady: false, awake: true, ttsPlaying: false }), true);
  });
  it('WAKE-GATED: engine ready → send only when awake', () => {
    assert.equal(shouldSend({ wakeReady: true, awake: false, ttsPlaying: false }), false);
    assert.equal(shouldSend({ wakeReady: true, awake: true, ttsPlaying: false }), true);
  });
});
