# Sentry Error Monitoring (All Apps) — Design

**Date:** 2026-07-10
**Status:** Design (approved for planning)
**Author:** Sahil + Claude

## Problem

There is **no error monitoring anywhere** in the platform. Backend exceptions,
brain (LangGraph/LLM) crashes that surface only as 503s, and frontend white-screens
that owners/diners/riders hit in the field all vanish silently — we learn about them
only when a user reports them, without a stack trace. We need centralized exception
capture across every app.

## Goal & Non-Goals

**Goal:** Wire Sentry into all five apps for exception capture + light performance
tracing, **env-gated so that a missing DSN is a complete no-op** — safe to merge and
deploy immediately, activated later by dropping DSNs into prod env.

**Apps:** server (Node/Express + Socket.IO), brain (Python/FastAPI), client dashboard,
customer PWA, fleet PWA.

**Non-goals (YAGNI, pass 1):**
- No session replay.
- No source-map upload CI wiring (optional follow-up; errors work without it, just
  with minified frontend stacks).
- No custom performance instrumentation beyond the SDKs' auto-tracing.

## Architecture

**Shared principle:** each app reads its DSN from env. **DSN unset → `Sentry.init`
is skipped entirely → zero overhead, no network, full no-op.** All sample rates are
env-tunable. Errors captured at 100%; `tracesSampleRate` default `0.1`; no replay.

Per-app **separate DSN / Sentry project** so an error is attributable to the exact
surface it came from.

### Server (Node/Express) — `@sentry/node` v8

- New module `server/src/observability/sentry.js` exporting `initSentry()`.
- Imported and called **first** in `server.js`, before Express/other imports that
  should be instrumented (v8 requires init before the app is built).
- `Sentry.setupExpressErrorHandler(app)` registered **after** all routes,
  before the existing global error handler.
- Capture `unhandledRejection` / `uncaughtException`.
- A light middleware attaches context (`restaurantId`, `userId`, `role`) to the
  Sentry scope from `req.user` when present — so backend errors carry the tenant.
- Env: `SENTRY_DSN`, `SENTRY_ENVIRONMENT` (falls back to `NODE_ENV`),
  `SENTRY_TRACES_SAMPLE_RATE` (default `0.1`), `SENTRY_RELEASE` (optional, git SHA
  or package version).

### Brain (Python/FastAPI) — `sentry-sdk[fastapi]`

- `sentry_sdk.init()` at the top of `sling-agentic-module/src/app.py` startup,
  guarded by `if settings.sentry_dsn:` (read via pydantic-settings, matching the
  brain's existing config pattern — NOT `os.environ`).
- `FastApiIntegration` (auto) captures unhandled 500s with tracebacks.
- Env (in `.env`): `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`.
- Add `sentry_dsn`, `sentry_environment`, `sentry_traces_sample_rate` to
  `src/config/settings.py`.

### Frontends (client, customer-pwa, fleet-pwa) — `@sentry/react`

For each app:
- `initSentry()` in a small `src/observability/sentry.js`, called in `main.jsx`
  before render, guarded by `import.meta.env.VITE_SENTRY_DSN`.
- Wrap the app root in `Sentry.ErrorBoundary` (fallback UI = existing error screen
  or a minimal message) so React render crashes are captured, not just swallowed.
- `browserTracingIntegration()` at the env sample rate; **no replay integration**.
- Env: `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VITE_SENTRY_TRACES_SAMPLE_RATE`.

### Environment & config

- Every app's `.env.example` updated with its Sentry vars (empty by default).
- DSNs never hardcoded; real values live only in prod env / local `.env`.
- Because the client build runs on this Mac hit a known rollup-arch issue, the FE
  wiring must not add build-time steps that break the existing build (no source-map
  upload plugin in pass 1 — that keeps `vite build` unchanged).

## Error Handling

- `initSentry()` in every app is a no-op when DSN is absent — the apps run identically
  with or without Sentry configured.
- Sentry init itself is wrapped so a misconfigured DSN logs a warning and the app
  still boots (Sentry must never take down the service).

## Testing

- Server: unit test that `initSentry()` is a no-op (no throw, no init) when
  `SENTRY_DSN` is unset, and that the context middleware sets scope tags when a DSN
  is present (mock `@sentry/node`). Verify the existing global error handler still
  runs after `setupExpressErrorHandler`.
- Brain: assert init is skipped when `settings.sentry_dsn` is falsy.
- Frontends: assert `initSentry()` short-circuits without a DSN; smoke that
  `ErrorBoundary` wraps the tree (render test).
- Manual activation check (documented, not automated): set a real DSN in a scratch
  env, throw a test error via a temporary route/button, confirm it lands in Sentry.

## Rollout

- Merge dormant (no DSNs) — zero behavior change in prod.
- Activate per app by creating the Sentry project and setting its DSN in prod env,
  independently and incrementally (server first is recommended).
- Sample rates tunable live via env without a redeploy of code.

## Open Questions

- Source-map upload for readable frontend stacks: deferred to a follow-up (needs a
  Sentry auth token + CI step). Errors still capture without it.
```
