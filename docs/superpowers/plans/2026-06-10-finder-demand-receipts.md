# Finder Demand Receipts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track every demand signal a restaurant generates on RestroFinder, roll it up weekly, and generate a defensible "demand receipt" WhatsApp message + a B2B claim funnel — so we can message owners *"last week you appeared in 214 searches, won 3 group polls, 19 tapped directions — claim your free profile."*

**Architecture:** Events stay in **Supabase** (`finder_events`, extended) — the dashboard already reads Supabase RPCs and SQL window-functions make dedup + rollups clean. Raw events are append-only; **all dedup happens at aggregation time**. A **brain APScheduler** job runs the weekly rollup + receipt generation every Monday 06:00 IST (idempotent). `search_impression` and the poll events (`poll_vote`/`poll_won`) are emitted **server-side** at the point the brain assembles a response — the server is the source of truth for what was actually returned, which makes the numbers defensible. A new **30-day-rotated `viewerId`** powers `estimated_people_reached`.

**Tech stack:** Python FastAPI (brain), Supabase Postgres (events + rollups + RPC), MongoDB (poll/group state), React PWA (`track()` + viewerId), Node gateway + React superadmin (dashboard proxy + receipt funnel).

**Decisions locked (2026-06-10):** Supabase store · brain APScheduler runner · new 30-day viewerId.

**Migration numbering:** next free is `00025` (verify with `ls sling-agentic-module/supabase/migrations/` at execution — `00025_finder_push_subscriptions.sql` was created then deleted this session, so `00025` is free; this plan uses `00025`–`00028`).

---

## File Structure

**Supabase migrations** (`sling-agentic-module/supabase/migrations/`)
- `00025_finder_events_v2.sql` — add `id uuid`, `poll_id uuid`, `viewer_id text`, `result_position int` (in props already, but promote for dedup index); widen nothing destructive (append-only)
- `00026_finder_weekly_stats.sql` — `restaurant_weekly_stats` table + `finder_fn_weekly_rollup(week_start date)` SQL function (the deduped rollup)
- `00027_finder_receipts.sql` — `receipts` table + indexes
- `00028_finder_demand_rpcs.sql` — `finder_fn_receipt_funnel()`, `finder_fn_area_weekly_trend()` for the dashboard

**Brain (Python)**
- `src/models/finder.py` — extend `EventType` enum + `EventIn` (add `viewerId`, `pollId`, `resultPosition`)
- `src/services/finder/event_area.py` — **new**: server-side `area` derivation + coord rejection
- `src/services/finder/events.py` — apply area-derive + coord-strip in the insert path
- `src/services/finder/impressions.py` — **new**: emit `search_impression` rows from a response's pick+backups
- `src/services/finder/response_utils.py` — hook impression emission (shared by recommend + concierge)
- `src/routes/finder.py` — `/events` (area-derive), group routes (`poll_*` emission), recommend/concierge (impression emission)
- `src/services/finder/poll_events.py` — **new**: emit `poll_option_impression` / `poll_vote` / `poll_won` to finder_events
- `src/services/finder/weekly_rollup.py` — **new**: idempotent weekly rollup (calls the SQL fn) + `estimated_people_reached`
- `src/services/finder/receipts.py` — **new**: `generate_demand_receipts(week_start)` + template + claim-url
- `src/services/par_cron.py` — register the Monday-06:00-IST job
- `src/routes/finder.py` — admin endpoints: `/admin/weekly-rollup` (trigger), `/admin/receipts` (list/export), `/admin/receipt-funnel`, `claim_link_clicked` capture, `/claim` flow

**PWA (React)**
- `src/storage/finderStorage.js` — add `getViewerId()` (30-day rotation)
- `src/lib/track.js` — send `viewerId` in the batch
- (impressions are server-side, so no per-card client firing needed for v1)

**Node gateway + superadmin dashboard**
- `server/src/controllers/finderInsights.controller.js` + `server/src/routes/superadmin.routes.js` — proxy `receipt-funnel` + `weekly-trend`
- `client/src/api/finderInsights.js` — `getReceiptFunnel`, `getAreaWeeklyTrend`
- `client/src/pages/superadmin/finderInsights/ReceiptsTab.jsx` — **new**: receipt funnel + per-area/restaurant trends

**Tests** (`sling-agentic-module/tests/`)
- `test_event_area.py`, `test_impressions.py`, `test_poll_events.py`, `test_weekly_rollup.py`, `test_receipts.py`

---

## Phase 0 — Privacy & schema foundations

### Task 1: Extend the event schema (append-only, additive)

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00025_finder_events_v2.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00025_finder_events_v2.sql — additive columns for demand-receipt tracking.
-- finder_events stays APPEND-ONLY; never mutate rows. New columns are nullable
-- so historical rows are unaffected.
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS viewer_id text;        -- 30-day rotated anon id
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS poll_id text;          -- group shortCode for poll_* events
ALTER TABLE finder_events ADD COLUMN IF NOT EXISTS result_position int;   -- 0=pick, 1..N=backup rank

