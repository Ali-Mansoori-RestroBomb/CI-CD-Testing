import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { resolveWakeConfig, resolveBiometricConfig } from '../wakeConfig.js';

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

describe('biometric config — per-person fields', () => {
  const withPrints = (extra = {}) => ({
    flags: { posVoiceBiometric: true },
    voiceEnrollments: [{ staffId: 's1', vector: [1, 0], dim: 2, channel: 'sco16k' }],
    ...extra,
  });

  it('defaults the capture channel to the headset path voice actually uses', () => {
    assert.equal(resolveBiometricConfig(withPrints(), {}).channel, 'sco16k');
  });

  it('does not require enrolment by default — an unenrolled staff member still works', () => {
    assert.equal(resolveBiometricConfig(withPrints(), {}).requireEnrollment, false);
  });

  it('a store can demand enrolment, for counters surrounded by strangers', () => {
    const cfg = resolveBiometricConfig(
      withPrints({ flags: { posVoiceBiometric: true, posVoiceRequireEnrollment: true } }),
      {},
    );
    assert.equal(cfg.requireEnrollment, true);
  });

  it('stays off with no voiceprints, however the flags are set', () => {
    const cfg = resolveBiometricConfig({ flags: { posVoiceBiometric: true }, voiceEnrollments: [] }, {});
    assert.equal(cfg.enabled, false);
  });
});
