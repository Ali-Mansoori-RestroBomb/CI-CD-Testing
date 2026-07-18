import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { cosine, bestMatch } from '../speakerEmbed.js';
import { meanNormalize, enrollmentComplete, ENROLL_TARGET } from '../enrollVoice.js';
import { resolveBiometricConfig } from '../wakeConfig.js';

const unit = (arr) => { const n = Math.hypot(...arr) || 1; return arr.map((x) => x / n); };

describe('cosine', () => {
  it('identical unit vectors ≈ 1, orthogonal ≈ 0', () => {
    assert.ok(Math.abs(cosine(unit([1, 1, 0]), unit([1, 1, 0])) - 1) < 1e-6);
    assert.ok(Math.abs(cosine(unit([1, 0, 0]), unit([0, 1, 0]))) < 1e-6);
  });
});

describe('bestMatch (drop-on-ambiguous)', () => {
  const enr = [
    { id: 'a', label: 'Owner', vector: unit([1, 0, 0]) },
    { id: 'b', label: 'Mgr', vector: unit([0, 1, 0]) },
  ];
  it('picks the highest above threshold', () => {
    const m = bestMatch(unit([0.9, 0.1, 0]), enr, 0.7);
    assert.equal(m.id, 'a');
  });
  it('returns null when best < threshold', () => {
    assert.equal(bestMatch(unit([0, 0, 1]), enr, 0.7), null);
  });
  it('returns null for empty enrollments', () => {
    assert.equal(bestMatch(unit([1, 0, 0]), [], 0.7), null);
  });
});

describe('meanNormalize', () => {
  it('mean of two unit vectors is re-normalized to norm 1', () => {
    const m = meanNormalize([unit([1, 0, 0]), unit([0, 1, 0])]);
    assert.ok(Math.abs(Math.hypot(...m) - 1) < 1e-6);
  });
  it('null for empty', () => { assert.equal(meanNormalize([]), null); });
});

describe('enrollmentComplete', () => {
  it('true at target, false below', () => {
    assert.equal(enrollmentComplete(ENROLL_TARGET), true);
    assert.equal(enrollmentComplete(ENROLL_TARGET - 1), false);
  });
});

describe('resolveBiometricConfig', () => {
  const enr = [{ label: 'Owner', vector: [0.1], dim: 1 }];
  it('enabled when flag on + ≥1 enrollment + encoderUrl', () => {
    const c = resolveBiometricConfig({ flags: { posVoiceBiometric: true }, voiceEnrollments: enr }, {});
    assert.equal(c.enabled, true);
    assert.equal(c.acceptThreshold, 0.70);
  });
  it('disabled when zero enrollments', () => {
    assert.equal(resolveBiometricConfig({ flags: { posVoiceBiometric: true }, voiceEnrollments: [] }, {}).enabled, false);
  });
  it('disabled when flag off', () => {
    assert.equal(resolveBiometricConfig({ flags: {}, voiceEnrollments: enr }, {}).enabled, false);
  });
});
