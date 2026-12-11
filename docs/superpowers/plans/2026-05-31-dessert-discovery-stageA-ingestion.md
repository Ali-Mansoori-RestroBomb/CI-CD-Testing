# Dessert Discovery — Stage A (Category Ingestion) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pull the Google Maps place-types the main "restaurants" scrape misses (ice cream, dessert, falooda, street food, cafe, …) into the catalog, via a resumable category-backfill seeder, validated on a pilot of MMR + dense areas.

**Architecture:** A new standalone seeder module `scripts/seed_categories.py` scrapes each missing category per area through the existing **Google → dedup → persist** pipeline (it imports only `google_scrape`/`dedup`/`persist`/`promo_filter` — NOT the Zomato path, which needs `bs4` and is irrelevant here). A `finder_ingest_runs` checkpoint collection makes a long batch resumable and idempotent (upserts merge into existing docs).

**Tech Stack:** Python 3.10 · motor/mongomock_motor · the `gosom` Google-Maps-scraper binary (present at `/Users/dashdub/go/bin/google-maps-scraper`) · pytest.

**Spec:** `docs/superpowers/specs/2026-05-31-dessert-latenight-discovery-design.md` (Stage A).

---

## Conventions

- **Tests** (run from `sling-agentic-module/`): `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. Add `-q -p no:cacheprovider`.
- The new module must import cleanly **without `bs4`** — do NOT import `seed_mumbai_catalog` or `zomato_scrape`.
- Verified signatures: `google_scrape.scrape(query: str, geo=None, zoom=15, exit_on_inactivity="90s") -> list[IngestedRestaurant]`; `find_matches(records) -> list[list]`; `merge_records(group) -> dict`; `async upsert_restaurant(collection, doc) -> dict`; `is_promoted(record, source) -> bool`.
- Branch `feat/restaurant-finder-v0`. Commit after each task.

---

## File structure

| File | Responsibility | Change |
|---|---|---|
| `sling-agentic-module/scripts/seed_categories.py` | Category constants, pilot-area list, checkpoint helpers, `seed_area_categories`, CLI | **Create** |
| `sling-agentic-module/tests/test_seed_categories.py` | Unit tests (constants, checkpoint, seeder loop) | **Create** |
| `sling-agentic-module/scripts/check_category_coverage.py` | Before/after coverage report for an area | **Create** |

---

## Task 1: Module skeleton — constants + checkpoint helpers

**Files:**
- Create: `sling-agentic-module/scripts/seed_categories.py`
- Test: `sling-agentic-module/tests/test_seed_categories.py`

- [ ] **Step 1: Write the failing tests**

Create `sling-agentic-module/tests/test_seed_categories.py`:
```python
import asyncio
from mongomock_motor import AsyncMongoMockClient
from scripts.seed_categories import (
    CATEGORY_QUERIES, PILOT_AREAS, _is_done, _mark_done,
)


def test_category_and_pilot_constants():
    # headline gaps must be present
    for c in ["ice cream", "dessert", "falooda", "street food", "chaat", "coffee shop"]:
        assert c in CATEGORY_QUERIES
    # adequately-covered types must NOT be re-scraped
    for c in ["bar", "burger", "seafood"]:
        assert c not in CATEGORY_QUERIES
    # pilot covers MMR + dense
    assert "Mira Road East" in PILOT_AREAS
    assert "Bandra West" in PILOT_AREAS


def test_checkpoint_roundtrip():
    db = AsyncMongoMockClient()["restrobomb"]

    async def go():
        assert not await _is_done(db, "Mira Road", "ice cream")
        await _mark_done(db, "Mira Road", "ice cream", 5)
        assert await _is_done(db, "Mira Road", "ice cream")
        assert not await _is_done(db, "Mira Road", "dessert")   # different category
        assert not await _is_done(db, "Bandra West", "ice cream")  # different area
    asyncio.run(go())
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_seed_categories.py -q -p no:cacheprovider`
Expected: FAIL (cannot import `scripts.seed_categories`).

- [ ] **Step 3: Create the module with constants + checkpoint helpers**

Create `sling-agentic-module/scripts/seed_categories.py`:
```python
"""Category backfill seeder.

The main catalog seed (`scripts/seed_mumbai_catalog.py`) scrapes only
"restaurants in {area}", which on Google Maps EXCLUDES ice-cream/dessert/
falooda/street-food/cafe place-types. This seeder backfills those categories
per area through the same Google -> dedup -> persist pipeline.

Google source ONLY — it deliberately does NOT import the Zomato path
(`zomato_scrape` needs `bs4`) or Instagram. A per-(area, category) checkpoint in
`finder_ingest_runs` makes long batches resumable; upserts are idempotent.
"""
import argparse
import asyncio
import logging
import os
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import google_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant
from src.ingest.promo_filter import is_promoted

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("seed_categories")

