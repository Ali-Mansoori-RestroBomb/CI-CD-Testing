// Env-gated Sentry for the dashboard. No VITE_SENTRY_DSN => initSentry() is a no-op.
// sentryOptions() is the pure, unit-tested seam.
import * as Sentry from '@sentry/react';

export function resolveTracesSampleRate(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0.1;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0.1;
}

export function sentryOptions(env) {
  const dsn = env?.VITE_SENTRY_DSN;
  if (!dsn || String(dsn).trim() === '') return null;
  return {
    dsn,
    environment: env.VITE_SENTRY_ENVIRONMENT || env.MODE || 'development',
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: resolveTracesSampleRate(env.VITE_SENTRY_TRACES_SAMPLE_RATE),
  };
}

export function initSentry() {
  try {
    const opts = sentryOptions(import.meta.env);
    if (!opts) return false;
    Sentry.init(opts);
    return true;
  } catch (err) {
    console.warn('[sentry] init failed:', err?.message || err);
    return false;
  }
}

export const SentryErrorBoundary = Sentry.ErrorBoundary;
