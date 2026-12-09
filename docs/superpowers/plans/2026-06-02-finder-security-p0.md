# Finder Security Hardening — P0 (Launch Blockers) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use `- [ ]`.
> **STATUS: ready, NOT started.** This is the P0 (launch-blocking) subset. P1 (timing-safe secrets, JWT, CORS/CSP, prompt-injection PI-1/2, guardrails GR-1..4, age-gate) and P2 (encryption-at-rest, dep audit, breach runbook) are separate plans.
> Do not disturb the running scrapers; none of this touches that data.

**Goal:** Make the public Finder launch-safe: DPDP consent + data-rights + retention, LLM payload minimization, a real cost-amplification cap, response-internal stripping, login-gated ranking contributions, and HTTP access logging.

**Architecture:** Backend-first (brain + Node — testable in isolation), then the login gate (brain verify + PWA OAuth), then the consent UI (PWA). The **global LLM cost-cap (Redis) is the real DoS wall** (IP-independent); per-IP limits are a cheap first filter. Ranking contributions (vibe-tag/review/feedback) require OAuth; consumption stays anonymous.

**Tech Stack:** Python 3.10 · FastAPI · Motor · pytest (brain) · Node · Express · express-rate-limit · Redis · morgan · jest/vitest (server) · React · Vite · Supabase Auth (PWA).

**Spec:** `docs/superpowers/specs/2026-06-02-finder-security-hardening-design.md`.

## Conventions
- `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`.
- Brain `sling-agentic-module/` · Node `server/` · PWA `finder-pwa/`. Branch `feat/restaurant-finder-v0`. Commit per task.

## File structure
- **Brain:** `src/models/finder.py` (input caps, response shapes), `src/routes/finder.py` (response strip, rights endpoints, feedback auth), `src/services/finder/cost_guard.py` (new — daily token cap), `src/services/finder/llm_payload.py` (new — payload minimizer), `src/services/finder/restaurant_detail.py` (whitelist), `src/services/finder/data_rights.py` (new — export/delete), `src/services/finder/auth_verify.py` (new — Supabase JWT verify). Supabase: a purge migration.
- **Node:** `server/src/app.js` (per-endpoint limits, morgan w/ redaction, cost-cap header passthrough).
- **PWA:** `finder-pwa/src/lib/consent.js` (new), `finder-pwa/src/routes/ConsentRoute.jsx` + `PrivacyRoute.jsx` + `TermsRoute.jsx` (new), `finder-pwa/src/components/finder/SettingsPanel.jsx`, `finder-pwa/src/lib/track.js` (gate), `useGeoCity.js` (gate), `useFinderAPI.js` (auth header), `LoginPrompt.jsx`/`useFinderAuth.js` (wire OAuth), `App.jsx` (routes + consent guard).

---

## PHASE A — Brain: DoS + exposure (backend, no UI dependency)

### Task A1: Input caps (rawQuery max_length, trending limit)
**Files:** Modify `sling-agentic-module/src/models/finder.py`; Test `tests/test_input_caps.py`.

- [ ] **Step 1 (failing test):**
```python
import pytest
from pydantic import ValidationError
from src.models.finder import RecommendRequest


def test_rawquery_max_length():
    RecommendRequest(rawQuery="a" * 200)            # ok at 200
    with pytest.raises(ValidationError):
        RecommendRequest(rawQuery="a" * 201)         # 201 rejected
```
- [ ] **Step 2:** Run → FAIL (no max).
- [ ] **Step 3:** In `models/finder.py`, change `rawQuery: str = Field(..., min_length=1)` → `Field(..., min_length=1, max_length=200)`. Find the trending limit (route handler in `routes/finder.py`) and clamp server-side: `limit = max(1, min(int(limit or 10), 50))`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(finder): cap rawQuery length + trending limit (DoS-1)`.

### Task A2: Global LLM cost-cap (Redis, degrade-to-rules)
**Files:** Create `sling-agentic-module/src/services/finder/cost_guard.py`; Test `tests/test_cost_guard.py`.

- [ ] **Step 1 (failing test):** (inject a fake counter so it's offline)
```python
from src.services.finder import cost_guard as cg