# Google Maps place-types the "restaurants" scrape misses. Ordered by night-craving
# value. Measured coverage gaps (2026-05-31). Adequately-covered types
# (bar/pub 14%, burger/QSR 14%, seafood, south indian) are intentionally absent.
CATEGORY_QUERIES = [
    # sweet / dessert
    "ice cream", "dessert", "falooda", "ice cream cake", "cafe", "coffee shop",
    "bakery", "juice and shakes", "sweet shop",
    # street food
    "street food", "chaat", "vada pav", "pav bhaji",
    # quick eats
    "sandwich and rolls", "frankie", "pizza", "food court",
    # value / home-style
    "thali", "mess and tiffin",
    # nightlife
    "hookah lounge",
]

# Pilot = all MMR areas + the top dense zones. Validate Mira Road, then go citywide
# (just pass a wider area list — no code change).
PILOT_AREAS = [
    # MMR (Mira Road / Bhayander / Vasai-Virar / Thane belt)
    "Mira Road", "Mira Road East", "Kashimira", "Bhayander West", "Bhayander East",
    "Bhayandar Pada", "Uttan", "Naigaon", "Vasai West", "Vasai Road", "Virar West",
    "Nalasopara West", "Nalasopara East", "Thane West", "Thane East", "Ghodbunder Road",
    # dense destinations
    "Bandra West", "Bandra East", "Khar West", "Andheri West", "Andheri East",
    "Juhu", "Versova", "Lokhandwala", "Powai", "Lower Parel", "Worli", "Colaba",
    "Fort", "Dadar West", "Vile Parle", "Santacruz West", "Bandra Kurla Complex",
    "Matunga", "Ghatkopar West",
]

_RUNS = "finder_ingest_runs"


async def _is_done(db, area: str, category: str) -> bool:
    """True if this (area, category) pair was already scraped (checkpointed)."""
    return await db[_RUNS].find_one({"area": area, "category": category}) is not None


async def _mark_done(db, area: str, category: str, count: int) -> None:
    """Record a completed (area, category) scrape so a resumed batch skips it."""
    await db[_RUNS].update_one(
        {"area": area, "category": category},
        {"$set": {
            "area": area, "category": category, "count": count,
            "completedAt": datetime.now(timezone.utc).isoformat(),
        }},
        upsert=True,
    )
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_seed_categories.py -q -p no:cacheprovider`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/scripts/seed_categories.py sling-agentic-module/tests/test_seed_categories.py
git commit -m "feat(ingest): category seeder skeleton — constants + checkpoint

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `seed_area_categories` — the scrape→dedup→persist loop

**Files:**
- Modify: `sling-agentic-module/scripts/seed_categories.py`
- Test: `sling-agentic-module/tests/test_seed_categories.py` (append)

- [ ] **Step 1: Write the failing test** (append)

```python
from unittest.mock import patch, AsyncMock, MagicMock
from scripts.seed_categories import seed_area_categories


def test_seed_area_categories_scrapes_each_checkpoints_and_skips_done():
    db = AsyncMongoMockClient()["restrobomb"]
    fake_rec = MagicMock()
    queries = []

    def fake_scrape(q, *a, **k):
        queries.append(q)
        return [fake_rec]

    async def go():
        with patch("scripts.seed_categories.google_scrape.scrape", side_effect=fake_scrape), \
             patch("scripts.seed_categories.is_promoted", return_value=False), \
             patch("scripts.seed_categories.find_matches", return_value=[[fake_rec]]), \
             patch("scripts.seed_categories.merge_records", return_value={"finderSlug": "x", "name": "X"}), \
             patch("scripts.seed_categories.upsert_restaurant", new=AsyncMock()):
            total = await seed_area_categories(db, "Mira Road East")
            # one upsert per category, correct query strings, all checkpointed
            assert total == len(CATEGORY_QUERIES)
            assert "ice cream in Mira Road East mumbai" in queries
            assert "street food in Mira Road East mumbai" in queries
            assert await _is_done(db, "Mira Road East", "ice cream")

            # second run: everything is checkpointed → no scrapes, zero upserts
            queries.clear()
            total2 = await seed_area_categories(db, "Mira Road East")
            assert total2 == 0
            assert queries == []

            # force=True re-scrapes
            queries.clear()
            total3 = await seed_area_categories(db, "Mira Road East", force=True)
            assert total3 == len(CATEGORY_QUERIES)
            assert len(queries) == len(CATEGORY_QUERIES)
    asyncio.run(go())


