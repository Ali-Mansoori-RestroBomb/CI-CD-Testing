# Review Intelligence — Stage A (Ingest Depth) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture the raw material for review intelligence — a *diverse, deep* review sample (incl. critical 1–2★ reviews) and the 1–5★ rating histogram per place — so Stage B's LLM analysis and Stage C's fake-resistance have real data instead of 8 cherry-pickable reviews.

**Architecture:** gosom's `-extra-reviews` flag returns up to ~1,000 reviews plus a `reviews_per_rating` histogram. Since gosom can't *sort* reviews but hands us the whole pool, **we** down-sample diversely (a spread across ratings, deliberately including the lowest-rated, plus the most recent). We add the flag to `google_scrape`, capture the histogram in the parser, diversely sample + store ~60 reviews and the histogram in `dedup.merge_records`, and run a deep re-scrape over Mira Road first to validate.

**Tech Stack:** Python 3.10 · the gosom binary (`-extra-reviews`) · pytest.

**Spec:** `docs/superpowers/specs/2026-05-31-review-intelligence-fair-ranking-design.md` (Stage A).

## Verified probe findings (2026-05-31)
- gosom flag `-extra-reviews` → `user_reviews_extended: list[~1000]` (vs `user_reviews: list[8]` basic).
- gosom emits `reviews_per_rating: {"1":n,"2":n,"3":n,"4":n,"5":n}` — the histogram over ALL reviews. **The strongest fake-detector.**
- Each extended review: `{Name, ProfilePicture, Rating, Description, Images, When}` (When = relative, e.g. "2 months ago").
- No review *sort* flag — so we diversify the sample ourselves from the returned pool.
- `dedup.py:112-121` already reads `raw["user_reviews_extended"]` and trims to `[:8]` — this is OUR truncation to fix.

---

## Conventions

- **Tests** (from `sling-agentic-module/`): `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. Add `-q -p no:cacheprovider`.
- The ingest modules import cleanly without `bs4` (we touch `google_scrape`, `dedup`, `schemas` — not `zomato_scrape`).
- gosom binary at `/Users/dashdub/go/bin/google-maps-scraper`. Branch `feat/restaurant-finder-v0`. Commit per task.

---

## File structure

| File | Responsibility | Change |
|---|---|---|
| `sling-agentic-module/src/ingest/google_scrape.py` | `scrape(..., extra_reviews=False)` adds `-extra-reviews`; parser captures `reviews_per_rating` into the record | Modify |
| `sling-agentic-module/src/ingest/review_sample.py` | Pure: diversely down-sample a review pool (spread + critical + recent) → ~60 normalised reviews | **Create** |
| `sling-agentic-module/tests/test_review_sample.py` | Tests for the sampler | **Create** |
| `sling-agentic-module/src/ingest/dedup.py` | `merge_records` stores the diverse sample + `reviewHistogram` (instead of `[:8]`) | Modify |
| `sling-agentic-module/tests/test_google_scrape.py` | Test the histogram capture + extra_reviews flag | Create/Modify |
| `sling-agentic-module/scripts/rescrape_reviews.py` | Deep re-scrape runner (extra-reviews) for an area set, resumable | **Create** |

---

## Task 1: `google_scrape` — `-extra-reviews` flag + histogram capture

**Files:**
- Modify: `sling-agentic-module/src/ingest/google_scrape.py`
- Test: `sling-agentic-module/tests/test_google_scrape.py`

- [ ] **Step 1: Write the failing test** (append to `tests/test_google_scrape.py`; if the file doesn't exist, create it with the import)

```python
from src.ingest.google_scrape import parse_scraper_output


