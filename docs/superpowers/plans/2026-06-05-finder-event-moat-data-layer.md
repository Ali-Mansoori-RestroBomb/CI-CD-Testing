# Finder Event Moat — Phase 1 (Data Layer) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Finder intent joinable to behavior, aggregate both into moat assets (unmet-demand, merchant-proof, search-intel, conversion, active/returning/traffic), and serve them through token-gated brain endpoints + a Node superadmin proxy — so Phase 2's dashboard has real data to render.

**Architecture:** Add `device_id`/`session_id` to `finder_recommendation_log` (values already in scope server-side — no response/client change). Add parameterized Postgres functions (`finder_fn_*`) that aggregate `finder_events` ⋈ `finder_recommendation_log`. Mirror the existing `admin.py` `_safe()` pattern to expose them via `/finder/admin/*` (gated by `FINDER_ADMIN_TOKEN`), proxied by Node `superadmin.routes.js` (forwarding `x-finder-admin-token`) behind `requirePermission('finder_analytics')`.

**Tech Stack:** Supabase Postgres (SQL functions), Python FastAPI + `supabase-py` (`.rpc()`), pytest; Node Express + `brainClient`, `node --test`.

---

## File Structure

**Create:**
- `sling-agentic-module/supabase/migrations/00022_finder_reclog_join_keys.sql` — add `device_id`/`session_id` + indexes.
- `sling-agentic-module/supabase/migrations/00023_finder_insight_functions.sql` — the `finder_fn_*` aggregation functions.
- `sling-agentic-module/src/services/finder/insights.py` — admin aggregation services (one fn per section), mirroring `admin.py:_safe`.
- `sling-agentic-module/tests/test_finder_insights.py` — payload-builder + insights service tests.
- `server/src/controllers/finderInsights.controller.js` — Node handlers proxying the brain.
- `server/src/controllers/finderInsights.controller.test.js` — `node --test` for the null→502 path.

**Modify:**
- `sling-agentic-module/src/services/finder/orchestrator.py` — extract `_build_reclog_payload`, thread `session_id`.
- `sling-agentic-module/src/routes/finder.py` — add `/admin/*` insight routes.
- `server/src/services/brainClient.js` — add `getFinderAdmin(path)` (forwards `x-finder-admin-token`).
- `server/src/routes/superadmin.routes.js` — add the 5 finder insight routes.
- `server/src/controllers/adminManagement.controller.js:25` — add `'finder_analytics'` to `VALID_PERMISSIONS`.

## Conventions
- **Python tests:** `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q -p no:cacheprovider`
- **Node tests:** `cd server && node --test <file>`
- **NEVER `git add -A`** (shared-index worktree). Stage explicit paths.
- **SQL migrations** aren't auto-applied here; tasks that need a live DB note it. The Python/Node logic is testable without applying SQL (mocked Supabase). Mark live-DB verification clearly.

---

### Task 1: Join-key migration (`device_id`/`session_id` on reclog)

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00022_finder_reclog_join_keys.sql`

- [ ] **Step 1: Write the migration**

```sql
-- Restaurant Finder — Phase 1 moat: join keys on the recommendation log.
-- Lets recommendation_log (server-authoritative intent) join finder_events
-- (behaviour) on session_id, without any /recommend response or client change.
ALTER TABLE finder_recommendation_log ADD COLUMN IF NOT EXISTS device_id  TEXT;
ALTER TABLE finder_recommendation_log ADD COLUMN IF NOT EXISTS session_id TEXT;
CREATE INDEX IF NOT EXISTS idx_freclog_session ON finder_recommendation_log(session_id);
CREATE INDEX IF NOT EXISTS idx_freclog_device  ON finder_recommendation_log(device_id);
CREATE INDEX IF NOT EXISTS idx_freclog_created ON finder_recommendation_log(created_at);
```

- [ ] **Step 2: Verify it parses (psql dry-run if a DB is reachable; else visual check)**

Run (optional, if `DATABASE_URL` set): `psql "$DATABASE_URL" -f sling-agentic-module/supabase/migrations/00022_finder_reclog_join_keys.sql`
Expected: `ALTER TABLE` / `CREATE INDEX` with no error (idempotent — safe to re-run).

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/supabase/migrations/00022_finder_reclog_join_keys.sql
git commit -m "feat(finder-moat): reclog join keys (device_id/session_id)"
```

