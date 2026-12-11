// Env-gated Sentry for the customer PWA. No VITE_SENTRY_DSN => initSentry() is a no-op.
import * as Sentry from '@sentry/react';

/**
 * Resolves tracesSampleRate from env, handling empty/invalid values gracefully.
 * Vite exposes unset/blank env vars as '', which Number('') === 0 silently disables sampling.
 * This helper prevents that bug.
 */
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