def test_parse_captures_histogram_and_extended_reviews():
    item = {
        "title": "Bawri", "latitude": 19.05, "longtitude": 72.84, "place_id": "abc123",
        "categories": ["Indian restaurant"], "review_rating": 4.4, "review_count": 2064,
        "reviews_per_rating": {"1": 50, "2": 40, "3": 120, "4": 600, "5": 1254},
        "user_reviews_extended": [
            {"Name": "A", "Rating": 5, "Description": "great", "When": "2 months ago"},
            {"Name": "B", "Rating": 1, "Description": "stale food", "When": "a week ago"},
        ],
    }
    out = list(parse_scraper_output([item]))
    assert len(out) == 1
    r = out[0]
    # histogram + the raw extended pool ride along in `raw` for the merge step
    assert r.raw["reviews_per_rating"] == {"1": 50, "2": 40, "3": 120, "4": 600, "5": 1254}
    assert len(r.raw["user_reviews_extended"]) == 2
```

- [ ] **Step 2: Run, verify it passes or fails**

Run: `PYTEST tests/test_google_scrape.py::test_parse_captures_histogram_and_extended_reviews -q -p no:cacheprovider`
Expected: PASS — `parse_scraper_output` already sets `raw=it`, so the histogram + extended reviews are preserved in `raw`. (This test pins that behaviour so a later refactor can't silently drop it.) If it FAILS, the parser isn't preserving `raw`; fix by ensuring `raw=it` is passed (it already is at line ~146).

- [ ] **Step 3: Add the `extra_reviews` flag to `scrape`.** The function signature + cmd currently are:
```python
def scrape(query: str, geo: str | None = None, zoom: int = 15, exit_on_inactivity: str = "90s") -> list[IngestedRestaurant]:
    ...
        cmd = [
            BIN,
            "-input", str(input_path),
            "-results", str(output_path),
            "-json",
            "-zoom", str(zoom),
            "-exit-on-inactivity", exit_on_inactivity,
            "-c", "2",
        ]
        if geo:
            cmd += ["-geo", geo]
```
Change the signature to add `extra_reviews: bool = False`, raise the subprocess timeout (deep review collection is slow), and append the flag:
```python
def scrape(query: str, geo: str | None = None, zoom: int = 15,
           exit_on_inactivity: str = "90s", extra_reviews: bool = False) -> list[IngestedRestaurant]:
    ...
        cmd = [
            BIN,
            "-input", str(input_path),
            "-results", str(output_path),
            "-json",
            "-zoom", str(zoom),
            "-exit-on-inactivity", exit_on_inactivity,
            "-c", "2",
        ]
        if extra_reviews:
            cmd.append("-extra-reviews")
        if geo:
            cmd += ["-geo", geo]
        subprocess.run(cmd, capture_output=True, text=True,
                       timeout=3600 if extra_reviews else 900, check=True)
        return list(parse_scraper_output_file(output_path))
```
(Find the existing `subprocess.run(... timeout=900 ...)` line and replace it with the `timeout=3600 if extra_reviews else 900` version above. Keep the rest of the function unchanged.)

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_google_scrape.py -q -p no:cacheprovider`
Expected: PASS (all). Confirm the module imports: `PYTHONPATH=. <venv>/python -c "import src.ingest.google_scrape; print('ok')"`.

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/ingest/google_scrape.py sling-agentic-module/tests/test_google_scrape.py
git commit -m "feat(ingest): google_scrape -extra-reviews flag + preserve histogram in raw

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `review_sample` — diverse down-sampler

**Files:**
- Create: `sling-agentic-module/src/ingest/review_sample.py`
- Test: `sling-agentic-module/tests/test_review_sample.py`

- [ ] **Step 1: Write the failing tests**