---

### Task 2: Reclog writer — persist `device_id`/`session_id` (TDD via a pure builder)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (`_log_recommendation` ~line 930; call sites 1075, 1122, 1142, 1190)
- Test: `sling-agentic-module/tests/test_finder_insights.py`

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_insights.py
from src.services.finder.orchestrator import _build_reclog_payload
from src.models.finder import StructuredQuery


def _q():
    return StructuredQuery(raw="biryani in bandra", language="en")


def test_reclog_payload_includes_join_keys():
    p = _build_reclog_payload(
        device_id="dev1", session_id="sess1", q=_q(), candidates=[{"finderSlug": "a"}],
        pick_slug="a", backup_slugs=["b"], scores={"a": 1.0}, confidence="verified",
        no_match=False,
    )
    assert p["device_id"] == "dev1"
    assert p["session_id"] == "sess1"
    assert p["chosen_id"] == "a"
    assert p["candidate_ids"] == ["a"]
    assert "no_match" not in p


def test_reclog_payload_marks_no_match():
    p = _build_reclog_payload(
        device_id="d", session_id=None, q=_q(), candidates=[], pick_slug=None,
        backup_slugs=[], scores={}, confidence="no_match", no_match=True,
    )
    assert p["no_match"] is True
    assert p["session_id"] is None
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_insights.py -q -p no:cacheprovider`
Expected: FAIL — `cannot import name '_build_reclog_payload'`.

- [ ] **Step 3: Extract the builder + thread session_id**

In `orchestrator.py`, replace the body of `_log_recommendation` (the `payload = {...}` block + `if no_match` + return) so it delegates to a new pure builder, and add `session_id` to the signature:

```python
def _build_reclog_payload(device_id, session_id, q, candidates, pick_slug,
                          backup_slugs, scores, confidence, no_match=False):
    """Pure builder for the finder_recommendation_log row (testable, no I/O)."""
    payload = {
        "device_id": device_id,
        "session_id": session_id,
        "query_struct": q.model_dump(),
        "language": q.language,
        "raw_query": q.raw,
        "candidate_ids": [c["finderSlug"] for c in candidates],
        "chosen_id": pick_slug,
        "backup_ids": backup_slugs,
        "scores": scores,
        "confidence": confidence,
    }
    if no_match:
        payload["no_match"] = True
    return payload


async def _log_recommendation(
    device_id: str,
    q: StructuredQuery,
    candidates: list[dict],
    pick_slug: str | None,
    backup_slugs: list[str],
    scores: dict,
    confidence: str,
    no_match: bool = False,
    session_id: str | None = None,
) -> int:
    """Write the recommendation event to finder_recommendation_log. Returns recId."""
    payload = _build_reclog_payload(
        device_id, session_id, q, candidates, pick_slug,
        backup_slugs, scores, confidence, no_match,
    )
    return await asyncio.to_thread(_log_recommendation_sync, device_id, payload)
```

Then at each of the 4 call sites (lines 1075, 1122, 1142, 1190), add `session_id=req.sessionId` to the `_log_recommendation(...)` call. Each call site is inside `recommend()` where `req` is in scope. Example (line ~1190):
```python
    rec_id = await _log_recommendation(
        device_id, q, candidates, pick["finderSlug"], backup_slugs, scores,
        confidence, session_id=req.sessionId,
    )
```
(Apply the same `session_id=req.sessionId` addition to the other three calls; the no_match call also passes `no_match=True`.)

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_insights.py -q -p no:cacheprovider`
Expected: PASS (2 tests).