-- Dedup-at-aggregation indexes: (restaurant, viewer, day) for impression/tap dedup.
CREATE INDEX IF NOT EXISTS idx_fevents_dedup
  ON finder_events (restaurant_id, viewer_id, event_type, (created_at AT TIME ZONE 'Asia/Kolkata')::date);
CREATE INDEX IF NOT EXISTS idx_fevents_poll ON finder_events (poll_id) WHERE poll_id IS NOT NULL;
```

- [ ] **Step 2: Apply + verify** — `psql "$DATABASE_URL" -f .../00025_finder_events_v2.sql`; then `\d finder_events` shows the new columns. Expected: 4 new columns present.

- [ ] **Step 3: Commit** — `git add` the migration; `git commit -m "feat(finder): events v2 schema — viewer_id, poll_id, result_position for demand tracking"`

### Task 2: 30-day rotated viewerId in the PWA

**Files:**
- Modify: `finder-pwa/src/storage/finderStorage.js`
- Modify: `finder-pwa/src/lib/track.js:17` (the batch body)
- Test: `finder-pwa/src/storage/finderStorage.viewer.test.js`

- [ ] **Step 1: Failing test**

```js
import { describe, it, expect, beforeEach } from 'vitest'
import { finderStorage } from './finderStorage'
describe('viewerId', () => {
  beforeEach(() => localStorage.clear())
  it('persists within the window and is stable across calls', () => {
    const a = finderStorage.getViewerId()
    expect(a).toBeTruthy()
    expect(finderStorage.getViewerId()).toBe(a)
  })
  it('rotates when the stored id is older than 30 days', () => {
    finderStorage.getViewerId()
    const raw = JSON.parse(localStorage.getItem('finder_viewer_id'))
    raw.at = Date.now() - 31 * 864e5
    localStorage.setItem('finder_viewer_id', JSON.stringify(raw))
    const b = finderStorage.getViewerId()
    expect(b).not.toBe(raw.id)
  })
})
```

- [ ] **Step 2: Run** — `PATH=".../v22.12.0/bin:$PATH" npx vitest run src/storage/finderStorage.viewer.test.js` → FAIL (getViewerId undefined)

- [ ] **Step 3: Implement** in `finderStorage.js`:

```js
const KEY_VIEWER = 'finder_viewer_id'
const VIEWER_TTL_MS = 30 * 24 * 60 * 60 * 1000
// ... inside the exported object:
  getViewerId: () => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY_VIEWER) || 'null')
      if (raw && raw.id && (Date.now() - raw.at) < VIEWER_TTL_MS) return raw.id
      const id = randomId()
      localStorage.setItem(KEY_VIEWER, JSON.stringify({ id, at: Date.now() }))
      return id
    } catch { return null }
  },
```

- [ ] **Step 4:** In `track.js:17`, add `viewerId: finderStorage.getViewerId()` to the `batch` object.

- [ ] **Step 5: Run** → PASS. **Step 6: Commit** — `feat(finder-pwa): 30-day rotated viewerId for defensible distinct-people counting`

### Task 3: Server-side `area` derivation + coordinate rejection

**Files:**
- Create: `sling-agentic-module/src/services/finder/event_area.py`
- Modify: `sling-agentic-module/src/services/finder/events.py:25` (record path)
- Modify: `sling-agentic-module/src/routes/finder.py` (events route — pass viewerId/pollId/resultPosition through)
- Modify: `sling-agentic-module/src/models/finder.py` (EventIn — add `viewerId`, `pollId`, `resultPosition`)
- Test: `sling-agentic-module/tests/test_event_area.py`

- [ ] **Step 1: Failing test**

```python
from src.services.finder.event_area import coarse_area, strip_coords

def test_strip_coords_removes_precise_location():
    props = {"query": "biryani", "lat": 19.06, "lng": 72.83, "device": "ios"}
    out = strip_coords(props)
    assert "lat" not in out and "lng" not in out
    assert out["query"] == "biryani" and out["device"] == "ios"

def test_coarse_area_is_lowercased_slug():
    assert coarse_area("Bandra West") == "bandra_west"
    assert coarse_area(None) is None
```

- [ ] **Step 2: Run** — `PYTHONPATH=. .../python -m pytest tests/test_event_area.py -v` → FAIL

- [ ] **Step 3: Implement** `event_area.py`:

```python
"""Server-side area derivation + coordinate rejection for finder events.
We NEVER store precise lat/lng — a coarse locality slug only (privacy + the
'defensible' rule: area is server-derived, not client-asserted)."""
import re

_COORD_KEYS = {"lat", "lng", "latitude", "longitude", "coords", "coordinates", "geo"}

def strip_coords(props: dict | None) -> dict:
    if not isinstance(props, dict):
        return {}
    return {k: v for k, v in props.items() if k.lower() not in _COORD_KEYS}