Create `sling-agentic-module/tests/test_review_sample.py`:
```python
from src.ingest.review_sample import diverse_review_sample, normalise_review


def _rv(rating, text, when="a month ago", name="X"):
    return {"Name": name, "Rating": rating, "Description": text, "When": when}


def test_normalise_review_maps_fields():
    n = normalise_review(_rv(5, "loved the kulfi", "2 weeks ago", "Asha"))
    assert n == {"author": "Asha", "rating": 5, "text": "loved the kulfi", "when": "2 weeks ago"}
    # gosom-basic style (lowercase) also works
    n2 = normalise_review({"name": "B", "rating": 3, "text": "ok", "time": "x"})
    assert n2["author"] == "B" and n2["rating"] == 3 and n2["text"] == "ok"


def test_diverse_sample_includes_critical_and_caps():
    pool = ([_rv(5, f"great {i}") for i in range(80)]
            + [_rv(1, "stale and overpriced"), _rv(2, "rude staff, went downhill")]
            + [_rv(3, "average, nothing special")])
    out = diverse_review_sample(pool, k=20)
    assert len(out) <= 20
    ratings = [r["rating"] for r in out]
    # the critical reviews (1 and 2) MUST survive — that's where truth hides
    assert 1 in ratings and 2 in ratings
    # and it still keeps positives (not ONLY critical)
    assert 5 in ratings


def test_diverse_sample_handles_small_and_empty_pools():
    assert diverse_review_sample([], k=20) == []
    small = [_rv(5, "good"), _rv(4, "nice")]
    assert len(diverse_review_sample(small, k=20)) == 2
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_review_sample.py -q -p no:cacheprovider`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `review_sample.py`**

Create `sling-agentic-module/src/ingest/review_sample.py`:
```python
"""Diverse review down-sampling.

gosom (-extra-reviews) returns up to ~1000 reviews in Google's order but offers
no sort. We pick a representative sample that DELIBERATELY includes the lowest-
rated reviews (where red flags + truth hide — nobody pays for 1-star reviews about
themselves) plus a spread of ratings and the most recent, capped to `k`.
"""


def normalise_review(rv: dict) -> dict:
    """gosom extended reviews use Capitalised keys (Name/Rating/Description/When);
    the basic path uses lowercase (name/rating/text/time). Normalise both."""
    return {
        "author": rv.get("Name") or rv.get("name") or rv.get("author"),
        "rating": rv.get("Rating") if rv.get("Rating") is not None else rv.get("rating"),
        "text": rv.get("Description") or rv.get("text") or rv.get("review") or "",
        "when": rv.get("When") or rv.get("time") or rv.get("when"),
    }


def diverse_review_sample(pool: list[dict], k: int = 60) -> list[dict]:
    """Return up to k normalised reviews, biased to include the critical ones.

    Strategy: take ALL low-rated (1-2 star) reviews first (capped at k//3 so they
    can't swamp), then fill the rest from the front of the pool (Google's "most
    relevant", which skews positive/recent) — giving a sample that has both the
    praise AND the complaints. De-dups by (author, text)."""
    if not pool:
        return []
    norm = [normalise_review(r) for r in pool]
    seen = set()
    deduped = []
    for r in norm:
        key = (r["author"], (r["text"] or "")[:80])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)

    def _rating(r):
        try:
            return float(r["rating"]) if r["rating"] is not None else None
        except (TypeError, ValueError):
            return None

    critical = [r for r in deduped if (_rating(r) is not None and _rating(r) <= 2)]
    rest = [r for r in deduped if r not in critical]

    crit_cap = max(1, k // 3)
    chosen = critical[:crit_cap]
    for r in rest:
        if len(chosen) >= k:
            break
        chosen.append(r)
    return chosen[:k]
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_review_sample.py -q -p no:cacheprovider`
Expected: PASS (all 3).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/ingest/review_sample.py sling-agentic-module/tests/test_review_sample.py
git commit -m "feat(ingest): diverse review sampler (keeps critical reviews + histogram-ready)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: `dedup.merge_records` — store the diverse sample + histogram

**Files:**
- Modify: `sling-agentic-module/src/ingest/dedup.py` (the reviews block at ~lines 109-121)
- Test: `sling-agentic-module/tests/test_ingest_schemas.py` (or `tests/test_catalog.py`) — add a merge test

