import { describe, it, expect } from 'vitest';
import { sentryOptions } from './sentry.js';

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
