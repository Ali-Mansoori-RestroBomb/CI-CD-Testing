import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getFinderLimitConfig, makeSseTracker } from './finder_limits.js';

test('defaults: recommend 10/min, concierge 5/min, sse 3', () => {
  const c = getFinderLimitConfig({});
  assert.equal(c.recommendMax, 10);
  assert.equal(c.conciergeMax, 5);
  assert.equal(c.sseMaxPerIp, 3);
});

test('env overrides apply', () => {
  const c = getFinderLimitConfig({ RATE_LIMIT_RECOMMEND_MAX: '25', RATE_LIMIT_CONCIERGE_MAX: '8' });
  assert.equal(c.recommendMax, 25);
  assert.equal(c.conciergeMax, 8);
  assert.equal(c.sseMaxPerIp, 3); // unchanged
});

test('env overrides respect floors (recommend min 5, concierge min 2)', () => {
  // Values below the floor are clamped up to the floor.
  // RATE_LIMIT_RECOMMEND_MAX '1' < floor 5  → clamped to 5
  // RATE_LIMIT_CONCIERGE_MAX '0' < floor 2  → clamped to 2
  const c = getFinderLimitConfig({ RATE_LIMIT_RECOMMEND_MAX: '1', RATE_LIMIT_CONCIERGE_MAX: '0' });
  assert.equal(c.recommendMax, 5);
  assert.equal(c.conciergeMax, 2);
});

test('sseMaxPerIp env override applies with floor 1', () => {
  assert.equal(getFinderLimitConfig({ RATE_LIMIT_SSE_MAX: '7' }).sseMaxPerIp, 7);
  // '0' is below floor 1 → clamped to 1
  assert.equal(getFinderLimitConfig({ RATE_LIMIT_SSE_MAX: '0' }).sseMaxPerIp, 1);
});

test('sse concurrency tracker allows N then rejects', () => {
  const t = makeSseTracker(2);
  assert.equal(t.acquire('1.1.1.1'), true);
  assert.equal(t.acquire('1.1.1.1'), true);
  assert.equal(t.acquire('1.1.1.1'), false);  // 3rd from same IP rejected
  t.release('1.1.1.1');
  assert.equal(t.acquire('1.1.1.1'), true);   // freed slot reused
  assert.equal(t.acquire('2.2.2.2'), true);   // different IP unaffected
});

test('sse tracker release floors at zero (no negative counts)', () => {
  const t = makeSseTracker(3);
  t.release('9.9.9.9'); // release with no prior acquire — must not throw or go negative
  assert.equal(t.acquire('9.9.9.9'), true);
  assert.equal(t.acquire('9.9.9.9'), true);
  assert.equal(t.acquire('9.9.9.9'), true);
  assert.equal(t.acquire('9.9.9.9'), false); // cap still respected
});

test('sse tracker isolates different IPs', () => {
  const t = makeSseTracker(1);
  assert.equal(t.acquire('10.0.0.1'), true);
  assert.equal(t.acquire('10.0.0.1'), false);
  assert.equal(t.acquire('10.0.0.2'), true);  // independent cap
  assert.equal(t.acquire('10.0.0.2'), false);
});