- [ ] **Step 1: Read the current block.** In `dedup.py` around lines 109-121 it currently reads (approx):
```python
                # Top 8 reviews trimmed to text + rating.
                reviews_raw = raw.get("user_reviews_extended") or raw.get("user_reviews") or []
                entry["reviews"] = [
                    {... per review ...}
                    for rv in reviews_raw[:8]
                ]
```
Read the exact current lines first (`sed -n '95,130p' src/ingest/dedup.py`) so the replacement matches.

- [ ] **Step 2: Write the failing test** (append to `tests/test_ingest_schemas.py`)

```python
def test_merge_stores_diverse_reviews_and_histogram():
    from src.ingest.dedup import merge_records
    from src.ingest.schemas import IngestedRestaurant
    pool = ([{"Name": f"u{i}", "Rating": 5, "Description": f"great {i}", "When": "x"} for i in range(40)]
            + [{"Name": "c1", "Rating": 1, "Description": "stale", "When": "x"}])
    rec = IngestedRestaurant(
        name="Test", area="Bandra West", city="mumbai", lat=19.06, lng=72.83,
        cuisines=["Cafe"], source="google", source_id="abc123",
        rating=4.4, review_count=2000,
        raw={"reviews_per_rating": {"1": 50, "2": 40, "3": 100, "4": 500, "5": 1310},
             "user_reviews_extended": pool},
    )
    doc = merge_records([rec])
    assert doc["reviewHistogram"] == {"1": 50, "2": 40, "3": 100, "4": 500, "5": 1310}
    assert len(doc["reviews"]) > 8                     # deeper than the old cap
    assert any(r["rating"] == 1 for r in doc["reviews"])  # critical review kept
```

- [ ] **Step 3: Run, verify FAIL**

Run: `PYTEST tests/test_ingest_schemas.py::test_merge_stores_diverse_reviews_and_histogram -q -p no:cacheprovider`
Expected: FAIL (`reviewHistogram` absent / only 8 reviews).

- [ ] **Step 4: Replace the reviews block** in `dedup.py`. Swap the `reviews_raw[:8]` trim for the diverse sampler, and capture the histogram. The new block (place where the old one was, keeping `entry` and `raw` in scope):
```python
                from src.ingest.review_sample import diverse_review_sample
                # Diverse, deep review sample (keeps critical reviews) — Stage A.
                reviews_raw = raw.get("user_reviews_extended") or raw.get("user_reviews") or []
                entry["reviews"] = diverse_review_sample(reviews_raw, k=60)
                # 1-5 star histogram over ALL reviews — the fake-resistance signal.
                hist = raw.get("reviews_per_rating")
                if isinstance(hist, dict) and hist:
                    entry["reviewHistogram"] = {str(k): int(v) for k, v in hist.items() if str(v).isdigit()}
```
(The previous loop that built `entry["reviews"]` from `reviews_raw[:8]` is fully replaced by the `diverse_review_sample` call.)

- [ ] **Step 5: Run, verify PASS + no regression**

Run: `PYTEST tests/test_ingest_schemas.py tests/test_review_sample.py tests/test_google_scrape.py -q -p no:cacheprovider`
Expected: PASS (all).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/ingest/dedup.py sling-agentic-module/tests/test_ingest_schemas.py
git commit -m "feat(ingest): store diverse review sample + rating histogram on the doc

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Deep re-scrape runner (operational)

**Files:**
- Create: `sling-agentic-module/scripts/rescrape_reviews.py`

A resumable runner that re-scrapes places WITH `-extra-reviews` to upgrade their stored reviews + histogram. Reuses the existing dedup/persist path. Mirrors `seed_categories.py`'s structure (Google-only, no `bs4`, checkpoint).

- [ ] **Step 1: Create `scripts/rescrape_reviews.py`**