def coarse_area(area: str | None) -> str | None:
    """Lowercase slug, e.g. 'Bandra West' -> 'bandra_west'. None stays None."""
    if not area:
        return None
    return re.sub(r"[^a-z0-9]+", "_", area.strip().lower()).strip("_") or None

async def area_for_restaurant(restaurant_id: str | None) -> str | None:
    """Authoritative area from the catalog doc (subArea preferred), not client."""
    if not restaurant_id:
        return None
    from src.services.finder.orchestrator import _db
    doc = await _db().finderrestaurants.find_one(
        {"finderSlug": restaurant_id}, {"area": 1, "subArea": 1})
    if not doc:
        return None
    return coarse_area(doc.get("subArea") or doc.get("area"))
```

- [ ] **Step 4:** In `models/finder.py` `EventIn`, add: `viewerId: Optional[str] = None`, `pollId: Optional[str] = None`, `resultPosition: Optional[int] = None`.

- [ ] **Step 5:** In `routes/finder.py` events handler, build each row with: `"viewer_id": e.viewerId`, `"poll_id": e.pollId`, `"result_position": e.resultPosition`, `"props": strip_coords(e.props)`, and `"area": await area_for_restaurant(e.restaurantId) or coarse_area(e.area)`. Import from `event_area`. (Derive when restaurant_id is present; fall back to coarse(client area) for restaurant-less events like search_performed.)

- [ ] **Step 6: Run** → PASS. **Step 7: Commit** — `feat(finder): server-derived coarse area + coordinate rejection on event ingest`

---

## Phase 1 — The missing demand events (the defensible numbers)

### Task 4: `search_impression` emitted server-side

**Files:**
- Create: `sling-agentic-module/src/services/finder/impressions.py`
- Modify: `sling-agentic-module/src/routes/finder.py` (recommend + concierge card paths)
- Test: `sling-agentic-module/tests/test_impressions.py`

Server emits one `search_impression` per restaurant **returned in the response list** (pick = position 0, each backup = 1..N). This is the v1 "rendered in the response list" rule — viewport-level visibility is a v2 refinement (documented in the module docstring).

- [ ] **Step 1: Failing test**

```python
from src.services.finder.impressions import build_impression_rows

def test_build_impression_rows_pick_and_backups():
    rows = build_impression_rows(
        pick={"slug": "a", "area": "Bandra West"},
        backups=[{"slug": "b"}, {"slug": "c"}],
        viewer_id="v1", session_id="s1", query="biryani", source="concierge")
    assert [r["restaurant_id"] for r in rows] == ["a", "b", "c"]
    assert [r["result_position"] for r in rows] == [0, 1, 2]
    assert all(r["event_type"] == "search_impression" for r in rows)
    assert rows[0]["props"]["query"] == "biryani"
    assert "lat" not in rows[0]["props"]   # coord-safe by construction
```

- [ ] **Step 2: Run** → FAIL

- [ ] **Step 3: Implement** `impressions.py`:

```python
"""search_impression emission. ONE row per restaurant RENDERED in the response
list (pick + backups). The server is the source of truth for what was returned,
so this number is defensible. v1 limitation: counts 'returned in the response
list', not viewport-visible — viewport tracking is a future refinement."""
from datetime import datetime, timezone

def build_impression_rows(pick, backups, *, viewer_id, session_id, query, source,
                          device_id=None) -> list[dict]:
    now = datetime.now(timezone.utc).isoformat()
    items = ([pick] if pick else []) + list(backups or [])
    rows = []
    for pos, it in enumerate(items):
        slug = (it or {}).get("slug")
        if not slug:
            continue
        rows.append({
            "device_id": device_id, "session_id": session_id, "viewer_id": viewer_id,
            "event_type": "search_impression", "restaurant_id": slug,
            "result_position": pos, "props": {"query": (query or "")[:200]},
            "source": source, "created_at": now,
        })
    return rows

async def emit_impressions(rows: list[dict]) -> None:
    """Fire-and-forget Supabase insert (off the event loop). Never raises."""
    if not rows:
        return
    import asyncio
    from src.services.finder.events import record_events_sync
    try:
        await asyncio.to_thread(record_events_sync, rows)
    except Exception:
        pass
```

- [ ] **Step 4:** In `routes/finder.py` recommend handler, after building the response dict, derive `viewer_id`/`session_id` from headers/body and call `await emit_impressions(build_impression_rows(pick=resp["pick"], backups=resp["backups"], ...))`. **Do the same in the concierge `card` SSE event** path (the concierge already builds pick+backups via `public_recommend_dict`). Add `x-finder-viewer-id` header read (PWA sends it). Use `asyncio.create_task` so it never delays the response.

- [ ] **Step 5:** Add `"search_impression"` and `"poll_option_impression"`, `"poll_vote"`, `"poll_won"` to `KNOWN_EVENT_TYPES` / `EventType` in `models/finder.py`.

- [ ] **Step 6: Run** → PASS. **Step 7: Commit** — `feat(finder): emit search_impression per returned restaurant (server-side, defensible)`

### Task 5: Poll events with `restaurant_id` (vote/won/option_impression)

**Files:**
- Create: `sling-agentic-module/src/services/finder/poll_events.py`
- Modify: `sling-agentic-module/src/routes/finder.py` (vote_group, decide_group, get_group)
- Test: `sling-agentic-module/tests/test_poll_events.py`

The group/poll state lives in Mongo (`finder_groups`); the **events** go to finder_events so the rollup can attribute them. `decide_group` already computes `finalPick`.

- [ ] **Step 1: Failing test**

```python
from src.services.finder.poll_events import build_poll_won_row, build_poll_vote_row