def test_seed_area_categories_skips_a_failed_scrape_without_aborting():
    db = AsyncMongoMockClient()["restrobomb"]
    calls = {"n": 0}

    def flaky(q, *a, **k):
        calls["n"] += 1
        if "ice cream" in q:
            raise RuntimeError("gosom boom")
        return [MagicMock()]

    async def go():
        with patch("scripts.seed_categories.google_scrape.scrape", side_effect=flaky), \
             patch("scripts.seed_categories.is_promoted", return_value=False), \
             patch("scripts.seed_categories.find_matches", return_value=[[MagicMock()]]), \
             patch("scripts.seed_categories.merge_records", return_value={"finderSlug": "y", "name": "Y"}), \
             patch("scripts.seed_categories.upsert_restaurant", new=AsyncMock()):
            total = await seed_area_categories(db, "Mira Road East")
        # failed category not checkpointed (so a resume retries it), others succeed
        assert not await _is_done(db, "Mira Road East", "ice cream")
        assert await _is_done(db, "Mira Road East", "dessert")
        assert total == len(CATEGORY_QUERIES) - 1
    asyncio.run(go())
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_seed_categories.py -q -p no:cacheprovider`
Expected: FAIL (cannot import `seed_area_categories`).

- [ ] **Step 3: Implement `seed_area_categories`** — append to `scripts/seed_categories.py`:
```python
async def seed_area_categories(db, area: str, force: bool = False) -> int:
    """Scrape every missing category for one area through the Google -> dedup ->
    persist pipeline. Skips (area, category) pairs already checkpointed unless
    `force`. A single failed category is logged and skipped (NOT checkpointed, so a
    resume retries it) and never aborts the rest. Returns total docs upserted."""
    total = 0
    for cat in CATEGORY_QUERIES:
        if not force and await _is_done(db, area, cat):
            log.info("[%s/%s] skip (already done)", area, cat)
            continue
        query = f"{cat} in {area} mumbai"
        try:
            records = await asyncio.to_thread(google_scrape.scrape, query, None, 15, "90s")
        except Exception as e:
            log.warning("[%s/%s] scrape failed, will retry next run: %s", area, cat, e)
            continue
        records = [r for r in records if not is_promoted(r, "google")]
        groups = find_matches(records)
        written = 0
        for group in groups:
            doc = merge_records(group)
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        await _mark_done(db, area, cat, written)
        total += written
        log.info("[%s/%s] %d scraped -> %d upserted", area, cat, len(records), written)
    return total
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_seed_categories.py -q -p no:cacheprovider`
Expected: PASS (all 4).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/scripts/seed_categories.py sling-agentic-module/tests/test_seed_categories.py
git commit -m "feat(ingest): seed_area_categories — resumable per-category backfill

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: CLI runner

**Files:**
- Modify: `sling-agentic-module/scripts/seed_categories.py`

CLI is integration glue (mongo client + arg routing) — verified by running it, not a unit test.

- [ ] **Step 1: Append the CLI** to `scripts/seed_categories.py`:
```python
def pilot_areas() -> list[str]:
    return list(PILOT_AREAS)


async def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill missing Google categories.")
    parser.add_argument("--area", help="Single area to backfill")
    parser.add_argument("--pilot", action="store_true", help="Run all PILOT_AREAS (MMR + dense)")
    parser.add_argument("--force", action="store_true", help="Re-run already-checkpointed pairs")
    parser.add_argument("--list-pilot", action="store_true", help="Print the pilot area list and exit")
    args = parser.parse_args()

    if args.list_pilot:
        print(f"{len(PILOT_AREAS)} pilot areas:")
        for a in PILOT_AREAS:
            print(" ", a)
        return

    # Sling keeps MONGODB_URI in .env (pydantic-settings), not os.environ — fall
    # back to settings so the runner works without an explicit export.
    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings
        mongo_uri = settings.mongodb_uri
    if not mongo_uri:
        parser.error("MONGODB_URI not set")
    client = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where())
    db = client.get_default_database()

    areas = PILOT_AREAS if args.pilot else ([args.area] if args.area else None)
    if not areas:
        parser.error("specify --area, --pilot, or --list-pilot")

    grand = 0
    for area in areas:
        try:
            n = await seed_area_categories(db, area, force=args.force)
            grand += n
            log.info("[%s] done, %d upserted", area, n)
        except Exception as e:
            log.error("[%s] crashed: %s", area, e)
    log.info("category backfill complete: %d areas, %d total upserts", len(areas), grand)


if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 2: Verify the module + CLI load** (no DB needed for `--list-pilot`):

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.seed_categories --list-pilot`
Expected: prints "35 pilot areas:" followed by the list (Mira Road East, Bandra West, …).

- [ ] **Step 3: Re-run the unit tests** (ensure the appended CLI didn't break imports):

Run: `PYTEST tests/test_seed_categories.py -q -p no:cacheprovider`
Expected: PASS (all).

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/scripts/seed_categories.py
git commit -m "feat(ingest): category seeder CLI (--area/--pilot/--force/--list-pilot)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Coverage-check tool (before/after verification)

**Files:**
- Create: `sling-agentic-module/scripts/check_category_coverage.py`

- [ ] **Step 1: Create the script:**
```python
"""Print dessert/street-food category coverage for an area — run before & after a
category backfill to see the gap close.

  PYTHONPATH=. python -m scripts.check_category_coverage --area "Mira Road East"
  PYTHONPATH=. python -m scripts.check_category_coverage --mmr   # whole twin-city
"""
import argparse
from pymongo import MongoClient
from src.config.settings import settings