def test_budget_allows_then_blocks():
    store = {"n": 0}
    inc = lambda k, by: store.__setitem__("n", store["n"] + by) or store["n"]
    g = cg.CostGuard(daily_token_budget=1000, _incr=inc, _get=lambda k: store["n"])
    assert g.allow() is True                  # under budget
    g.record(900)                              # spend 900
    assert g.allow() is True                   # still under
    g.record(200)                              # now 1100 > 1000
    assert g.allow() is False                  # over → block (caller degrades)
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `cost_guard.py`:
```python
import os
from datetime import datetime, timezone

DAILY = int(os.environ.get("FINDER_DAILY_LLM_TOKENS", "2000000"))   # generous, env-tunable


def _day_key() -> str:
    # caller passes timestamp in tests; prod uses a Redis key with daily expiry.
    return "finder:llm:tokens:" + datetime.now(timezone.utc).strftime("%Y%m%d")


class CostGuard:
    """IP-independent daily LLM token ceiling. Over budget → allow() False →
    caller degrades to the deterministic rules parser. Redis-backed in prod
    (shared across workers); _incr/_get injectable for tests."""
    def __init__(self, daily_token_budget=DAILY, _incr=None, _get=None, key=None):
        self.budget = daily_token_budget
        self._incr = _incr
        self._get = _get
        self._key = key or _day_key()

    def allow(self) -> bool:
        try:
            used = self._get(self._key) if self._get else _redis_get(self._key)
            return int(used or 0) < self.budget
        except Exception:
            return True   # fail-open on counter error (never break the app)

    def record(self, tokens: int) -> None:
        try:
            (self._incr or _redis_incr)(self._key, int(tokens))
        except Exception:
            pass


def _redis_client():
    import redis
    return redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://localhost:6379"))


def _redis_get(key):
    return _redis_client().get(key)


def _redis_incr(key, by):
    r = _redis_client()
    v = r.incrby(key, by)
    r.expire(key, 90000)   # ~25h, so the daily key self-expires
    return v
```
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Wire into `understand()`** (`query_understanding.py`): before the LLM call, `if not _cost_guard.allow(): return _parse_rules(raw)`; after a successful call, `_cost_guard.record(resp.usage.input_tokens + resp.usage.output_tokens)`. (Module-level `_cost_guard = CostGuard()`.) Same guard in the concierge loop — when blocked, emit a "high demand — simplified mode" status + use the rules path / skip tool LLM. Run `PYTEST tests/ -k "cost or understand"`.
- [ ] **Step 6:** Commit `feat(finder): global LLM cost-cap with degrade-to-rules (DoS-1)`.

### Task A3: Strip response internals
**Files:** Modify `sling-agentic-module/src/models/finder.py` (or the route serializer) + `src/services/finder/concierge.py`; Test `tests/test_response_strip.py`.

- [ ] **Step 1 (failing test):**
```python
from fastapi.testclient import TestClient
# (reuse a recommend test fixture / mock recommend_svc to return a full response)
def test_recommend_response_has_no_internals(client_with_mocked_recommend):
    body = client_with_mocked_recommend.post("/finder/recommend",
        headers={"X-Finder-Device-Id": "d1"}, json={"rawQuery": "biryani in bandra"}).json()
    assert "query_struct" not in body
    assert "near_miss" not in body
    assert "relaxed" not in body
    for r in [body.get("pick")] + body.get("backups", []):
        assert "_score" not in (r or {})
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Make `query_struct`, `near_miss`, `relaxed` NOT serialized to the client. Cleanest: build a `PublicRecommendResponse` (pick, backups, why, confidence, recId, no_match, alternatives — NO query_struct/near_miss/relaxed) and return that from the route, OR mark those fields `exclude=True`/drop them in the handler before returning. Ensure `RestaurantOut` carries no `_score`. In `concierge.py`, change the status event from `{"state":"thinking","model":model_id}` → `{"state":"thinking"}` (drop model name).
- [ ] **Step 4:** Run → PASS + the PWA doesn't consume these (audit-confirmed) so no client breakage.
- [ ] **Step 5:** Commit `feat(finder): strip response internals — query_struct/near_miss/relaxed/_score/model (EXPOSURE-1)`.

### Task A4: Restaurant-detail whitelist
**Files:** Modify `sling-agentic-module/src/services/finder/restaurant_detail.py`; Test `tests/test_restaurant_detail_whitelist.py`.

- [ ] **Step 1 (failing test):** feed a full doc through the detail serializer; assert the output contains only the whitelist (name, area, cuisines, rating, reviewCount, signatureDishes, whyLine, hours, bookingUrls, photoUrl, priceBand) and does NOT contain `sources`, `attributes.enrichment`, raw `geo`/`placeId`, internal scores.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Replace the blacklist `_public_doc()` with an explicit **whitelist** builder; compute `bookingUrls` server-side (reuse `_booking_urls`) without leaking `placeId`/raw coords in the response body.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(finder): restaurant-detail response whitelist (EXPOSURE-1)`.