- [ ] **Step 5: Import-sanity the orchestrator (no syntax break at the call sites)**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.services.finder.orchestrator; print('ok')"`
Expected: `ok`

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/tests/test_finder_insights.py
git commit -m "feat(finder-moat): persist device_id/session_id on reclog (join spine)"
```

---

### Task 3: Aggregation functions migration (`finder_fn_*`)

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00023_finder_insight_functions.sql`

These are parameterized Postgres functions (`days int`) returning JSON, called via `supabase-py` `.rpc()`. They tolerate empty data (no divide-by-zero). YAGNI: true D1/D7 cohort retention is deferred (needs first-seen cohorting) — v1 ships DAU/WAU/MAU + returning-rate.

- [ ] **Step 1: Write the migration**

```sql
-- Restaurant Finder — Phase 1 moat: aggregation functions for the insights
-- dashboard. Parameterized by a lookback window (days). All tolerate zero rows.

-- OVERVIEW: active users, returning rate, traffic, funnel.
CREATE OR REPLACE FUNCTION finder_fn_overview(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH win AS (SELECT now() - (days || ' days')::interval AS since),
  ev AS (SELECT * FROM finder_events, win WHERE created_at >= since),
  day_dev AS (SELECT DISTINCT device_id, date_trunc('day', created_at) d FROM ev),
  sess AS (
    SELECT session_id, max(created_at) - min(created_at) AS len,
           count(*) FILTER (WHERE event_type='search_submitted') AS searches
    FROM ev WHERE session_id IS NOT NULL GROUP BY session_id
  )
  SELECT json_build_object(
    'dau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '1 day'),
    'wau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '7 days'),
    'mau', (SELECT count(DISTINCT device_id) FROM ev WHERE created_at >= now()-interval '30 days'),
    'total_users', (SELECT count(DISTINCT device_id) FROM ev),
    'returning_users', (SELECT count(*) FROM (SELECT device_id FROM day_dev GROUP BY device_id HAVING count(*)>=2) r),
    'sessions', (SELECT count(*) FROM sess),
    'avg_session_seconds', COALESCE((SELECT EXTRACT(epoch FROM avg(len)) FROM sess), 0),
    'avg_searches_per_session', COALESCE((SELECT avg(searches) FROM sess), 0),
    'funnel', json_build_object(
      'search',     (SELECT count(*) FROM ev WHERE event_type='search_submitted'),
      'viewed',     (SELECT count(*) FROM ev WHERE event_type='restaurant_viewed'),
      'im_going',   (SELECT count(*) FROM ev WHERE event_type='im_going'),
      'went',       (SELECT count(*) FROM ev WHERE event_type='i_went_here')
    ),
    'days', days
  );
$$;

-- DEMAND GAP: unmet demand by parsed dimension × confidence.
CREATE OR REPLACE FUNCTION finder_fn_demand_gap(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT (query_struct->>'area') AS area,
           jsonb_array_elements_text(COALESCE(query_struct->'cuisine_tokens','[]'::jsonb)) AS cuisine,
           confidence,
           (query_struct ? 'no_match') AS no_match
    FROM finder_recommendation_log
    WHERE created_at >= now() - (days || ' days')::interval
  )
  SELECT COALESCE(json_agg(row), '[]'::json) FROM (
    SELECT area, cuisine, count(*) AS searches,
           count(*) FILTER (WHERE confidence IN ('low-match') OR no_match) AS unmet
    FROM r WHERE cuisine IS NOT NULL
    GROUP BY area, cuisine
    HAVING count(*) >= 1
    ORDER BY unmet DESC, searches DESC
    LIMIT 200
  ) row;
$$;

-- RESTAURANT DEMAND: per-restaurant funnel ("we sent you N").
CREATE OR REPLACE FUNCTION finder_fn_restaurant_demand(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH ev AS (
    SELECT restaurant_id, event_type FROM finder_events
    WHERE created_at >= now() - (days || ' days')::interval AND restaurant_id IS NOT NULL
  )
  SELECT COALESCE(json_agg(row), '[]'::json) FROM (
    SELECT restaurant_id,
           count(*) FILTER (WHERE event_type='restaurant_viewed') AS viewed,
           count(*) FILTER (WHERE event_type='im_going')          AS im_going,
           count(*) FILTER (WHERE event_type='i_went_here')       AS went
    FROM ev GROUP BY restaurant_id
    ORDER BY went DESC, im_going DESC, viewed DESC
    LIMIT 500
  ) row;
$$;

-- SEARCH INTELLIGENCE: top queries, confidence mix, language split.
CREATE OR REPLACE FUNCTION finder_fn_search_intel(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT raw_query, confidence, language, (query_struct ? 'no_match') AS no_match
    FROM finder_recommendation_log
    WHERE created_at >= now() - (days || ' days')::interval
  )
  SELECT json_build_object(
    'total', (SELECT count(*) FROM r),
    'no_match_rate', COALESCE((SELECT count(*) FILTER (WHERE no_match)::float / NULLIF(count(*),0) FROM r), 0),
    'by_confidence', (SELECT COALESCE(json_object_agg(confidence, c), '{}'::json) FROM (SELECT confidence, count(*) c FROM r GROUP BY confidence) x),
    'by_language',   (SELECT COALESCE(json_object_agg(language, c), '{}'::json)  FROM (SELECT language, count(*) c FROM r GROUP BY language) y),
    'top_queries',   (SELECT COALESCE(json_agg(row), '[]'::json) FROM (SELECT lower(raw_query) q, count(*) n FROM r GROUP BY lower(raw_query) ORDER BY n DESC LIMIT 50) row)
  );
$$;

-- CONCIERGE & GROUP: feature funnels.
CREATE OR REPLACE FUNCTION finder_fn_concierge_group(days int DEFAULT 30)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH ev AS (SELECT event_type FROM finder_events WHERE created_at >= now() - (days || ' days')::interval)
  SELECT json_build_object(
    'concierge', json_build_object(
      'opened', (SELECT count(*) FROM ev WHERE event_type='concierge_opened'),
      'message',(SELECT count(*) FROM ev WHERE event_type='concierge_message'),
      'pick',   (SELECT count(*) FROM ev WHERE event_type='concierge_pick'),
      'reject', (SELECT count(*) FROM ev WHERE event_type='concierge_reject')
    ),
    'group', json_build_object(
      'start',  (SELECT count(*) FROM ev WHERE event_type='group_start'),
      'created',(SELECT count(*) FROM ev WHERE event_type='group_created'),
      'joined', (SELECT count(*) FROM ev WHERE event_type='group_joined'),
      'voted',  (SELECT count(*) FROM ev WHERE event_type='group_voted'),
      'decided',(SELECT count(*) FROM ev WHERE event_type='group_decided'),
      'solved', (SELECT count(*) FROM ev WHERE event_type='group_solved')
    )
  );
$$;
```

