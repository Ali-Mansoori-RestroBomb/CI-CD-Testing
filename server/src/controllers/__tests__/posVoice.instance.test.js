// server/src/controllers/__tests__/posVoice.instance.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('posVoice instance exposes the controller surface', async () => {
  const mod = await import('../posVoice.instance.js');
  const ctrl = mod.default;
  assert.equal(typeof ctrl.postUtterance, 'function');
  assert.equal(typeof ctrl.postCorrection, 'function');
});
