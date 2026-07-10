import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sentryEnabled, buildSentryContext } from './sentry.js';

describe('server sentry seam', () => {
  const orig = process.env.SENTRY_DSN;
  afterEach(() => { if (orig === undefined) delete process.env.SENTRY_DSN; else process.env.SENTRY_DSN = orig; });

  test('sentryEnabled is false when DSN unset', () => {
    delete process.env.SENTRY_DSN;
    assert.equal(sentryEnabled(), false);
  });

  test('sentryEnabled is false when DSN is empty string', () => {
    process.env.SENTRY_DSN = '';
    assert.equal(sentryEnabled(), false);
  });

  test('sentryEnabled is true when DSN present', () => {
    process.env.SENTRY_DSN = 'https://examplePublicKey@o0.ingest.sentry.io/0';
    assert.equal(sentryEnabled(), true);
  });

  test('buildSentryContext returns nulls when no req.user', () => {
    const ctx = buildSentryContext({});
    assert.equal(ctx.user, null);
    assert.deepEqual(ctx.tags, {});
  });

  test('buildSentryContext maps req.user id/role/restaurantId', () => {
    const ctx = buildSentryContext({ user: { id: 'u1', role: 'owner', restaurantId: 'r9' } });
    assert.deepEqual(ctx.user, { id: 'u1', role: 'owner' });
    assert.equal(ctx.tags.restaurantId, 'r9');
  });
});