- [ ] **Step 2: Verify it parses (psql if reachable; else visual)**

Run (optional): `psql "$DATABASE_URL" -f sling-agentic-module/supabase/migrations/00023_finder_insight_functions.sql`
Expected: `CREATE FUNCTION` ×5, no error.

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/supabase/migrations/00023_finder_insight_functions.sql
git commit -m "feat(finder-moat): aggregation functions (overview/demand/restaurant/search/concierge-group)"
```

---

### Task 4: Brain insights services (`insights.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/insights.py`
- Test: `sling-agentic-module/tests/test_finder_insights.py` (extend)

- [ ] **Step 1: Add failing tests (services call the right rpc + degrade safely)**

```python
# append to sling-agentic-module/tests/test_finder_insights.py
import src.services.finder.insights as ins


class _FakeRpc:
    def __init__(self, store): self.store = store
    def execute(self):
        class R: pass
        r = R(); r.data = self.store["data"]; return r


class _FakeSb:
    def __init__(self, data=None, raise_=False):
        self.calls = []; self._data = data if data is not None else {"x": 1}; self._raise = raise_
    def rpc(self, name, params):
        self.calls.append((name, params))
        if self._raise: raise RuntimeError("boom")
        return _FakeRpc({"data": self._data})


def test_section_calls_named_rpc_with_days(monkeypatch):
    fake = _FakeSb(data={"dau": 5})
    monkeypatch.setattr(ins, "_sb", lambda: fake)
    out = ins.overview(days=7)
    assert fake.calls == [("finder_fn_overview", {"days": 7})]
    assert out == {"dau": 5}


