import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { resolveWakeConfig } from '../wakeConfig.js';

const flagOn = { flags: { posVoiceWakeWord: true } };

describe('resolveWakeConfig', () => {
  it('armed only when the flag is on AND a model url resolves', () => {
    assert.equal(resolveWakeConfig(flagOn, { VITE_WAKEWORD_MODEL_URL: '/wake/suno_chotu.onnx' }).armed, true);
    assert.equal(resolveWakeConfig({ flags: {} }, { VITE_WAKEWORD_MODEL_URL: '/wake/suno_chotu.onnx' }).armed, false);
    assert.equal(resolveWakeConfig(flagOn, {}).armed, true); // flag on → bundled default asset
    assert.equal(resolveWakeConfig(null, {}).armed, false);
  });
  it('threshold from env, default 0.5', () => {
    assert.equal(resolveWakeConfig(flagOn, {}).threshold, 0.5);
    assert.equal(resolveWakeConfig(flagOn, { VITE_WAKEWORD_THRESHOLD: '0.7' }).threshold, 0.7);
  });
});
