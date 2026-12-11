# Sentry Error Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire Sentry error monitoring + light performance tracing into all five apps (server, brain, client dashboard, customer PWA, fleet PWA), env-gated so a missing DSN is a complete no-op.

**Architecture:** Each app has a tiny observability module that reads its DSN from env and calls the SDK's `init` only when a DSN is present. A pure, injectable seam (`sentryEnabled()` / `buildSentryContext()` / `sentryOptions()`) carries the logic that gets unit-tested, so tests never mock the Sentry SDK or hit the network. Errors captured at 100%; `tracesSampleRate` default `0.1`; no session replay.

**Tech Stack:** `@sentry/node` v9 (server), `sentry-sdk[fastapi]` (brain, Python), `@sentry/react` v9 (client / customer-pwa / fleet-pwa). Node 22, ES modules, Vite frontends, FastAPI + pydantic-settings brain.

## Global Constraints

- **Env-gated, no-op default:** with the DSN env var unset, `init` MUST be skipped entirely — zero overhead, no network. Every app runs identically with or without Sentry.
- **DSN never hardcoded.** Real DSNs live only in `.env` / prod env. `.env.example` gets the key with an empty value.
- **Init must never crash the app.** A malformed DSN logs a warning and the app still boots.
- **Sample rates env-tunable:** `SENTRY_TRACES_SAMPLE_RATE` (server/brain), `VITE_SENTRY_TRACES_SAMPLE_RATE` (frontends), default `0.1`. Errors always 100%. No replay integration in pass 1.
- **Environment tag:** `SENTRY_ENVIRONMENT` (falls back to `NODE_ENV`) on server/brain; `VITE_SENTRY_ENVIRONMENT` (falls back to `import.meta.env.MODE`) on frontends.
- **Per-app separate DSN** (distinct Sentry projects) so an error is attributable to the exact surface.
- **No build-step changes on frontends** (no source-map upload plugin in pass 1) — the existing `vite build` must remain untouched. Server-side wiring is proven first, then the four remaining apps.
- ES modules throughout the server (`import`/`export`). Server tests use `node --test`.

---

### Task 1: Server (Node/Express) error capture

**Files:**
- Create: `server/src/observability/sentry.js` (init + pure context seam + error-handler + context middleware)
- Create: `server/src/observability/sentry.test.js` (node:test)
- Modify: `server/server.js:1` (import the instrument side-effect FIRST)
- Modify: `server/src/app.js` (mount context middleware before routes; attach Sentry error handler before the global handler at `:334`)
- Modify: `server/.env.example` (add Sentry vars)
- Modify: `server/package.json` (add `@sentry/node`)

**Interfaces:**
- Produces:
  - `sentryEnabled(): boolean` — true iff `process.env.SENTRY_DSN` is a non-empty string.
  - `initSentry(): boolean` — calls `Sentry.init(...)` when enabled, returns whether it initialized. Safe to call once at process start. Wrapped so a bad DSN warns and returns `false`.
  - `buildSentryContext(req): { user: {id,role}|null, tags: {restaurantId?:string} }` — pure; derives Sentry user/tags from `req.user`.
  - `sentryContextMiddleware(req, res, next)` — applies `buildSentryContext(req)` onto the current Sentry scope; always calls `next()`, never throws.
  - `attachSentryErrorHandler(app)` — registers `Sentry.setupExpressErrorHandler(app)` only when enabled.

- [ ] **Step 1: Install the SDK**

Run:
```bash
cd server && npm install @sentry/node@^9
```
Expected: `@sentry/node` added to `dependencies` in `server/package.json`, no errors.

- [ ] **Step 2: Write the failing test**