def test_poll_won_row_has_winner_and_margin():
    r = build_poll_won_row(code="ABC123", winner_slug="a", total_votes=5, margin=2,
                           losing=["b", "c"], viewer_id=None, session_id=None)
    assert r["event_type"] == "poll_won" and r["restaurant_id"] == "a"
    assert r["poll_id"] == "ABC123"
    assert r["props"]["total_votes"] == 5 and r["props"]["margin"] == 2
    assert r["props"]["losing"] == ["b", "c"]

def test_poll_vote_row_attributes_to_option():
    r = build_poll_vote_row(code="ABC123", slug="b", viewer_id="v1", session_id="s1")
    assert r["event_type"] == "poll_vote" and r["restaurant_id"] == "b"
    assert r["poll_id"] == "ABC123"
```

- [ ] **Step 2: Run** → FAIL

- [ ] **Step 3: Implement** `poll_events.py` with `build_poll_vote_row`, `build_poll_won_row`, `build_poll_option_impression_rows`, and `emit_poll_events(rows)` (same `record_events_sync` fire-and-forget shape as impressions).

- [ ] **Step 4:** Wire into `routes/finder.py`:
  - `vote_group`: after `gstore.vote(...)`, `emit_poll_events([build_poll_vote_row(code, body.slug, viewer_id, session_id)])`.
  - `decide_group`: after `pick = await gstore.decide(...)`, compute `total_votes`/`margin`/`losing` from the group's `votes` dict and `emit_poll_events([build_poll_won_row(code, pick, ...)])`.
  - `get_group`: when first returning a poll with options, emit `poll_option_impression` rows (dedupe by `(poll_id, slug)` is handled at aggregation, so emit on each fetch is fine).
  - `create_group`: `poll_created` already covered by the `group_created` PWA event — add `option restaurant_ids` to its metadata at creation (extend the existing PWA `track('group_created', {...})` payload to include `optionSlugs`).

- [ ] **Step 5: Run** → PASS. **Step 6: Commit** — `feat(finder): poll vote/won/option_impression events with restaurant attribution`

### Task 6: Remaining consumer + conversion event types (schema-ready)

**Files:**
- Modify: `sling-agentic-module/src/models/finder.py` (EventType enum)
- Modify: `finder-pwa/src/lib/track.js` callers (where the new client events fire)

Add to `EventType` (no migration needed — enum is in code): `detail_view` (alias `restaurant_viewed` keeps firing; add `detail_view` as the canonical name and map both in the rollup), `share_card_generated`, `deck_opened`, `deck_swipe`, `redemption_screen_shown`, `claim_link_clicked`, `profile_claim_started`, `profile_claim_completed`. Deck + redemption + claim events are **schema-only now** (features land in Phase 4/5); they must be in the enum so no migration is needed when those views ship.

- [ ] **Step 1:** Extend the `EventType` Literal in `models/finder.py` with the 8 names above; `KNOWN_EVENT_TYPES` derives automatically.
- [ ] **Step 2:** Add an `import` test `tests/test_event_taxonomy.py` asserting every spec event name is in `KNOWN_EVENT_TYPES`.
- [ ] **Step 3: Run** → PASS. **Step 4: Commit** — `feat(finder): complete event taxonomy v1 (deck/redemption/claim schema-ready)`

---

## Phase 2 — Weekly rollup (deduped, idempotent)

### Task 7: The rollup table + dedup SQL function

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00026_finder_weekly_stats.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00026_finder_weekly_stats.sql
CREATE TABLE IF NOT EXISTS restaurant_weekly_stats (
  restaurant_id           text NOT NULL,
  week_start              date NOT NULL,            -- Monday, IST
  search_impressions      int  NOT NULL DEFAULT 0,  -- deduped per viewer/day
  detail_views            int  NOT NULL DEFAULT 0,
  direction_taps          int  NOT NULL DEFAULT 0,  -- deduped per viewer/day
  im_going_taps           int  NOT NULL DEFAULT 0,  -- deduped per viewer/day
  poll_inclusions         int  NOT NULL DEFAULT 0,
  poll_votes_received     int  NOT NULL DEFAULT 0,
  poll_wins               int  NOT NULL DEFAULT 0,
  estimated_people_reached int NOT NULL DEFAULT 0,  -- distinct viewers across all signals
  computed_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, week_start)            -- upsert key → idempotent
);
CREATE INDEX IF NOT EXISTS idx_rws_week ON restaurant_weekly_stats (week_start);

-- The deduped rollup for ONE IST week. DELETE-from-week boundaries in IST.
-- Dedup rule: impression/direction/im_going counted once per (restaurant,viewer,IST-day).
CREATE OR REPLACE FUNCTION finder_fn_weekly_rollup(p_week_start date)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  ws timestamptz := (p_week_start::text || ' 00:00:00 Asia/Kolkata')::timestamptz;
  we timestamptz := ws + interval '7 days';
BEGIN
  WITH ev AS (
    SELECT restaurant_id, viewer_id, event_type, poll_id,
           (created_at AT TIME ZONE 'Asia/Kolkata')::date AS ist_day
    FROM finder_events
    WHERE created_at >= ws AND created_at < we AND restaurant_id IS NOT NULL
  ),
  -- deduped daily signals: one per (restaurant, viewer, day)
  dd AS (
    SELECT DISTINCT restaurant_id, viewer_id, event_type, ist_day
    FROM ev WHERE event_type IN ('search_impression','direction_tap','action_directions','im_going','im_going_tap','restaurant_viewed','detail_view')
  ),
  agg AS (
    SELECT restaurant_id,
      count(*) FILTER (WHERE event_type='search_impression')                              AS impressions,
      count(*) FILTER (WHERE event_type IN ('restaurant_viewed','detail_view'))           AS views,
      count(*) FILTER (WHERE event_type IN ('direction_tap','action_directions'))         AS directions,
      count(*) FILTER (WHERE event_type IN ('im_going','im_going_tap'))                    AS goings
    FROM dd GROUP BY restaurant_id
  ),
  polls AS (
    SELECT restaurant_id,
      count(*) FILTER (WHERE event_type='poll_option_impression')        AS inclusions,
      count(*) FILTER (WHERE event_type='poll_vote')                     AS votes,
      count(*) FILTER (WHERE event_type='poll_won')                      AS wins
    FROM ev GROUP BY restaurant_id
  ),
  reach AS (
    SELECT restaurant_id, count(DISTINCT viewer_id) AS people FROM ev
    WHERE viewer_id IS NOT NULL GROUP BY restaurant_id
  ),
  merged AS (
    SELECT r.restaurant_id,
      COALESCE(a.impressions,0), COALESCE(a.views,0), COALESCE(a.directions,0),
      COALESCE(a.goings,0), COALESCE(p.inclusions,0), COALESCE(p.votes,0),
      COALESCE(p.wins,0), COALESCE(re.people,0)
    FROM (SELECT DISTINCT restaurant_id FROM ev) r
    LEFT JOIN agg a USING (restaurant_id)
    LEFT JOIN polls p USING (restaurant_id)
    LEFT JOIN reach re USING (restaurant_id)
  )
  INSERT INTO restaurant_weekly_stats AS t
    (restaurant_id, week_start, search_impressions, detail_views, direction_taps,
     im_going_taps, poll_inclusions, poll_votes_received, poll_wins,
     estimated_people_reached, computed_at)
  SELECT restaurant_id, p_week_start, * , now() FROM merged
  ON CONFLICT (restaurant_id, week_start) DO UPDATE SET
    search_impressions = EXCLUDED.search_impressions,
    detail_views = EXCLUDED.detail_views,
    direction_taps = EXCLUDED.direction_taps,
    im_going_taps = EXCLUDED.im_going_taps,
    poll_inclusions = EXCLUDED.poll_inclusions,
    poll_votes_received = EXCLUDED.poll_votes_received,
    poll_wins = EXCLUDED.poll_wins,
    estimated_people_reached = EXCLUDED.estimated_people_reached,
    computed_at = now();
END $$;
```