def test_section_degrades_on_error(monkeypatch):
    monkeypatch.setattr(ins, "_sb", lambda: _FakeSb(raise_=True))
    out = ins.overview(days=30)
    assert out == {} or "error" in out  # empty/{error} default, never raises
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_insights.py -q -p no:cacheprovider`
Expected: FAIL — `No module named 'src.services.finder.insights'`.

- [ ] **Step 3: Implement**

```python
# sling-agentic-module/src/services/finder/insights.py
"""Admin-only finder insights services — read the finder_fn_* aggregation
functions (Supabase RPC). Mirrors admin.py's safe-degrade pattern: a missing
function or DB error returns an empty/{error} default, never raises, so the
dashboard stays up."""
from src.services.finder.admin import _sb  # reuse the cached service-role client


def _rpc(fn: str, days: int):
    try:
        res = _sb().rpc(fn, {"days": days}).execute()
        return res.data if res.data is not None else {}
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}


def overview(days: int = 30):          return _rpc("finder_fn_overview", days)
def demand_gap(days: int = 30):        return _rpc("finder_fn_demand_gap", days)
def restaurant_demand(days: int = 30): return _rpc("finder_fn_restaurant_demand", days)
def search_intel(days: int = 30):      return _rpc("finder_fn_search_intel", days)
def concierge_group(days: int = 30):   return _rpc("finder_fn_concierge_group", days)
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_insights.py -q -p no:cacheprovider`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/src/services/finder/insights.py sling-agentic-module/tests/test_finder_insights.py
git commit -m "feat(finder-moat): brain insights services (safe-degrade rpc wrappers)"
```

---

### Task 5: Brain admin routes (`/finder/admin/*`)

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py` (add routes near the existing `/admin/kpi` at line ~203)

- [ ] **Step 1: Add the routes**

At the top of `finder.py`, alongside `from src.services.finder.admin import kpi_summary`, add:
```python
from src.services.finder import insights as _insights
```
Then after the existing `admin_kpi` route (line ~205), add (each gated by the existing `_require_admin` dependency, accepting a `days` query param, default 30, clamped 1..90):
```python
def _days(days: int) -> int:
    return max(1, min(90, days))

@router.get("/admin/overview", dependencies=[Depends(_require_admin)])
async def admin_overview(days: int = 30):
    return _insights.overview(_days(days))

@router.get("/admin/demand-gap", dependencies=[Depends(_require_admin)])
async def admin_demand_gap(days: int = 30):
    return {"rows": _insights.demand_gap(_days(days))}

@router.get("/admin/restaurant-demand", dependencies=[Depends(_require_admin)])
async def admin_restaurant_demand(days: int = 30):
    return {"rows": _insights.restaurant_demand(_days(days))}

@router.get("/admin/search-intel", dependencies=[Depends(_require_admin)])
async def admin_search_intel(days: int = 30):
    return _insights.search_intel(_days(days))

@router.get("/admin/concierge-group", dependencies=[Depends(_require_admin)])
async def admin_concierge_group(days: int = 30):
    return _insights.concierge_group(_days(days))
