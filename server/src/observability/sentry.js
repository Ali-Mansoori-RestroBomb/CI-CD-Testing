// Sentry wiring for the API server. Env-gated: with SENTRY_DSN unset, initSentry()
// is a complete no-op. The pure helpers (sentryEnabled / buildSentryContext) are the
// unit-tested seam — tests never touch the SDK or the network.
import * as Sentry from '@sentry/node';

export function sentryEnabled() {
  return typeof process.env.SENTRY_DSN === 'string' && process.env.SENTRY_DSN.trim() !== '';
}

let _initialized = false;

export function initSentry() {
  if (_initialized || !sentryEnabled()) return false;
  try {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
      release: process.env.SENTRY_RELEASE || undefined,
      tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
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

// Applies context to the current per-request Sentry scope. Never throws.
export function sentryContextMiddleware(req, res, next) {
  try {
    if (sentryEnabled()) {
      const { user, tags } = buildSentryContext(req);
      const scope = Sentry.getCurrentScope();
      if (user) scope.setUser(user);
      for (const [k, v] of Object.entries(tags)) scope.setTag(k, v);
    }
  } catch { /* observability must never break a request */ }
  next();
}

export function attachSentryErrorHandler(app) {
  if (sentryEnabled()) Sentry.setupExpressErrorHandler(app);
}
