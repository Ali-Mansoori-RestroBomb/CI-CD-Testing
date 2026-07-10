import { describe, it, expect } from 'vitest';
import { sentryOptions, resolveTracesSampleRate } from './sentry.js';

describe('client sentry options seam', () => {
  it('returns null when DSN unset', () => {
    expect(sentryOptions({ MODE: 'test' })).toBeNull();
  });
  it('returns null when DSN empty', () => {
    expect(sentryOptions({ VITE_SENTRY_DSN: '', MODE: 'test' })).toBeNull();
  });
  it('builds options when DSN present', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'production' });
    expect(o.dsn).toBe('https://k@o0.ingest.sentry.io/0');
    expect(o.environment).toBe('production');
    expect(o.tracesSampleRate).toBe(0.1);
  });
  it('honors an explicit sample rate', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', VITE_SENTRY_TRACES_SAMPLE_RATE: '0.25' });
    expect(o.tracesSampleRate).toBe(0.25);
  });
});

describe('resolveTracesSampleRate', () => {
  it('returns 0.1 when raw is undefined', () => {
    expect(resolveTracesSampleRate(undefined)).toBe(0.1);
  });
  it('returns 0.1 when raw is null', () => {
    expect(resolveTracesSampleRate(null)).toBe(0.1);
  });
  it('returns 0.1 when raw is empty string', () => {
    expect(resolveTracesSampleRate('')).toBe(0.1);
  });
  it('returns 0.1 when raw is whitespace-only string', () => {
    expect(resolveTracesSampleRate('   ')).toBe(0.1);
  });
  it('returns 0.1 when raw is garbage (non-numeric)', () => {
    expect(resolveTracesSampleRate('abc')).toBe(0.1);
  });
  it('returns 0 when raw is "0"', () => {
    expect(resolveTracesSampleRate('0')).toBe(0);
  });
  it('returns 0.25 when raw is "0.25"', () => {
    expect(resolveTracesSampleRate('0.25')).toBe(0.25);
  });
  it('returns 1 when raw is "1"', () => {
    expect(resolveTracesSampleRate('1')).toBe(1);
  });
});