- [ ] **Step 2: Apply + verify idempotency** — run `SELECT finder_fn_weekly_rollup('2026-06-02')` twice; `SELECT count(*) FROM restaurant_weekly_stats WHERE week_start='2026-06-02'` is identical both times. Expected: stable row count.
- [ ] **Step 3: Commit** — `feat(finder): weekly_stats table + idempotent deduped rollup SQL`

### Task 8: Brain rollup runner + Monday-06:00-IST cron

**Files:**
- Create: `sling-agentic-module/src/services/finder/weekly_rollup.py`
- Modify: `sling-agentic-module/src/services/par_cron.py` (register job)
- Modify: `sling-agentic-module/src/routes/finder.py` (admin trigger endpoint)
- Test: `sling-agentic-module/tests/test_weekly_rollup.py`

- [ ] **Step 1: Failing test** — `test_previous_ist_monday` asserting `previous_ist_week_start(datetime(2026,6,10))` returns `date(2026,6,2)` (the Monday of the *previous* complete week).

- [ ] **Step 2:** Implement `weekly_rollup.py`:

```python
"""Idempotent weekly rollup. previous_ist_week_start() computes the Monday of the
last COMPLETE Mon-Sun window in Asia/Kolkata; run_weekly_rollup() calls the SQL fn."""
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

def previous_ist_week_start(now: datetime | None = None) -> date:
    now = (now or datetime.now(IST)).astimezone(IST)
    this_monday = (now - timedelta(days=now.weekday())).date()
    return this_monday - timedelta(days=7)

async def run_weekly_rollup(week_start: date | None = None) -> dict:
    ws = week_start or previous_ist_week_start()
    from src.services.finder.admin import _sb
    import asyncio
    def _call():
        _sb().rpc("finder_fn_weekly_rollup", {"p_week_start": ws.isoformat()}).execute()
    await asyncio.to_thread(_call)
    return {"week_start": ws.isoformat(), "ok": True}
```