```

- [ ] **Step 2: Import-sanity the routes module**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.routes.finder; print('routes ok')"`
Expected: `routes ok`

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/src/routes/finder.py
git commit -m "feat(finder-moat): /finder/admin/* insight endpoints"
```

---

### Task 6: Node brain-admin GET helper

**Files:**
- Modify: `server/src/services/brainClient.js`
- Test: `server/src/controllers/finderInsights.controller.test.js` (created in Task 7 exercises it; here just add the helper)

- [ ] **Step 1: Add the helper**

After the existing `get(path, timeoutMs)` function in `brainClient.js`, add a variant that forwards the finder admin token, and export it in the same object the file already exports (mirror how `get` is exported):
```js
async function getFinderAdmin(path, timeoutMs = BRAIN_TIMEOUT_MS) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'x-finder-admin-token': process.env.FINDER_ADMIN_TOKEN || '' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] getFinderAdmin error:', err.message);
    return null;
  }
}
```
Add `getFinderAdmin` to the module's exports (the same `export { ... }` / `export const brain = {...}` block that exposes `get`).

- [ ] **Step 2: Import-sanity**

Run: `cd server && node -e "import('./src/services/brainClient.js').then(m=>console.log(typeof m.getFinderAdmin === 'function' ? 'ok' : 'MISSING'))"`
Expected: `ok`

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/services/brainClient.js
git commit -m "feat(finder-moat): brainClient.getFinderAdmin (forwards x-finder-admin-token)"
```

---

### Task 7: Node controller (proxy each section)

**Files:**
- Create: `server/src/controllers/finderInsights.controller.js`
- Test: `server/src/controllers/finderInsights.controller.test.js`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/finderInsights.controller.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from './finderInsights.controller.js';

function res() {
  return { code: 0, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } };
}

test('handler returns brain data on success', async () => {
  const h = makeHandler(async (path) => ({ ok: true, path }));
  const r = res();
  await h({ query: { days: '7' } }, r, () => {});
  assert.deepEqual(r.body, { ok: true, path: '/finder/admin/overview?days=7' });
});

