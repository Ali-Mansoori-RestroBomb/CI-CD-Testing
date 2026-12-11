import { test } from 'node:test';
import assert from 'node:assert';
import { redactPath } from './log_redact.js';

test('masks the dyno token in the path', () => {
  const r = redactPath('/api/v1/webhooks/aggregator/dyno/abc123SECRETtoken/orders');
  assert.ok(!r.includes('abc123SECRETtoken'));
  assert.ok(r.includes('/dyno/***/orders') || r.includes('/dyno/***'));
});

test('strips the query string (PII search text)', () => {
  const r = redactPath('/finder/trending?area=Bandra&q=romantic+dinner');
  assert.ok(!r.includes('romantic'));
  assert.ok(!r.includes('?'));
  assert.equal(r, '/finder/trending');
});

test('leaves a normal path untouched', () => {
  assert.equal(redactPath('/finder/recommend'), '/finder/recommend');
});

test('handles undefined/empty safely', () => {
  assert.equal(redactPath(''), '');
  assert.equal(redactPath(undefined), '');
});