---

## PHASE B — Node: rate-limits + access logging

### Task B1: Per-endpoint rate-limits (recommend/concierge) + SSE concurrency
**Files:** Modify `server/src/app.js`; Test `server/src/app.security.test.js` (or the repo's test pattern).

- [ ] **Step 1 (failing test):** assert separate limiters exist with the tighter maxes (recommend 10/min, concierge 5/min) and that `/finder/recommend`/`/finder/concierge` mount them. (If pure-unit testing the limiter config is awkward, test the exported config object.)
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** In `app.js`, add `recommendLimiter` (max `RATE_LIMIT_RECOMMEND_MAX||10`) and `conciergeLimiter` (max `RATE_LIMIT_CONCIERGE_MAX||5`), mounted on those exact paths BEFORE the general `finderLimiter`. Add a simple concurrent-SSE counter (per-IP map, cap 3) on the concierge path; reject the 4th with 429. Keep the global `finderLimiter` for the rest. **Document in a comment that these are a first filter; the brain cost-cap is the real wall.**
- [ ] **Step 4:** Run → PASS; boot server, confirm no startup error.
- [ ] **Step 5:** Commit `feat(server): tighter per-endpoint finder limits + SSE concurrency cap (DoS-1)`.

### Task B2: HTTP access logging with secret/PII redaction
**Files:** Modify `server/src/app.js` (+ add `morgan` if absent); Test `server/src/log_redact.test.js`.

- [ ] **Step 1 (failing test):** a `redactPath(url)` helper — assert it masks the Dyno token-in-path (`/webhooks/aggregator/dyno/<token>/...` → `/dyno/***/...`) and that a custom morgan token never logs request bodies / Authorization.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Add `morgan` with a custom format logging method, redacted path, status, IP, latency — skip `/health*`; never log bodies/Authorization/query text. Implement `redactPath` (regex-mask the dyno token + any `?...` query string). Mount near the top of `app.js`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(server): HTTP access logging with secret/PII redaction (OBS-1)`.

---

## PHASE C — Brain: DPDP backend (payload minimization, rights, retention)

### Task C1: LLM payload minimization
**Files:** Create `sling-agentic-module/src/services/finder/llm_payload.py`; modify the concierge call path; Test `tests/test_llm_payload.py`.

- [ ] **Step 1 (failing test):**
```python
from src.services.finder.llm_payload import strip_pii_for_llm


def test_strips_identity_and_location():
    safe = strip_pii_for_llm({"text": "romantic dinner", "deviceId": "d1",
                              "lat": 19.06, "lng": 72.83, "sessionId": "s1"})
    assert safe == {"text": "romantic dinner"}     # only the text survives


def test_passthrough_text_only():
    assert strip_pii_for_llm("just a string") == {"text": "just a string"}
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `strip_pii_for_llm(payload)` returning `{"text": ...}` only — drop deviceId/lat/lng/sessionId/any identity. Audit the concierge: it currently may pass `context` (with lat/lng) into the model — ensure the model only ever receives message text + the restaurant DATA from tools, never the raw user location/identity. (`understand(raw)` already passes text only — add a regression test asserting that.)
- [ ] **Step 4:** Run → PASS + an integration assertion that no `messages.create(...)` in the finder path receives lat/lng/deviceId.
- [ ] **Step 5:** Commit `feat(finder): LLM payload minimization — text only, no identity/location (DPDP-2)`.

### Task C2: Data-rights — export + delete (device-scoped)
**Files:** Create `sling-agentic-module/src/services/finder/data_rights.py`; modify `src/routes/finder.py`; Test `tests/test_data_rights.py`.

- [ ] **Step 1 (failing test):** mock the Supabase client + Mongo; `export_device_data(device_id)` returns a dict of all rows tied to the device across `finder_users`, `finder_feedback_events`, `finder_events`, `finder_recommendation_log`; `delete_device_data(device_id)` issues deletes on each + Mongo `finder_sessions`/`finder_groups` for that device, returns counts; both are idempotent.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `data_rights.py` (`export_device_data`, `delete_device_data`) using the existing Supabase client helper + `_db()`. Add routes `POST /finder/me/export` and `POST /finder/me/delete` (require `X-Finder-Device-Id`; operate on that device only).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(finder): data-subject export + delete, device-scoped (DPDP-3)`.

### Task C3: Retention purge job (real DELETE, 90 days)
**Files:** Create `sling-agentic-module/supabase/migrations/00020_finder_retention_purge.sql`; (optional) a fallback script `scripts/purge_finder_pii.py`; Test `tests/test_purge_script.py` (if a script path).

- [ ] **Step 1 (failing test):** if implementing the Python fallback: `purge_older_than(coll_rows, days=90, now=...)` returns the rows to delete (>90d) and not the recent ones. (SQL migration tested by inspection + a seeded-row manual check.)
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Write the migration: a pg_cron schedule (daily) that `DELETE FROM finder_events / finder_feedback_events / finder_recommendation_log WHERE created_at < now() - interval '90 days'`. Guard with a comment: if pg_cron isn't enabled, run `scripts/purge_finder_pii.py` from an external scheduler. Implement that script (idempotent, logs counts).
- [ ] **Step 4:** Run → PASS; (deploy step) seed a >90d row, run the purge, confirm it's gone.
- [ ] **Step 5:** Commit `feat(finder): 90-day PII retention purge (real DELETE) (DPDP-3)`.

---

## PHASE D — CONTRIB-1: login-gate ranking contributions

### Task D1: Brain — verify Supabase auth on feedback
**Files:** Create `sling-agentic-module/src/services/finder/auth_verify.py`; modify `src/routes/finder.py` (`/feedback`); Test `tests/test_feedback_auth.py`.

- [ ] **Step 1 (failing test):**
```python
def test_feedback_requires_auth(client):
    # no Authorization → 401
    r = client.post("/finder/feedback", headers={"X-Finder-Device-Id": "d1"},
                    json={"restaurantId": "x", "type": "tag", "vibeTag": "cozy"})
    assert r.status_code == 401
```
and a valid-token test (mock `verify_supabase_jwt` to return a user id) → 200 + attributed to the user.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `auth_verify.py` `verify_supabase_jwt(token) -> user_id|None` (HS256 verify with `SUPABASE_JWT_SECRET`, check exp/aud). In `/finder/feedback`, require `Authorization: Bearer <token>` → 401 if missing/invalid; pass the verified `user_id` to `feedback_svc` and store it on the feedback row (`user_id`), so first-party-lift counts authenticated users only.
- [ ] **Step 4:** Run → PASS. Confirm `/recommend`, `/concierge`, `/trending`, `/restaurant`, group endpoints are UNCHANGED (still anonymous).
- [ ] **Step 5:** Commit `feat(finder): require login for feedback/vibe-tag (CONTRIB-1)`.

### Task D2: PWA — wire OAuth + send auth header + gate the tag/review UI
**Files:** Modify `finder-pwa/src/hooks/useFinderAuth.js`, `components/finder/LoginPrompt.jsx`, `hooks/useFinderAPI.js`, the vibe-tag/feedback component.

- [ ] **Step 1:** Wire `useFinderAuth` to real Supabase Auth (`signInWithOAuth({provider:'google'|'apple'})`); `AuthCallback` exchanges the code → session. Replace the "coming soon" pill in `LoginPrompt` with the real buttons.
- [ ] **Step 2:** In `useFinderAPI`, attach `Authorization: Bearer <supabase access_token>` when a session exists. The vibe-tag / "I went here" / review actions: if no session → show `LoginPrompt` ("sign in to rate this place"); if session → POST with the auth header.
- [ ] **Step 3:** Manual check (dev): anonymous tap on vibe-tag → login prompt; after Google login → tag succeeds (200); browsing/search/concierge unaffected.
- [ ] **Step 4:** Commit `feat(finder-pwa): OAuth wiring + login-gated vibe-tag/review (CONTRIB-1)`.

---

## PHASE E — DPDP-1: consent UI (PWA)

### Task E1: Consent storage + gating helpers
**Files:** Create `finder-pwa/src/lib/consent.js`; Test `finder-pwa/src/lib/consent.test.js`.

- [ ] **Step 1 (failing test):** `getConsent()`/`setConsent({ai, location, analytics})`/`hasConsent('analytics')`; default = none; versioned (`CONSENT_VERSION`), so a version bump invalidates old consent.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `consent.js` (localStorage `finder_consent` = `{version, ai, location, analytics, ts}`). `hasConsent(key)` false until set.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(finder-pwa): consent storage + helpers (DPDP-1)`.

### Task E2: Gate tracking + geolocation on consent
**Files:** Modify `finder-pwa/src/lib/track.js`, `finder-pwa/src/hooks/useGeoCity.js`.

- [ ] **Step 1 (failing test):** `track()` is a no-op when `hasConsent('analytics')` is false (assert nothing buffered); geolocation request is skipped when `hasConsent('location')` is false.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** At the top of `track()`: `if (!hasConsent('analytics')) return;`. In `useGeoCity` (and any `navigator.geolocation` call): `if (!hasConsent('location')) return null;`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(finder-pwa): gate analytics + geolocation behind consent (DPDP-1)`.

### Task E3: First-run consent screen + Privacy/Terms pages + Settings
**Files:** Create `finder-pwa/src/routes/ConsentRoute.jsx`, `PrivacyRoute.jsx`, `TermsRoute.jsx`, `components/finder/SettingsPanel.jsx`; modify `App.jsx`.

- [ ] **Step 1:** `App.jsx`: on load, if no consent yet → render `<ConsentRoute>` (blocking) before the app. Add routes `/privacy`, `/terms`, and a Settings entry.
- [ ] **Step 2:** `ConsentRoute` — itemized, industry-standard consent: **AI search** ("we send your search text — not your identity or location — to trusted third-party AI providers to understand it"; required to use AI features), **Location** (optional), **Analytics** (optional), with Accept + links to `/privacy` + `/terms`. **No LLM brand names here.** On accept → `setConsent(...)` → enter app.
- [ ] **Step 3:** `PrivacyRoute` + `TermsRoute` — static content: data collected, purposes, **sub-processors named with flexibility wording** ("AI providers including such as Anthropic, OpenAI; MongoDB Atlas; Supabase; Google Maps source data"), **cross-border notice**, 90-day retention, rights (link to Settings export/delete) + grievance email, 13+ note. **(Copy needs a lawyer's pass before launch — flagged.)**
- [ ] **Step 4:** `SettingsPanel` — the three consent toggles (withdraw = stop processing) + "Download my data" (`/finder/me/export`) + "Delete my data" (`/finder/me/delete`, with confirm).
- [ ] **Step 5:** Manual check (dev): fresh browser → consent screen blocks the app; decline analytics → no `/finder/events`; decline location → no geo prompt; Settings export/delete call the endpoints.
- [ ] **Step 6:** Commit `feat(finder-pwa): first-run consent + privacy/terms + settings rights (DPDP-1)`.

---

## Final: P0 verification (after all tasks)
- **Brain:** `PYTEST tests/ -k "input_caps or cost_guard or response_strip or whitelist or llm_payload or data_rights or feedback_auth or purge"` green; full finder suite no new failures.
- **Node:** rate-limit + redaction tests green; server boots; access log shows redacted paths.
- **PWA:** consent test green; manual end-to-end: fresh browser blocked on consent → decline analytics/location respected → anonymous browse/search/concierge/group works → vibe-tag requires login → export/delete work.
- **Acceptance scenarios from the spec:** IP-bounce simulation → global cost-cap holds + degrades to rules (HTTP 200); anonymous `/finder/feedback` → 401; `/recommend` response has no internals; `/restaurant/{slug}` whitelist only; `/me/delete` purges across stores; consent gates tracking+geo; LLM payload carries no identity/location.

## Self-review notes
- **`SUPABASE_JWT_SECRET`** must be present for D1's JWT verify — confirm it's in the brain env (Supabase project JWT secret); document in `.env.example`.
- **Cost-cap default** (`FINDER_DAILY_LLM_TOKENS`) set generous + env-tunable so it never throttles real launch traffic — tune from access-log/spend data post-launch.
- **Response-strip (A3)**: confirm the PWA truly doesn't read `near_miss`/`relaxed`/`query_struct` (audit said unconsumed) before removing — grep the PWA once at execution time.
- **OAuth (D2)**: requires the Supabase Auth project configured with Google/Apple providers + redirect URLs — an infra/config step, flagged.
- **pg_cron (C3)**: verify enabled in the Supabase project at deploy; else the external script + scheduler is the fallback — don't assume.
- This plan is **P0 only**. Schedule P1 (prompt-injection PI-1/2, guardrails GR-1..4, timing-safe secrets, JWT, CORS/CSP, age-gate, Dyno-token-to-header, owner-tool regex) as the next plan once P0 lands.