- [ ] **Step 3:** In `par_cron.py` `start_par_cron`, add a job: `CronTrigger(day_of_week="mon", hour=6, minute=0, timezone="Asia/Kolkata")` → a `_run_weekly` wrapper that calls `run_weekly_rollup()` then `generate_demand_receipts(ws)` (Task 9). Gate behind the existing `ENABLE_CRON` check.

- [ ] **Step 4:** Add admin endpoint `POST /finder/admin/weekly-rollup` (`Depends(_require_admin)`, optional `week_start` body) → `run_weekly_rollup` — so it's re-runnable on demand.

- [ ] **Step 5: Run** test → PASS. **Step 6: Commit** — `feat(finder): brain weekly rollup runner + Monday 06:00 IST cron + admin trigger`

---

## Phase 3 — Receipt generator

### Task 9: Receipts table + generator + claim links

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00027_finder_receipts.sql`
- Create: `sling-agentic-module/src/services/finder/receipts.py`
- Modify: `sling-agentic-module/src/routes/finder.py` (admin list/export + claim-click capture)
- Test: `sling-agentic-module/tests/test_receipts.py`

- [ ] **Step 1: Migration** `00027_finder_receipts.sql`:

```sql
CREATE TABLE IF NOT EXISTS finder_receipts (
  receipt_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id text NOT NULL,
  week_start    date NOT NULL,
  message_text  text NOT NULL,
  claim_url     text NOT NULL,
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','sent','clicked','claim_started','claimed')),
  owner_phone   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, week_start)   -- idempotent regeneration
);
CREATE INDEX IF NOT EXISTS idx_receipts_week_status ON finder_receipts (week_start, status);
```

- [ ] **Step 2: Failing test** for the threshold + template:

```python
from src.services.finder.receipts import meets_threshold, render_message

def test_threshold_skips_embarrassing_numbers():
    assert meets_threshold({"search_impressions": 25}) is True
    assert meets_threshold({"poll_wins": 1}) is True
    assert meets_threshold({"direction_taps": 5}) is True
    assert meets_threshold({"search_impressions": 19, "poll_wins": 0, "direction_taps": 4}) is False

def test_render_message_uses_real_numbers():
    msg = render_message("Bastian", {"search_impressions": 214, "poll_wins": 3,
                                     "direction_taps": 19}, "https://rf.co/c/abc")
    assert "214 searches" in msg and "3 group polls" in msg and "19 people" in msg
    assert "https://rf.co/c/abc" in msg
```

- [ ] **Step 3:** Implement `receipts.py`:

```python
"""Demand-receipt generation. Pulls weekly_stats above a configurable activity
floor (default: >=20 impressions OR >=1 poll win OR >=5 direction taps — below
that the numbers embarrass us), renders the WhatsApp template with a unique
claim link (receipt_id attributes claim_link_clicked), and upserts finder_receipts.
Outputs the send queue as JSON for manual sending; a WhatsApp Business API sender
can replace manual sending later without schema changes."""
import os
MIN_IMPRESSIONS = int(os.environ.get("RECEIPT_MIN_IMPRESSIONS", "20"))
MIN_DIRECTIONS = int(os.environ.get("RECEIPT_MIN_DIRECTIONS", "5"))
CLAIM_BASE = os.environ.get("RECEIPT_CLAIM_BASE", "https://restrofinder.com/claim")

def meets_threshold(s: dict) -> bool:
    return (s.get("search_impressions", 0) >= MIN_IMPRESSIONS
            or s.get("poll_wins", 0) >= 1
            or s.get("direction_taps", 0) >= MIN_DIRECTIONS)

def render_message(name: str, s: dict, claim_url: str) -> str:
    parts = [f"appeared in *{s.get('search_impressions',0)} searches*"]
    if s.get("poll_wins"): parts.append(f"won *{s['poll_wins']} group polls*")
    parts.append(f"*{s.get('direction_taps',0)} people* tapped directions to you")
    body = ", ".join(parts)
    return (f"Hi {name} 👋 Last week on RestroFinder you {body}. "
            f"Claim your free profile → {claim_url}")

def claim_url_for(receipt_id: str, restaurant_id: str) -> str:
    return f"{CLAIM_BASE}/{receipt_id}?r={restaurant_id}"

