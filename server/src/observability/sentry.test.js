import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sentryEnabled, buildSentryContext, resolveTracesSampleRate, applySentryContext } from './sentry.js';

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

  test('applySentryContext sets user + restaurantId tag on the scope', () => {
    const calls = { user: null, tags: {} };
    const scope = { setUser: (u) => { calls.user = u; }, setTag: (k, v) => { calls.tags[k] = v; } };
    applySentryContext({ user: { id: 'u1', role: 'owner', restaurantId: 'r9' } }, scope);
    assert.deepEqual(calls.user, { id: 'u1', role: 'owner' });
    assert.equal(calls.tags.restaurantId, 'r9');
  });

  test('applySentryContext is a no-op when req.user is absent', () => {
    const calls = { user: null, tags: {} };
    const scope = { setUser: (u) => { calls.user = u; }, setTag: (k, v) => { calls.tags[k] = v; } };
    applySentryContext({}, scope);
    assert.equal(calls.user, null);
    assert.deepEqual(calls.tags, {});
  });
});

describe('resolveTracesSampleRate', () => {
  test('undefined defaults to 0.1', () => {
    assert.equal(resolveTracesSampleRate(undefined), 0.1);
  });

  test('empty string defaults to 0.1', () => {
    assert.equal(resolveTracesSampleRate(''), 0.1);
  });

  test('whitespace-only string defaults to 0.1', () => {
    assert.equal(resolveTracesSampleRate('   '), 0.1);
  });

  test('non-numeric garbage defaults to 0.1', () => {
    assert.equal(resolveTracesSampleRate('abc'), 0.1);
  });

  test('"0" resolves to 0', () => {
    assert.equal(resolveTracesSampleRate('0'), 0);
  });

  test('"0.25" resolves to 0.25', () => {
    assert.equal(resolveTracesSampleRate('0.25'), 0.25);
  });

  test('"1" resolves to 1', () => {
    assert.equal(resolveTracesSampleRate('1'), 1);
  });
});
