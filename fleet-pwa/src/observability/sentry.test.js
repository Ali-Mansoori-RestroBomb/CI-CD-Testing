import { describe, it, expect } from 'vitest';
import { sentryOptions, resolveTracesSampleRate } from './sentry.js';

describe('fleet-pwa sentry options seam', () => {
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
    expect(o.tracesSampleRate).toBe(0.1);
    expect(o.environment).toBe('production');
  });

  it('falls back environment to MODE when VITE_SENTRY_ENVIRONMENT unset', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'staging' });
    expect(o.environment).toBe('staging');
  });

  it('uses VITE_SENTRY_ENVIRONMENT when present', () => {
    const o = sentryOptions({
      VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0',
      VITE_SENTRY_ENVIRONMENT: 'custom-env',
      MODE: 'production',
    });
    expect(o.environment).toBe('custom-env');
  });
});

describe('resolveTracesSampleRate', () => {
  it('defaults to 0.1 when undefined', () => {
    expect(resolveTracesSampleRate(undefined)).toBe(0.1);
  });
  it('defaults to 0.1 when null', () => {
    expect(resolveTracesSampleRate(null)).toBe(0.1);
  });
  it('defaults to 0.1 when empty string', () => {
    expect(resolveTracesSampleRate('')).toBe(0.1);
  });
  it('defaults to 0.1 when whitespace-only string', () => {
    expect(resolveTracesSampleRate('   ')).toBe(0.1);
  });
  it('defaults to 0.1 when non-numeric string', () => {
    expect(resolveTracesSampleRate('abc')).toBe(0.1);
  });
  it('parses "0" as 0', () => {
    expect(resolveTracesSampleRate('0')).toBe(0);
  });
  it('parses "0.25" as 0.25', () => {
    expect(resolveTracesSampleRate('0.25')).toBe(0.25);
  });
  it('parses "1" as 1', () => {
    expect(resolveTracesSampleRate('1')).toBe(1);
  });
});