async def generate_demand_receipts(week_start) -> dict:
    """Upsert receipts for qualifying restaurants; returns {generated, skipped, queue}."""
    from src.services.finder.admin import _sb
    import asyncio
    def _run():
        sb = _sb()
        stats = sb.table("restaurant_weekly_stats").select("*").eq("week_start", str(week_start)).execute().data or []
        queue, gen, skip = [], 0, 0
        for s in stats:
            if not meets_threshold(s):
                skip += 1; continue
            rid = s["restaurant_id"]
            # name from catalog (Mongo) — fetched in the async wrapper, see Step 4
            name = s.get("_name") or rid
            existing = sb.table("finder_receipts").select("receipt_id").eq("restaurant_id", rid).eq("week_start", str(week_start)).execute().data
            receipt_id = existing[0]["receipt_id"] if existing else None
            import uuid
            receipt_id = receipt_id or str(uuid.uuid4())
            url = claim_url_for(receipt_id, rid)
            msg = render_message(name, s, url)
            sb.table("finder_receipts").upsert({
                "receipt_id": receipt_id, "restaurant_id": rid, "week_start": str(week_start),
                "message_text": msg, "claim_url": url, "status": "pending",
            }, on_conflict="restaurant_id,week_start").execute()
            queue.append({"restaurant_id": rid, "name": name, "message": msg, "claim_url": url})
            gen += 1
        return {"generated": gen, "skipped": skip, "queue": queue}
    return await asyncio.to_thread(_run)
```

- [ ] **Step 4:** Add the catalog-name join: before `_run`, fetch `{slug: name}` from Mongo for the qualifying `restaurant_id`s and inject as `s["_name"]` (keeps the SQL pure, name comes from the source of truth).

- [ ] **Step 5:** Admin endpoints in `routes/finder.py`:
  - `GET /finder/admin/receipts?week_start=...&format=json|csv` (`_require_admin`) → list/export the send queue.
  - `GET /finder/claim/{receipt_id}` (PUBLIC) → records `claim_link_clicked` (finder_events: `event_type=claim_link_clicked`, `restaurant_id` from query, props `{receipt_id}`), bumps the receipt status `pending|sent → clicked`, then 302-redirects to the claim flow (`/claim?...`). This is the attribution hop.

- [ ] **Step 6: Run** test → PASS. **Step 7: Commit** — `feat(finder): demand receipt generator + claim-link attribution + admin export`

### Task 10: Claim flow + profile_claim events (B2B lead)

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py` (claim start/complete)
- Modify: `finder-pwa` (a minimal `/claim` route — owner enters phone)

- [ ] **Step 1:** `POST /finder/claim/{receipt_id}/start` → emit `profile_claim_started` (props `{receipt_id}`), set receipt status `claim_started`.
- [ ] **Step 2:** `POST /finder/claim/{receipt_id}/complete` (body: `ownerPhone`) → emit `profile_claim_completed` (props `{receipt_id, owner_phone_present: true}` — store the phone on the receipt row, NOT in event props), set status `claimed`, write `owner_phone` to `finder_receipts`.
- [ ] **Step 3:** Minimal PWA `/claim/:receiptId` route: shows the restaurant + "claim your free profile" + phone input → calls start on mount, complete on submit. Fires `redemption_screen_shown` on view.
- [ ] **Step 4: Commit** — `feat(finder): profile claim flow + claim funnel events (B2B lead capture)`

---

## Phase 4 — Internal dashboard (receipt funnel)

### Task 11: Funnel + trend RPCs

**Files:**
- Create: `sling-agentic-module/supabase/migrations/00028_finder_demand_rpcs.sql`

- [ ] **Step 1: Migration** — two read-only functions:

```sql
-- Receipt funnel for a week: sent -> clicked -> claim_started -> claimed.
CREATE OR REPLACE FUNCTION finder_fn_receipt_funnel(p_week_start date)
RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'total',         count(*),
    'sent',          count(*) FILTER (WHERE status IN ('sent','clicked','claim_started','claimed')),
    'clicked',       count(*) FILTER (WHERE status IN ('clicked','claim_started','claimed')),
    'claim_started', count(*) FILTER (WHERE status IN ('claim_started','claimed')),
    'claimed',       count(*) FILTER (WHERE status = 'claimed'))
  FROM finder_receipts WHERE week_start = p_week_start;
$$;

-- Per-area weekly trend (impressions / poll wins / direction taps), last N weeks.
CREATE OR REPLACE FUNCTION finder_fn_area_weekly_trend(p_weeks int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT s.week_start,
           COALESCE(r.subarea, r.area, 'unknown') AS area,
           sum(s.search_impressions) imp, sum(s.poll_wins) wins, sum(s.direction_taps) dirs
    FROM restaurant_weekly_stats s
    LEFT JOIN finder_restaurants r ON r."finderSlug" = s.restaurant_id  -- if mirrored; else read Mongo app-side
    WHERE s.week_start >= (now() AT TIME ZONE 'Asia/Kolkata')::date - (p_weeks*7)
    GROUP BY 1,2)
  SELECT COALESCE(json_agg(w ORDER BY week_start), '[]'::json) FROM w;
$$;
```

