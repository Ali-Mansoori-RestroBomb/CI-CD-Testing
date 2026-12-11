import { test } from 'node:test';
import assert from 'node:assert';
import { instanceKeyFor, PLATFORM_INSTANCE_KEY } from './instanceKey.js';

test('platform key constant', () => {
  assert.equal(PLATFORM_INSTANCE_KEY, 'platform');
});
test('restaurant key derived from id', () => {
  assert.equal(instanceKeyFor({ _id: 'abc123' }), 'restaurant_abc123');
});