test('handler returns 502 when brain returns null', async () => {
  const h = makeHandler(async () => null);
  const r = res();
  await h({ query: {} }, r, () => {});
  assert.equal(r.code, 502);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/finderInsights.controller.test.js`
Expected: FAIL — cannot find `makeHandler`.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/finderInsights.controller.js
import { getFinderAdmin } from '../services/brainClient.js';

// makeHandler(fetcher, brainPath) — fetcher(path) returns brain JSON or null.
// Exported factory keeps the proxy testable without a live brain.
export function makeHandler(fetcher, brainPath = '/finder/admin/overview') {
  return async function handler(req, res, next) {
    try {
      const days = Math.max(1, Math.min(90, parseInt(req.query.days, 10) || 30));
      const data = await fetcher(`${brainPath}?days=${days}`);
      if (data === null) return res.status(502).json({ error: 'Finder brain unavailable' });
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  };
}

export const overview         = makeHandler(getFinderAdmin, '/finder/admin/overview');
export const demandGap        = makeHandler(getFinderAdmin, '/finder/admin/demand-gap');
export const restaurantDemand = makeHandler(getFinderAdmin, '/finder/admin/restaurant-demand');
export const searchIntel      = makeHandler(getFinderAdmin, '/finder/admin/search-intel');
export const conciergeGroup   = makeHandler(getFinderAdmin, '/finder/admin/concierge-group');
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/finderInsights.controller.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/controllers/finderInsights.controller.js server/src/controllers/finderInsights.controller.test.js
git commit -m "feat(finder-moat): Node finder insights controller (502 on brain-null)"
```

---

### Task 8: Node superadmin routes + permission

**Files:**
- Modify: `server/src/routes/superadmin.routes.js`
- Modify: `server/src/controllers/adminManagement.controller.js:25`

- [ ] **Step 1: Add the permission**

In `adminManagement.controller.js:25`, append `'finder_analytics'` to `VALID_PERMISSIONS`:
```js
const VALID_PERMISSIONS = ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management', 'finder_analytics'];
```

- [ ] **Step 2: Add the routes**

In `superadmin.routes.js`, add the import near the other controller imports:
```js
import * as finderInsights from '../controllers/finderInsights.controller.js';
```
and the routes (alongside the other `router.get(...requirePermission(...))` lines):
```js
router.get('/finder/overview',          ...requirePermission('finder_analytics'), finderInsights.overview);
router.get('/finder/demand-gap',        ...requirePermission('finder_analytics'), finderInsights.demandGap);
router.get('/finder/restaurant-demand', ...requirePermission('finder_analytics'), finderInsights.restaurantDemand);
router.get('/finder/search-intel',      ...requirePermission('finder_analytics'), finderInsights.searchIntel);
router.get('/finder/concierge-group',   ...requirePermission('finder_analytics'), finderInsights.conciergeGroup);
```

- [ ] **Step 3: Import-sanity (routes module loads)**

Run: `cd server && node -e "import('./src/routes/superadmin.routes.js').then(()=>console.log('routes ok')).catch(e=>{console.error(e.message);process.exit(1)})"`
Expected: `routes ok`

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/routes/superadmin.routes.js server/src/controllers/adminManagement.controller.js
git commit -m "feat(finder-moat): superadmin finder insight routes + finder_analytics permission"
```

---

### Task 9: Live wiring verification (REQUIRES applied migrations + FINDER_ADMIN_TOKEN)

**Files:** none (runtime verification).

- [ ] **Step 1: Apply migrations 00022 + 00023 to Supabase** (via the project's migration runner / `psql "$DATABASE_URL" -f ...`).
- [ ] **Step 2: Set `FINDER_ADMIN_TOKEN`** in `sling-agentic-module/.env` and `server/.env` (same value).
- [ ] **Step 3: Start brain + server, hit the chain:**
  Run: `curl -s -H "x-finder-admin-token: $FINDER_ADMIN_TOKEN" "http://127.0.0.1:8080/finder/admin/overview?days=30"`
  Expected: JSON with `dau/wau/mau/funnel` keys (zeros are fine pre-traffic).
  Run (through Node, with a superadmin session cookie): `GET /api/v1/superadmin/finder/overview` → same JSON; `403` without superadmin auth.
- [ ] **Step 4 (no commit — runtime verification only).**

---

## Self-Review

**Spec coverage:** join spine (T1–T2, session_id variant — non-disturbing) ✓; `unmet_demand` carried via `query_struct` + `no_match` already on reclog → surfaced in `finder_fn_demand_gap`/`search_intel` ✓; concierge→session = **verified, not re-fixed** (recommend already calls `append_to_session`; flagged in T9 if a gap surfaces) — note: spec listed it as a gap; verification supersedes; 4 moat assets + standard metrics as `finder_fn_*` (T3) ✓; brain `/finder/admin/*` token-gated (T5) ✓; Node proxy forwarding `x-finder-admin-token` + `requirePermission('finder_analytics')` (T6–T8) ✓; consent-light `app_open` ping — **deferred to Phase 2** (it's a PWA tracker change; noted here, lives with the UI work) ; empty-state safety (every `finder_fn_*` COALESCEs, services degrade) ✓.

**Placeholder scan:** no TBD/TODO; every code step has full code/SQL. ✓

**Type consistency:** `_build_reclog_payload(device_id, session_id, q, candidates, pick_slug, backup_slugs, scores, confidence, no_match)` used identically in T2 test + impl + `_log_recommendation`. RPC names `finder_fn_{overview,demand_gap,restaurant_demand,search_intel,concierge_group}` identical in T3 SQL, T4 services, T5 routes. Node `getFinderAdmin` identical in T6/T7. Route paths `/finder/{overview,demand-gap,restaurant-demand,search-intel,concierge-group}` identical in T7/T8. Permission `finder_analytics` identical in T8 both files. ✓

**Note for Phase 2 (UI plan):** endpoint response shapes are now fixed by T3/T5 — `overview` returns `{dau,wau,mau,total_users,returning_users,sessions,avg_session_seconds,avg_searches_per_session,funnel{search,viewed,im_going,went},days}`; `demand-gap`/`restaurant-demand` return `{rows:[...]}`; `search-intel` returns `{total,no_match_rate,by_confidence,by_language,top_queries}`; `concierge-group` returns `{concierge{...},group{...}}`. Build the dashboard tabs against these.
