// server/src/models/__tests__/voiceMiss.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import VoiceMiss from '../VoiceMiss.js';

test('VoiceMiss validates a minimal miss doc', () => {
  const doc = new VoiceMiss({ restaurantId: '507f1f77bcf86cd799439011', surface: 'floor', transcript: 'ek dosa', outcome: 'miss' });
  const err = doc.validateSync();
  assert.equal(err, undefined);
});
test('VoiceMiss rejects an unknown outcome', () => {
  const doc = new VoiceMiss({ restaurantId: '507f1f77bcf86cd799439011', surface: 'floor', transcript: 'x', outcome: 'banana' });
  const err = doc.validateSync();
  assert.ok(err && err.errors.outcome);
});
