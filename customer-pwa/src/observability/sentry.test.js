import { describe, it, expect } from 'vitest';
import { sentryOptions, resolveTracesSampleRate } from './sentry.js';

describe('customer-pwa sentry options seam', () => {
  it('returns null when DSN unset', () => {
    expect(sentryOptions({ MODE: 'test' })).toBeNull();
  });

  it('returns null when DSN is empty string', () => {
    expect(sentryOptions({ VITE_SENTRY_DSN: '', MODE: 'test' })).toBeNull();
  });

  it('returns null when DSN is whitespace only', () => {
    expect(sentryOptions({ VITE_SENTRY_DSN: '   ', MODE: 'test' })).toBeNull();
  });

  it('builds options when DSN present', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'production' });
    expect(o.dsn).toBe('https://k@o0.ingest.sentry.io/0');
    expect(o.environment).toBe('production');
    expect(o.tracesSampleRate).toBe(0.1);
  });

  it('uses VITE_SENTRY_ENVIRONMENT over MODE', () => {
    const o = sentryOptions({
      VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0',
      VITE_SENTRY_ENVIRONMENT: 'staging',
      MODE: 'production',
    });
    expect(o.environment).toBe('staging');
  });

  it('includes browserTracingIntegration', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'production' });
    expect(o.integrations).toBeDefined();
    expect(Array.isArray(o.integrations)).toBe(true);
    expect(o.integrations.length).toBeGreaterThan(0);
  });
});

describe('resolveTracesSampleRate', () => {
  it('returns 0.1 when undefined', () => {
    expect(resolveTracesSampleRate(undefined)).toBe(0.1);
  });

  it('returns 0.1 when null', () => {
    expect(resolveTracesSampleRate(null)).toBe(0.1);
  });

  it('returns 0.1 when empty string', () => {
    expect(resolveTracesSampleRate('')).toBe(0.1);
  });

  it('returns 0.1 when whitespace only', () => {
    expect(resolveTracesSampleRate('   ')).toBe(0.1);
  });

  it('returns 0.1 when invalid number string', () => {
    expect(resolveTracesSampleRate('abc')).toBe(0.1);
  });

  it('returns 0 when "0"', () => {
    expect(resolveTracesSampleRate('0')).toBe(0);
  });

  it('returns 0.25 when "0.25"', () => {
    expect(resolveTracesSampleRate('0.25')).toBe(0.25);
  });

  it('returns 1 when "1"', () => {
    expect(resolveTracesSampleRate('1')).toBe(1);
  });

  it('returns 0.1 when NaN', () => {
    expect(resolveTracesSampleRate(NaN)).toBe(0.1);
  });

  it('returns 0.1 when Infinity', () => {
    expect(resolveTracesSampleRate(Infinity)).toBe(0.1);
  });
});