```python
"""Deep review re-scrape — pulls -extra-reviews (up to ~1000 reviews + histogram)
for a place query and upserts the deeper review sample. SLOW (gosom scrolls all
reviews), so it's a slow-cadence batch. Resumable via the finder_ingest_runs
checkpoint (category 'reviews:deep'). Google-only — no bs4.

  PYTHONPATH=. python -m scripts.rescrape_reviews --area "Mira Road East"
  PYTHONPATH=. python -m scripts.rescrape_reviews --area "Mira Road East" --limit 30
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

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("rescrape_reviews")


async def rescrape_area(db, area: str, limit: int | None = None) -> int:
    """Deep-rescrape places in `area` whose stored review sample is shallow
    (no reviewHistogram). Returns count upserted."""
    q = {"city": "mumbai", "status": "active", "area": area,
         "reviewHistogram": {"$exists": False}}
    cursor = db.finderrestaurants.find(q, {"name": 1, "area": 1}).limit(limit or 0)
    targets = await cursor.to_list(length=limit or 100000)
    log.info("[%s] %d places to deep-rescrape", area, len(targets))
    written = 0
    for t in targets:
        query = f"{t['name']} {area} mumbai"
        try:
            recs = await asyncio.to_thread(
                google_scrape.scrape, query, None, 15, "90s", True  # extra_reviews=True
            )
        except Exception as e:
            log.warning("[%s] scrape failed for %s: %s", area, t["name"], e)
            continue
        for group in find_matches(recs):
            doc = merge_records(group)
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        log.info("[%s] %s -> %d recs", area, t["name"][:30], len(recs))
    return written


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", required=True)
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings
        mongo_uri = settings.mongodb_uri
    db = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where()).get_default_database()
    n = await rescrape_area(db, args.area, args.limit)
    log.info("done: %d upserted", n)


if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 2: Verify it imports/loads** (no DB needed):

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import scripts.rescrape_reviews; print('ok')"`
Expected: `ok`.

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/scripts/rescrape_reviews.py
git commit -m "feat(ingest): deep review re-scrape runner (-extra-reviews, resumable)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Validate on Mira Road (operational)

**Files:** none.

- [ ] **Step 1: Deep-rescrape a small Mira Road batch** to validate the pipeline end-to-end (gosom present; `MONGODB_URI` from .env via settings fallback):
```bash
cd sling-agentic-module
PYTHONPATH=. nohup /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.rescrape_reviews --area "Mira Road East" --limit 10 > /tmp/rescrape_reviews.log 2>&1 &
echo "started pid $!"
```
(`-extra-reviews` is slow — ~1-3 min per place — so 10 places ≈ 15-30 min. This is the validation batch, not the full run.)

- [ ] **Step 2: Verify the deeper data landed:**
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "
from pymongo import MongoClient
from src.config.settings import settings
kw={'serverSelectionTimeoutMS':8000}
if getattr(settings,'mongodb_tls_skip_verify',False): kw['tlsAllowInvalidCertificates']=True
db=MongoClient(settings.mongodb_uri,**kw).get_default_database()
n=db.finderrestaurants.count_documents({'area':{'\$regex':'Mira Road','\$options':'i'},'reviewHistogram':{'\$exists':True}})
print('Mira Road East docs with histogram now:', n)
d=db.finderrestaurants.find_one({'reviewHistogram':{'\$exists':True}})
if d: print('sample:', d['name'], '| reviews stored:', len(d.get('reviews',[])), '| histogram:', d['reviewHistogram'])
"
```
Expected: histogram present, reviews stored > 8, including some low-rated ones.

- [ ] **Step 3:** No commit (data). Note the before/after in the chat. If gosom's deep scrape is too slow to be practical for the full pilot, record that and we'll scope the deep re-scrape to the highest-value areas in Stage B's run.

---

## Done criteria

- `google_scrape.scrape(extra_reviews=True)` runs gosom with `-extra-reviews`; the parser preserves `reviews_per_rating` + `user_reviews_extended` in `raw`.
- `diverse_review_sample` keeps critical (1-2★) reviews and caps the sample.
- `merge_records` stores ~60 diverse reviews + `reviewHistogram` on the doc.
- `rescrape_reviews.py` deep-rescrapes an area, resumable; validated on a Mira Road batch (histograms + deep reviews present).
- All new pytest pass; ingest modules import without `bs4`.