_CHECKS = {
    "ice cream": r"ice\s*cream",
    "dessert": r"dessert",
    "falooda": r"falooda",
    "cafe/coffee": r"\bcafe\b|café|coffee",
    "bakery/cake": r"bakery|cake|pastry",
    "street food/chaat": r"chaat|street food|vada pav|pav bhaji|bhel",
    "juice/shake": r"juice|shake|smoothie",
    "sweets/mithai": r"mithai|sweet shop|halwai",
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", help="Exact area, e.g. 'Mira Road East'")
    ap.add_argument("--mmr", action="store_true", help="Whole Mira/Bhayander twin-city")
    args = ap.parse_args()

    kw = {"serverSelectionTimeoutMS": 8000}
    if getattr(settings, "mongodb_tls_skip_verify", False):
        kw["tlsAllowInvalidCertificates"] = True
    col = MongoClient(settings.mongodb_uri, **kw).get_default_database().finderrestaurants

    base = {"city": "mumbai", "status": "active"}
    if args.mmr:
        base["area"] = {"$regex": r"mira\s*bhayand[ae]r|mira\s*road|bhayand[ae]r", "$options": "i"}
        label = "Mira/Bhayander"
    elif args.area:
        base["area"] = args.area
        label = args.area
    else:
        ap.error("specify --area or --mmr")

    total = col.count_documents(base)
    print(f"{label}: {total} active docs")
    for name, rx in _CHECKS.items():
        n = col.count_documents({**base, "cuisines": {"$regex": rx, "$options": "i"}})
        print(f"  {name:20s}: {n}")


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Run it for the pilot baseline** (records the "before"):

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.check_category_coverage --mmr`
Expected: prints the current low counts (ice cream ~1, falooda 0, etc.) — capture this as the baseline.

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/scripts/check_category_coverage.py
git commit -m "feat(ingest): category coverage check tool

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: gosom smoke + kick off the pilot backfill (operational)

**Files:** none (operational; needs the `gosom` binary at `/Users/dashdub/go/bin/google-maps-scraper` — confirmed present. `MONGODB_URI` comes from sling's `.env` via the settings fallback added in Task 3, so no export is needed).

- [ ] **Step 1: Single-category smoke** — prove gosom returns category-specific results for ONE area before the long run:

Run (from `sling-agentic-module/`):
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "
import asyncio
from src.ingest import google_scrape
recs = asyncio.run(asyncio.to_thread(google_scrape.scrape, 'ice cream in Mira Road East mumbai', None, 15, '90s'))
print('records:', len(recs))
for r in recs[:8]:
    print(' -', r.name, '|', r.cuisines)
"
```
Expected: a non-empty list including ice-cream parlors (Naturals / Creamchills / Frozen Bottle-type names). If empty or clearly wrong, STOP and rephrase that category before the full run (per the spec's gosom-coverage risk).

- [ ] **Step 2: Run the pilot backfill in the background** (it's multi-hour; gosom recommends low concurrency, so this runs areas sequentially):

Run:
```bash
cd sling-agentic-module
PYTHONPATH=. nohup /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.seed_categories --pilot > /tmp/seed_categories.log 2>&1 &
echo "pilot backfill started, pid $!"
```
Monitor: `tail -f /tmp/seed_categories.log` shows per-(area, category) counts. Mira Road areas come first. The checkpoint means it can be killed and re-run to resume.

- [ ] **Step 3: Verify the gap closed** (after Mira Road areas finish — doesn't need the whole batch):

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.check_category_coverage --mmr`
Expected: ice cream / falooda / street food counts substantially higher than the Task 4 baseline; the named chains (Naturals, Frozen Bottle, etc.) now resolvable. Spot-check with `--area "Mira Road East"`.

- [ ] **Step 4:** No commit (data only). Note the before/after counts in the chat so the coverage win is recorded.

---

## Done criteria

- `scripts/seed_categories.py` backfills all missing categories per area, resumable via `finder_ingest_runs`, idempotent, Google-only (imports without `bs4`).
- Unit tests cover constants, checkpoint roundtrip, the seeder loop (queries/upserts/skip-done/force), and failure isolation.
- `--list-pilot` and the coverage-check tool run.
- gosom smoke returns real ice-cream places; the pilot backfill is running; Mira/Bhayander dessert coverage measurably rises from the baseline.