> Note: if the catalog isn't mirrored into Supabase, drop the `LEFT JOIN` and aggregate per `restaurant_id`; the brain endpoint enriches `area` from Mongo. Choose at execution based on whether `finder_restaurants` exists in PG.

- [ ] **Step 2: Apply + spot check** both functions return valid JSON. **Step 3: Commit.**

### Task 12: Dashboard tab (Receipts)

**Files:**
- Modify: brain `routes/finder.py` — `GET /admin/receipt-funnel`, `GET /admin/area-trend` (admin-gated, proxy the RPCs)
- Modify: `server/src/controllers/finderInsights.controller.js` + `server/src/routes/superadmin.routes.js` — proxy both (mirror the existing `funnel` handler pattern)
- Modify: `client/src/api/finderInsights.js` — `getReceiptFunnel`, `getAreaWeeklyTrend`
- Create: `client/src/pages/superadmin/finderInsights/ReceiptsTab.jsx`
- Modify: `client/src/pages/superadmin/FinderInsightsPage.jsx` — register the tab

- [ ] **Step 1:** Brain: two admin GETs returning the RPC JSON.
- [ ] **Step 2:** Node: add `receiptFunnel = makeHandler(getFinderAdmin, '/finder/admin/receipt-funnel')` + an area-trend handler; routes under `requirePermission('finder_analytics')`.
- [ ] **Step 3:** Client API: `getReceiptFunnel = () => get('receipt-funnel')`, `getAreaWeeklyTrend = () => get('area-trend')`.
- [ ] **Step 4:** `ReceiptsTab.jsx` — a table of receipt funnel (`sent → clicked → claim_started → claimed` with conversion %) reading the **same rollup**, plus per-area sparklines of impressions/wins/direction taps. Light admin theme (mirror `FunnelTab.jsx`). **Numbers MUST read from the rollup, never recomputed** (matches the receipts exactly).
- [ ] **Step 5:** Register `{ key:'receipts', label:'Receipts', fetch:getReceiptFunnel, Component:ReceiptsTab }` in the tab registry.
- [ ] **Step 6: Build + commit** — `npx vite build` (client) clean; `feat(superadmin): demand receipt funnel + area trend tab`

---

## Phase 5 — Ship

### Task 13: Full verification + deploy notes

- [ ] **Step 1:** Run the full brain suite — `PYTHONPATH=. .../python -m pytest tests/ -q --ignore=tests/test_boundary.py --ignore=tests/test_zomato_scrape.py` → no NEW failures (the 2 pre-existing env failures are documented).
- [ ] **Step 2:** PWA `npx vitest run` + `npx vite build` clean; client `npx vite build` clean.
- [ ] **Step 3:** End-to-end smoke: do a search → confirm `search_impression` rows for pick+backups; create+decide a poll → confirm `poll_vote`/`poll_won` with `restaurant_id`; run `POST /admin/weekly-rollup` then `GET /admin/receipts?format=json` → a receipt with real numbers; click the claim link → status flips to `clicked`.
- [ ] **Step 4:** Write deploy notes in the PR body: apply migrations `00025`–`00028`; brain restart (loads the cron + new routes); set `RECEIPT_CLAIM_BASE` / threshold envs; PWA + dashboard rebuild.
- [ ] **Step 5:** Use `superpowers:finishing-a-development-branch`.

---

## Self-Review (spec coverage)

- §1 Event schema → Task 1 (cols) + Task 6 (taxonomy). `id/poll_id/viewer_id/result_position` added; `metadata`=`props` (existing name kept, documented). ✅
- §1 Taxonomy (all 18 event types) → Tasks 4, 5, 6. search_impression ✅, poll_won/vote/option_impression ✅, deck/redemption/claim schema-ready ✅.
- §2 Counting rules → impression server-side (Task 4), dedup-at-aggregation (Task 7 SQL `DISTINCT (restaurant,viewer,day)`), one-vote-per-session (Mongo enforces; events append-only), area server-derived + coord-reject (Task 3), batch endpoint + sendBeacon (exists + Task 2). ✅
- §3 Weekly rollup → Tasks 7–8. Monday-IST, idempotent (PK upsert), estimated_people_reached (distinct viewer_id). ✅
- §4 Receipt generator → Task 9. Threshold, template, claim link w/ receipt_id, receipts table, JSON/CSV queue, swappable sender. ✅
- §5 Dashboard → Tasks 11–12. Receipt funnel + per-area/restaurant trend, reads the rollup table (matches receipts). ✅

**Known v1 limitations (documented in code):** `search_impression` counts "returned in response list" not viewport-visible; area-trend RPC join depends on whether the catalog is mirrored to PG (fallback documented in Task 11).
