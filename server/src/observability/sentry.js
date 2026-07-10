// Sentry wiring for the API server. Env-gated: with SENTRY_DSN unset, initSentry()
// is a complete no-op. The pure helpers (sentryEnabled / buildSentryContext) are the
// unit-tested seam — tests never touch the SDK or the network.
import * as Sentry from '@sentry/node';

export function sentryEnabled() {
  return typeof process.env.SENTRY_DSN === 'string' && process.env.SENTRY_DSN.trim() !== '';
}

let _initialized = false;

// Pure: default to 0.1 on undefined/null/blank/whitespace/non-finite input. `??` alone
// is not enough here because `SENTRY_TRACES_SAMPLE_RATE=` (blank, same "blank = accept
// default" convention as SENTRY_DSN) leaves the env var as '', and Number('') === 0 —
// which would silently disable trace sampling instead of falling back to the default.
export function resolveTracesSampleRate(raw) {
  if (raw === undefined || raw === null) return 0.1;
  if (typeof raw === 'string' && raw.trim() === '') return 0.1;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0.1;
}

// NOTE: a `true` return means Sentry.init() was called without throwing — it does NOT
// mean the DSN is deliverable. The SDK swallows a malformed-but-parseable DSN internally
// (logs a warning, never throws), so callers must not treat this return value as a
// Sentry health check.
export function initSentry() {
  if (_initialized || !sentryEnabled()) return false;
  try {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
      release: process.env.SENTRY_RELEASE || undefined,
      tracesSampleRate: resolveTracesSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE),
    });
    _initialized = true;
    return true;
  } catch (err) {
    console.warn('[sentry] init failed, continuing without Sentry:', err?.message || err);
    return false;
  }
}

// Pure: derive Sentry user + tags from an Express request. No SDK calls here.
export function buildSentryContext(req) {
  const u = req?.user;
  if (!u) return { user: null, tags: {} };
  const tags = {};
  if (u.restaurantId) tags.restaurantId = String(u.restaurantId);
  return { user: { id: u.id, role: u.role }, tags };
}

// Applies Sentry tenant context to a Sentry-scope-like object ({ setUser, setTag }).
// Pure w.r.t. the SDK — the scope is injected so it is unit-testable.
export function applySentryContext(req, scope) {
  const { user, tags } = buildSentryContext(req);
  if (user) scope.setUser(user);
  for (const [k, v] of Object.entries(tags)) scope.setTag(k, v);
}

// Error-path context: runs after per-route auth has populated req.user, so the
// captured error carries the tenant. Enriches the current request scope, then
// hands the error to Sentry's error handler. Never throws.
export function sentryErrorContextMiddleware(err, req, res, next) {
  try {
    if (sentryEnabled()) applySentryContext(req, Sentry.getCurrentScope());
  } catch { /* observability must never break error handling */ }
  next(err);
}

export function attachSentryErrorHandler(app) {
  if (sentryEnabled()) Sentry.setupExpressErrorHandler(app);
}