Create `server/src/observability/sentry.test.js`:
```js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sentryEnabled, buildSentryContext } from './sentry.js';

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
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run:
```bash
cd server && node --test src/observability/sentry.test.js
```
Expected: FAIL — `Cannot find module './sentry.js'`.

- [ ] **Step 4: Write the implementation**

Create `server/src/observability/sentry.js`:
```js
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
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
cd server && node --test src/observability/sentry.test.js
```
Expected: PASS — 5 tests pass.

- [ ] **Step 6: Initialize Sentry first in the process entry**

In `server/server.js`, make the FIRST line (above the existing `import path from 'path';`) initialize Sentry after env load. Because ESM hoists imports, use a dedicated side-effect import that loads env then inits. Add at the very top of `server/server.js`:
```js
import './src/observability/instrument.js';
```
Then create `server/src/observability/instrument.js`:
```js
// Loaded first (side-effect) so Sentry initializes before the app builds.
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../.env') });
import { initSentry } from './sentry.js';
initSentry();
```

- [ ] **Step 7: Mount the context middleware and error handler in app.js**

In `server/src/app.js`, add to the import block near the other local imports (after line ~10):
```js
import { sentryContextMiddleware, attachSentryErrorHandler } from './observability/sentry.js';
```
Mount the context middleware once, right after `cookieParser()` / `express.json()` are set up and before the route mounts (search for the first `app.use('/api/v1'` route mount and add this line just above it):
```js
app.use(sentryContextMiddleware);
```
Then, in the final region (currently `server/src/app.js:330-344`), insert the Sentry error handler AFTER the 404 handler and BEFORE the existing `app.use((err, req, res, next) => {...})`:
```js
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

attachSentryErrorHandler(app); // captures errors before the JSON error handler responds

app.use((err, req, res, next) => {
  console.error(err);
  // ...existing handler unchanged...
```

- [ ] **Step 8: Update `.env.example`**

Add to `server/.env.example`:
```
# Sentry error monitoring (leave DSN empty to disable — no-op when unset)
SENTRY_DSN=
SENTRY_ENVIRONMENT=
SENTRY_TRACES_SAMPLE_RATE=0.1
SENTRY_RELEASE=
```

- [ ] **Step 9: Verify the server boots with Sentry disabled (no-op path)**

Run:
```bash
cd server && SENTRY_DSN= node --check server.js && node -e "import('./src/observability/sentry.js').then(m => { console.log('enabled(no dsn):', m.sentryEnabled()); })"
```
Expected: `node --check` prints nothing (syntax OK); the eval prints `enabled(no dsn): false`.

- [ ] **Step 10: Commit**

```bash
git add server/src/observability/ server/server.js server/src/app.js server/.env.example server/package.json server/package-lock.json
git commit -m "feat(observability): env-gated Sentry error capture on the API server

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Brain (Python/FastAPI) error capture

**Files:**
- Modify: `sling-agentic-module/src/config/settings.py` (add sentry settings)
- Modify: `sling-agentic-module/src/app.py` (init sentry_sdk in the lifespan startup, guarded)
- Modify: `sling-agentic-module/requirements.txt` (add `sentry-sdk[fastapi]`)
- Modify: `sling-agentic-module/.env.example` (add Sentry vars)
- Create: `sling-agentic-module/tests/test_sentry_init.py`

**Interfaces:**
- Consumes: `settings.sentry_dsn`, `settings.sentry_environment`, `settings.sentry_traces_sample_rate` from the pydantic Settings object.
- Produces: `init_sentry() -> bool` in `sling-agentic-module/src/observability.py` — inits `sentry_sdk` only when `settings.sentry_dsn` is truthy; returns whether it initialized.

- [ ] **Step 1: Add settings fields**

In `sling-agentic-module/src/config/settings.py`, add these fields inside the `Settings` class (near the other feature-flag fields):
```python
    # Sentry error monitoring — leave sentry_dsn empty to disable (no-op).
    sentry_dsn: str = ""
    sentry_environment: str = ""
    sentry_traces_sample_rate: float = 0.1
```

- [ ] **Step 2: Write the failing test**

Create `sling-agentic-module/tests/test_sentry_init.py`:
```python
from src.observability import init_sentry


def test_init_sentry_noop_without_dsn(monkeypatch):
    from src.config import settings as settings_mod
    monkeypatch.setattr(settings_mod.settings, "sentry_dsn", "", raising=False)
    assert init_sentry() is False


def test_init_sentry_enabled_with_dsn(monkeypatch):
    from src.config import settings as settings_mod
    monkeypatch.setattr(
        settings_mod.settings, "sentry_dsn",
        "https://examplePublicKey@o0.ingest.sentry.io/0", raising=False,
    )
    monkeypatch.setattr(settings_mod.settings, "sentry_traces_sample_rate", 0.1, raising=False)
    assert init_sentry() is True
```

- [ ] **Step 3: Run the test to verify it fails**

Run:
```bash
cd sling-agentic-module && source .venv/bin/activate && python -m pytest tests/test_sentry_init.py -q
```
Expected: FAIL — `ModuleNotFoundError: No module named 'src.observability'` (and/or `sentry_sdk`).

- [ ] **Step 4: Install the SDK + write the implementation**

Run:
```bash
cd sling-agentic-module && source .venv/bin/activate && pip install "sentry-sdk[fastapi]" && pip freeze | grep -i sentry >> requirements.txt
```
Create `sling-agentic-module/src/observability.py`:
```python
"""Sentry wiring for the brain. Env-gated via settings.sentry_dsn: empty = no-op."""
from __future__ import annotations

import structlog

log = structlog.get_logger()

_initialized = False


def init_sentry() -> bool:
    """Init sentry_sdk only when a DSN is configured. Never raises."""
    global _initialized
    if _initialized:
        return True
    from src.config.settings import settings
    if not settings.sentry_dsn:
        return False
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.sentry_environment or "development",
            traces_sample_rate=settings.sentry_traces_sample_rate,
            integrations=[FastApiIntegration()],
        )
        _initialized = True
        return True
    except Exception as exc:  # observability must never take down the service
        log.warning("sentry_init_failed", error=str(exc))
        return False
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
cd sling-agentic-module && source .venv/bin/activate && python -m pytest tests/test_sentry_init.py -q
```
Expected: PASS — 2 passed.

- [ ] **Step 6: Call init at app startup**

In `sling-agentic-module/src/app.py`, inside the `lifespan` startup (right after `from src.config.settings import settings`), add:
```python
    from src.observability import init_sentry
    init_sentry()
```

- [ ] **Step 7: Update `.env.example`**

Add to `sling-agentic-module/.env.example`:
```
# Sentry error monitoring (empty DSN disables it — no-op)
SENTRY_DSN=
SENTRY_ENVIRONMENT=
SENTRY_TRACES_SAMPLE_RATE=0.1
```

- [ ] **Step 8: Verify import + no-op boot**

Run:
```bash
cd sling-agentic-module && source .venv/bin/activate && python -c "from src.observability import init_sentry; print('enabled(no dsn):', init_sentry())"
```
Expected: prints `enabled(no dsn): False`.

- [ ] **Step 9: Commit**

```bash
git add sling-agentic-module/src/observability.py sling-agentic-module/src/config/settings.py sling-agentic-module/src/app.py sling-agentic-module/requirements.txt sling-agentic-module/.env.example sling-agentic-module/tests/test_sentry_init.py
git commit -m "feat(observability): env-gated Sentry error capture on the brain

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Client dashboard (React) error capture

**Files:**
- Create: `client/src/observability/sentry.js` (pure options seam + init + ErrorBoundary re-export)
- Create: `client/src/observability/sentry.test.js` (vitest)
- Modify: `client/src/main.jsx` (init before render; wrap `<App/>` in `<SentryErrorBoundary>`)
- Modify: `client/.env.example` (add Sentry vars)
- Modify: `client/package.json` (add `@sentry/react`)

**Interfaces:**
- Produces:
  - `sentryOptions(env): object|null` — pure; returns the `Sentry.init` options object when `env.VITE_SENTRY_DSN` is non-empty, else `null`.
  - `initSentry(): boolean` — calls `Sentry.init(sentryOptions(import.meta.env))` when non-null; returns whether it initialized.
  - `SentryErrorBoundary` — `Sentry.ErrorBoundary` re-export for wrapping the app root.

- [ ] **Step 1: Install the SDK**

Run:
```bash
cd client && npm install @sentry/react@^9
```
Expected: `@sentry/react` added to `client/package.json` dependencies.

- [ ] **Step 2: Write the failing test**

Create `client/src/observability/sentry.test.js`:
```js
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
```

- [ ] **Step 3: Run the test to verify it fails**

Run (this Mac needs nvm node 22 x64 for the client vitest toolchain):
```bash
cd client && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: FAIL — cannot resolve `./sentry.js`.

- [ ] **Step 4: Write the implementation**

Create `client/src/observability/sentry.js`:
```js
// Env-gated Sentry for the dashboard. No VITE_SENTRY_DSN => initSentry() is a no-op.
// sentryOptions() is the pure, unit-tested seam.
import * as Sentry from '@sentry/react';

export function sentryOptions(env) {
  const dsn = env?.VITE_SENTRY_DSN;
  if (!dsn || String(dsn).trim() === '') return null;
  return {
    dsn,
    environment: env.VITE_SENTRY_ENVIRONMENT || env.MODE || 'development',
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: Number(env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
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
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
cd client && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: PASS — 4 tests pass.

- [ ] **Step 6: Init before render + wrap the app**

In `client/src/main.jsx`, add after the existing imports:
```js
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';

initSentry();
```
Change the render call to wrap `<App/>`:
```jsx
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
      <App />
    </SentryErrorBoundary>
  </React.StrictMode>
);
```

- [ ] **Step 7: Update `.env.example`**

Add to `client/.env.example`:
```
# Sentry error monitoring (empty DSN disables it — no-op)
VITE_SENTRY_DSN=
VITE_SENTRY_ENVIRONMENT=
VITE_SENTRY_TRACES_SAMPLE_RATE=0.1
```

- [ ] **Step 8: Commit**

```bash
git add client/src/observability/ client/src/main.jsx client/.env.example client/package.json client/package-lock.json
git commit -m "feat(observability): env-gated Sentry error boundary on the dashboard

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Customer PWA (React) error capture

**Files:**
- Create: `customer-pwa/src/observability/sentry.js`
- Create: `customer-pwa/src/observability/sentry.test.js`
- Modify: `customer-pwa/src/main.jsx` (init before render; wrap `<App/>`)
- Modify: `customer-pwa/.env.example`
- Modify: `customer-pwa/package.json` (add `@sentry/react`)

**Interfaces:**
- Produces: identical seam to Task 3 — `sentryOptions(env)`, `initSentry()`, `SentryErrorBoundary`.

- [ ] **Step 1: Install the SDK**

Run:
```bash
cd customer-pwa && npm install @sentry/react@^9
```
Expected: added to `customer-pwa/package.json`.

- [ ] **Step 2: Write the failing test**

Create `customer-pwa/src/observability/sentry.test.js`:
```js
import { describe, it, expect } from 'vitest';
import { sentryOptions } from './sentry.js';

describe('customer-pwa sentry options seam', () => {
  it('returns null when DSN unset', () => {
    expect(sentryOptions({ MODE: 'test' })).toBeNull();
  });
  it('builds options when DSN present', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'production' });
    expect(o.dsn).toBe('https://k@o0.ingest.sentry.io/0');
    expect(o.environment).toBe('production');
    expect(o.tracesSampleRate).toBe(0.1);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run:
```bash
cd customer-pwa && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: FAIL — cannot resolve `./sentry.js`. (If this app has no vitest configured, install dev dep first: `npm install -D vitest` and add `"test": "vitest"` — but check `customer-pwa/package.json` scripts before adding.)

- [ ] **Step 4: Write the implementation**

Create `customer-pwa/src/observability/sentry.js`:
```js
// Env-gated Sentry for the customer PWA. No VITE_SENTRY_DSN => initSentry() is a no-op.
import * as Sentry from '@sentry/react';

export function sentryOptions(env) {
  const dsn = env?.VITE_SENTRY_DSN;
  if (!dsn || String(dsn).trim() === '') return null;
  return {
    dsn,
    environment: env.VITE_SENTRY_ENVIRONMENT || env.MODE || 'development',
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: Number(env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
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
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
cd customer-pwa && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: PASS — 2 tests pass.

- [ ] **Step 6: Init before render + wrap the app**

In `customer-pwa/src/main.jsx`, add after the existing imports:
```js
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';

initSentry();
```
Wrap the render inside the existing `if (root) { ReactDOM.createRoot(root).render(...) }` block:
```jsx
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
        <App />
      </SentryErrorBoundary>
    </React.StrictMode>
  );
```

- [ ] **Step 7: Update `.env.example`**

Add to `customer-pwa/.env.example`:
```
# Sentry error monitoring (empty DSN disables it — no-op)
VITE_SENTRY_DSN=
VITE_SENTRY_ENVIRONMENT=
VITE_SENTRY_TRACES_SAMPLE_RATE=0.1
```

- [ ] **Step 8: Commit**

```bash
git add customer-pwa/src/observability/ customer-pwa/src/main.jsx customer-pwa/.env.example customer-pwa/package.json customer-pwa/package-lock.json
git commit -m "feat(observability): env-gated Sentry error boundary on the customer PWA

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Fleet PWA (React) error capture

**Files:**
- Create: `fleet-pwa/src/observability/sentry.js`
- Create: `fleet-pwa/src/observability/sentry.test.js`
- Modify: `fleet-pwa/src/main.jsx` (init before render; wrap `<App/>`)
- Modify: `fleet-pwa/.env.example`
- Modify: `fleet-pwa/package.json` (add `@sentry/react`)

**Interfaces:**
- Produces: identical seam to Task 3 — `sentryOptions(env)`, `initSentry()`, `SentryErrorBoundary`.

- [ ] **Step 1: Install the SDK**

Run:
```bash
cd fleet-pwa && npm install @sentry/react@^9
```
Expected: added to `fleet-pwa/package.json`.

- [ ] **Step 2: Write the failing test**

Create `fleet-pwa/src/observability/sentry.test.js`:
```js
import { describe, it, expect } from 'vitest';
import { sentryOptions } from './sentry.js';

describe('fleet-pwa sentry options seam', () => {
  it('returns null when DSN unset', () => {
    expect(sentryOptions({ MODE: 'test' })).toBeNull();
  });
  it('builds options when DSN present', () => {
    const o = sentryOptions({ VITE_SENTRY_DSN: 'https://k@o0.ingest.sentry.io/0', MODE: 'production' });
    expect(o.dsn).toBe('https://k@o0.ingest.sentry.io/0');
    expect(o.tracesSampleRate).toBe(0.1);
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run:
```bash
cd fleet-pwa && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: FAIL — cannot resolve `./sentry.js`. (If fleet-pwa has no vitest, check `fleet-pwa/package.json`; install `-D vitest` and add the `test` script only if absent.)

- [ ] **Step 4: Write the implementation**

Create `fleet-pwa/src/observability/sentry.js`:
```js
// Env-gated Sentry for the fleet (rider) PWA. No VITE_SENTRY_DSN => initSentry() is a no-op.
import * as Sentry from '@sentry/react';

export function sentryOptions(env) {
  const dsn = env?.VITE_SENTRY_DSN;
  if (!dsn || String(dsn).trim() === '') return null;
  return {
    dsn,
    environment: env.VITE_SENTRY_ENVIRONMENT || env.MODE || 'development',
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: Number(env.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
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
```

- [ ] **Step 5: Run the test to verify it passes**

Run:
```bash
cd fleet-pwa && source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npx vitest run src/observability/sentry.test.js
```
Expected: PASS — 2 tests pass.

- [ ] **Step 6: Init before render + wrap the app**

In `fleet-pwa/src/main.jsx`, add after the existing imports:
```js
import { initSentry, SentryErrorBoundary } from './observability/sentry.js';

initSentry();
```
Change the render call:
```jsx
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SentryErrorBoundary fallback={<div style={{ padding: 24 }}>Something went wrong. Please refresh.</div>}>
      <App />
    </SentryErrorBoundary>
  </React.StrictMode>
);
```

- [ ] **Step 7: Update `.env.example`**

Add to `fleet-pwa/.env.example`:
```
# Sentry error monitoring (empty DSN disables it — no-op)
VITE_SENTRY_DSN=
VITE_SENTRY_ENVIRONMENT=
VITE_SENTRY_TRACES_SAMPLE_RATE=0.1
```

- [ ] **Step 8: Commit**

```bash
git add fleet-pwa/src/observability/ fleet-pwa/src/main.jsx fleet-pwa/.env.example fleet-pwa/package.json fleet-pwa/package-lock.json
git commit -m "feat(observability): env-gated Sentry error boundary on the fleet PWA

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Post-implementation: manual activation check (documented, not automated)

Not a task — run once when you have a real DSN and want to confirm end-to-end:

1. Create a Sentry project (Node) → copy its DSN.
2. In `server/.env`, set `SENTRY_DSN=<dsn>` and `SENTRY_ENVIRONMENT=staging`.
3. Add a temporary throwaway route that throws, hit it, confirm the error appears in Sentry, then remove the route.
4. Repeat per app with its own DSN. Activate incrementally (server first).

## Notes / Gotchas for the implementer

- **Server init ordering:** `instrument.js` MUST be the first import in `server.js` so `Sentry.init` runs before the Express app is constructed (v9 auto-instrumentation relies on this). It loads `.env` itself (idempotent with the existing `dotenv.config` in `server.js`/`app.js`).
- **`@sentry/node` v9 requires Node ≥18.** This repo runs Node 22 — fine.
- **Client/PWA tests on this Mac:** the frontend vitest toolchain must run under **nvm node 22 (x64)**, not the default brew node — otherwise rollup-arch/jsdom env failures appear that are unrelated to this change (see the repo's known-env notes). The `nvm use 22` prefix is in every FE test command above.
- **No source-map upload** in pass 1 — frontend stacks will be minified until a follow-up adds a Sentry auth token + build step. Errors still capture.
- **Never** add a real DSN to `.env.example` or any committed file.
```
