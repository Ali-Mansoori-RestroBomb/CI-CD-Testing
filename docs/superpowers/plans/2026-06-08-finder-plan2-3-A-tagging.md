# Finder Plan 2/3-A — Cost-Free Rules Tagging Pass (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Derive dish / dietary / category tags for the finder catalog by deterministic rules over the data we already have (reviews + Google about-panel + name + cuisines) — **zero LLM cost** — written to `attributes.derived.*` without ever clobbering the v7 LLM enrichment. This is the data foundation for Plan 2 (retrieval) and Plan 3 (dietary gates).

**Architecture:** Pure derivation functions in `src/ingest/derive_tags.py` (no DB/LLM/network — unit-testable over fixture docs), reusing `query_understanding.DISH_DICTIONARY`. A thin batch runner `scripts/derive_tags.py` reads Mongo, builds a no-clobber `$set` of `attributes.derived`, and applies it (dry-run default, idempotent). A `enriched_or_derived(doc, field)` reader lets downstream code prefer the LLM field and fall back to the derived one.

**Tech Stack:** Python 3.11, motor (batch only), pytest. No new deps.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-plan2-3-tagging-retrieval-dietary-design.md` (§3 Workstream A).

**Data shapes (verified on the live catalog 2026-06-08):**
- `doc["sources"]["google"]["reviews"]` = list of `{"author","rating","text","when"}` (~60 per doc; 74% of docs have them).
- `doc["sources"]["google"]["attributes"]` = about-panel parse, keys incl. `serviceOptions, dietary, servesAlcohol, atmosphere, crowd, …` (34% of docs). `dietary` (when present) is a list like `["vegetarian_options","vegan_options"]`.
- `doc["cuisines"]` = Google categories (100%). `doc["name"]` (100%).

**Test env:** run from the worktree's `sling-agentic-module/` with the brain venv python; pure-function tests need no DB/LLM:
`PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -v`

---

## File Structure

- Create `src/ingest/derive_tags.py` — all pure derivation: `derive_dishes`, `derive_dietary`, `derive_categories`, `derive_tags`, `enriched_or_derived`, plus the keyword/category constants. One responsibility: turn a doc's existing fields into derived tags.
- Create `scripts/derive_tags.py` — batch runner (select active docs, `build_derived_update(doc)` → `$set`, apply via motor; `--dry-run` default, `--apply`, `--area-regex`, `--limit`).
- Create `tests/test_derive_tags.py` — pure-function unit tests over fixture docs.

---

## Task 1: `derive_dishes` — must_try / signature from review mentions

**Files:**
- Create: `src/ingest/derive_tags.py`
- Test: `tests/test_derive_tags.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_derive_tags.py`:

```python
from src.ingest.derive_tags import derive_dishes

VOCAB = ["chicken biryani", "biryani", "mutton biryani", "butter chicken", "dal makhani", "paneer tikka"]
REVIEWS = [
    {"text": "The chicken biryani here is the best, came for biryani again", "rating": 5},
    {"text": "Loved the biryani and the butter chicken", "rating": 5},
    {"text": "biryani was good, dal makhani too", "rating": 4},
    {"text": "Nice ambience, great service", "rating": 4},  # names no dish
]


def test_must_try_is_the_most_mentioned_dish():
    out = derive_dishes(REVIEWS, VOCAB)
    # 'biryani' appears in 3 reviews → most mentioned
    assert out["must_try_dish"] == "biryani"


def test_signature_dishes_are_those_mentioned_at_least_twice():
    out = derive_dishes(REVIEWS, VOCAB, min_mentions=2)
    assert "biryani" in out["signature_dishes"]
    # butter chicken (1) and dal makhani (1) are below the threshold
    assert "dal makhani" not in out["signature_dishes"]


def test_review_dish_count_counts_reviews_naming_any_dish():
    out = derive_dishes(REVIEWS, VOCAB)
    assert out["review_dish_count"] == 3  # the 4th names no dish


def test_no_reviews_is_empty():
    out = derive_dishes([], VOCAB)
    assert out == {"signature_dishes": [], "must_try_dish": None, "review_dish_count": 0}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -v`
Expected: FAIL — `ModuleNotFoundError: src.ingest.derive_tags`.

- [ ] **Step 3: Write the implementation**

Create `src/ingest/derive_tags.py`:

```python
"""Cost-free rules derivation of dish / dietary / category tags from data we
already have (reviews + Google about-panel + name + cuisines). Pure functions —
no DB, no LLM, no network. Output goes under attributes.derived.* and NEVER
overwrites the v7 LLM enrichment (see scripts/derive_tags.py)."""
from collections import Counter

DERIVED_VERSION = 1


def derive_dishes(reviews: list[dict], dish_vocab, min_mentions: int = 2) -> dict:
    """Count how many reviews mention each dish (case-insensitive substring).
    must_try_dish = the single most-mentioned dish; signature_dishes = dishes
    mentioned in >= min_mentions reviews (most-mentioned first). Substring match
    is fine here — the vocab is curated, mostly-distinctive dish names."""
    vocab = [d.lower() for d in dish_vocab if d]
    counts: Counter = Counter()
    reviews_with_a_dish = 0
    for r in (reviews or []):
        text = (r.get("text") or "").lower()
        if not text:
            continue
        named = {d for d in vocab if d in text}
        if named:
            reviews_with_a_dish += 1
            counts.update(named)
    if not counts:
        return {"signature_dishes": [], "must_try_dish": None, "review_dish_count": 0}
    ordered = [d for d, _ in counts.most_common()]
    signature = [d for d in ordered if counts[d] >= min_mentions]
    return {
        "signature_dishes": signature,
        "must_try_dish": ordered[0],
        "review_dish_count": reviews_with_a_dish,
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -v`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ingest/derive_tags.py tests/test_derive_tags.py
git commit -m "feat(finder): derive_dishes — must_try/signature from review mentions (cost-free)"
```

---

## Task 2: `derive_dietary` — veg/jain/vegan/halal from cuisines + about + name + reviews

**Files:**
- Modify: `src/ingest/derive_tags.py`
- Test: `tests/test_derive_tags.py`

- [ ] **Step 1: Write the failing test**

Append to `tests/test_derive_tags.py`:

```python
from src.ingest.derive_tags import derive_dietary


def test_pure_veg_from_google_cuisine():
    doc = {"name": "Sharma Bhojnalaya", "cuisines": ["Vegetarian restaurant", "North Indian restaurant"],
           "sources": {"google": {}}}
    out = derive_dietary(doc)
    assert "pure_veg" in out["dietary_nuance"]
    assert out["dietary_confidence"] == "high"  # explicit Google tag


def test_jain_from_name_and_review():
    doc = {"name": "Jain Bhojnalay", "cuisines": ["Restaurant"],
           "sources": {"google": {"reviews": [{"text": "great jain food, full jain menu available"}]}}}
    out = derive_dietary(doc)
    assert "jain_available" in out["dietary_nuance"]
    assert "pure_veg" in out["dietary_nuance"]  # jain implies veg


def test_vegan_from_about_panel():
    doc = {"name": "Greens", "cuisines": ["Cafe"],
           "sources": {"google": {"attributes": {"dietary": ["vegan_options", "vegetarian_options"]}}}}
    out = derive_dietary(doc)
    assert "vegan_options" in out["dietary_nuance"]


def test_non_veg_place_has_no_dietary_tag():
    doc = {"name": "Hitchki", "cuisines": ["Bar", "Cocktail bar"],
           "sources": {"google": {"reviews": [{"text": "great cocktails and chicken wings"}]}}}
    out = derive_dietary(doc)
    assert out["dietary_nuance"] == []
    assert out["dietary_confidence"] is None
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -k dietary -v`
Expected: FAIL — `ImportError: cannot import name 'derive_dietary'`.

- [ ] **Step 3: Write the implementation**

Append to `src/ingest/derive_tags.py`:

```python
import re

# (tag, regex) over cuisines + name. Whole-ish word; case-insensitive.
_DIET_TEXT_SIGNALS = [
    ("pure_veg",        re.compile(r"pure[\s-]*veg|vegetarian|shudh|sattvic|udupi|\bveg\b", re.I)),
    ("jain_available",  re.compile(r"\bjain\b", re.I)),
    ("vegan_options",   re.compile(r"\bvegan\b", re.I)),
    ("halal_certified", re.compile(r"\bhalal\b", re.I)),
    ("no_onion_garlic", re.compile(r"no onion(\s*,?\s*no)? garlic|without onion garlic|swaminarayan", re.I)),
]
# review-text phrases that count as an EXPLICIT dietary mention.
_DIET_REVIEW_SIGNALS = [
    ("jain_available",  re.compile(r"jain (food|menu|thali|options|available)", re.I)),
    ("vegan_options",   re.compile(r"vegan (food|menu|options|friendly)", re.I)),
    ("halal_certified", re.compile(r"\bhalal\b", re.I)),
    ("pure_veg",        re.compile(r"pure veg|only vegetarian|100% veg", re.I)),
    ("no_onion_garlic", re.compile(r"no onion (no )?garlic|jain (no onion|without)", re.I)),
]
# Google about-panel `dietary` values → our tags.
_ABOUT_DIET_MAP = {
    "vegetarian_options": "pure_veg", "vegan_options": "vegan_options",
    "halal_food": "halal_certified", "jain_food": "jain_available",
}


def derive_dietary(doc: dict) -> dict:
    """Union dietary tags from Google cuisines + name + about-panel + reviews.
    Jain/vegan imply pure_veg. Confidence 'high' when there is an explicit
    Google/name/about signal (or >=2 review mentions); 'low' for a single review
    mention; None when nothing fires (e.g. a clearly non-veg place)."""
    g = (doc.get("sources") or {}).get("google") or {}
    name = (doc.get("name") or "")
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or []))
    hay = f"{name} {cuis}"

    tags: set[str] = set()
    strong = False  # an explicit (non-review) signal

    for tag, rx in _DIET_TEXT_SIGNALS:
        if rx.search(hay):
            tags.add(tag); strong = True

    for v in (g.get("attributes") or {}).get("dietary") or []:
        mapped = _ABOUT_DIET_MAP.get(str(v).lower())
        if mapped:
            tags.add(mapped); strong = True

    review_hits = 0
    blob = " ".join((r.get("text") or "") for r in (g.get("reviews") or []))
    for tag, rx in _DIET_REVIEW_SIGNALS:
        if rx.search(blob):
            tags.add(tag); review_hits += 1

    # jain / vegan imply pure_veg
    if tags & {"jain_available", "vegan_options"}:
        tags.add("pure_veg")

    if not tags:
        return {"dietary_nuance": [], "dietary_confidence": None}
    confidence = "high" if (strong or review_hits >= 2) else "low"
    return {"dietary_nuance": sorted(tags), "dietary_confidence": confidence}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -k dietary -v`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ingest/derive_tags.py tests/test_derive_tags.py
git commit -m "feat(finder): derive_dietary — veg/jain/vegan/halal from cuisines+about+name+reviews"
```

---

## Task 3: `derive_categories` — chaat / street-food / etc. (the zero-tagged gaps)

**Files:**
- Modify: `src/ingest/derive_tags.py`
- Test: `tests/test_derive_tags.py`

- [ ] **Step 1: Write the failing test**

Append to `tests/test_derive_tags.py`:

```python
from src.ingest.derive_tags import derive_categories


def test_chaat_and_street_food_from_name_and_reviews():
    doc = {"name": "Elco Pani Puri Centre", "cuisines": ["Fast food restaurant"],
           "sources": {"google": {"reviews": [{"text": "best pani puri and sev puri, classic chaat"}]}}}
    cats = derive_categories(doc)
    assert "chaat" in cats
    assert "street_food" in cats


def test_seafood_from_cuisine():
    doc = {"name": "Gajalee", "cuisines": ["Seafood restaurant", "Malvani"], "sources": {"google": {}}}
    assert "seafood" in derive_categories(doc)


def test_generic_place_no_special_category():
    doc = {"name": "Hitchki", "cuisines": ["Bar"], "sources": {"google": {}}}
    assert derive_categories(doc) == []
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -k categor -v`
Expected: FAIL — `ImportError: cannot import name 'derive_categories'`.

- [ ] **Step 3: Write the implementation**

Append to `src/ingest/derive_tags.py`:

```python
# category → regex over name + cuisines + reviews. Targets the categories Google
# barely tags (chaat 0 / street food 17) plus a few useful ones.
_CATEGORY_SIGNALS = [
    ("chaat",       re.compile(r"\bchaat\b|pani puri|sev puri|bhel|dahi puri|ragda", re.I)),
    ("street_food", re.compile(r"street food|vada pav|pav bhaji|misal|frankie|roll center|khau galli", re.I)),
    ("seafood",     re.compile(r"seafood|fish curry|prawns|koliwada|malvani|mangalorean|gomantak", re.I)),
    ("dessert",     re.compile(r"dessert|ice cream|kulfi|falooda|mithai|sweets", re.I)),
    ("bakery",      re.compile(r"bakery|patisserie|cake shop", re.I)),
    ("cafe",        re.compile(r"\bcafe\b|coffee", re.I)),
    ("bbq",         re.compile(r"barbecue|\bbbq\b|grill house|sigri", re.I)),
]


def derive_categories(doc: dict) -> list[str]:
    """Category tags from name + cuisines + reviews — fills the categories Google
    leaves untagged (chaat / street food). Returns [] when none fire."""
    g = (doc.get("sources") or {}).get("google") or {}
    name = doc.get("name") or ""
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or []))
    reviews = " ".join((r.get("text") or "") for r in (g.get("reviews") or []))
    hay = f"{name} {cuis} {reviews}"
    return [tag for tag, rx in _CATEGORY_SIGNALS if rx.search(hay)]
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -k categor -v`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ingest/derive_tags.py tests/test_derive_tags.py
git commit -m "feat(finder): derive_categories — chaat/street-food/seafood from name+cuisines+reviews"
```

---

## Task 4: `derive_tags` (combine) + `enriched_or_derived` reader

**Files:**
- Modify: `src/ingest/derive_tags.py`
- Test: `tests/test_derive_tags.py`

- [ ] **Step 1: Write the failing test**

Append to `tests/test_derive_tags.py`:

```python
from src.ingest.derive_tags import derive_tags, enriched_or_derived

DOC = {
    "name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
    "sources": {"google": {"reviews": [
        {"text": "best dal makhani, jain menu available, paneer tikka too", "rating": 5},
        {"text": "dal makhani was great", "rating": 5},
    ]}},
    "attributes": {"signature_dishes": ["paneer butter masala"]},  # the v7 LLM field
}


def test_derive_tags_bundles_all_with_provenance():
    d = derive_tags(DOC)
    assert d["must_try_dish"] == "dal makhani"
    assert "pure_veg" in d["dietary_nuance"] and "jain_available" in d["dietary_nuance"]
    assert "version" in d and "at" in d  # provenance stamped by the batch runner, present keys


def test_enriched_or_derived_prefers_llm_then_derived():
    doc = dict(DOC); doc["attributes"] = dict(doc["attributes"])
    doc["attributes"]["derived"] = derive_tags(DOC)
    # signature_dishes exists on the LLM field → prefer it
    assert enriched_or_derived(doc, "signature_dishes") == ["paneer butter masala"]
    # must_try_dish is ONLY on derived → fall back
    assert enriched_or_derived(doc, "must_try_dish") == "dal makhani"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -k "derive_tags or enriched" -v`
Expected: FAIL — `ImportError: cannot import name 'derive_tags'`.

- [ ] **Step 3: Write the implementation**

Append to `src/ingest/derive_tags.py`:

```python
from src.services.finder.query_understanding import DISH_DICTIONARY


def derive_tags(doc: dict, dish_vocab=None) -> dict:
    """Bundle all derivations for one doc. `version` is stamped; `at` is filled
    by the batch runner (pure here → set to None so the function stays
    deterministic/clock-free)."""
    vocab = dish_vocab if dish_vocab is not None else DISH_DICTIONARY
    g = (doc.get("sources") or {}).get("google") or {}
    out = derive_dishes(g.get("reviews") or [], vocab)
    out.update(derive_dietary(doc))
    out["categories"] = derive_categories(doc)
    out["version"] = DERIVED_VERSION
    out["at"] = None
    return out


def enriched_or_derived(doc: dict, field: str):
    """Read a field preferring the v7 LLM value (attributes.<field>) and falling
    back to the derived value (attributes.derived.<field>). Empty list / empty
    string / None on the LLM side counts as 'absent'."""
    a = doc.get("attributes") or {}
    val = a.get(field)
    if val not in (None, "", [], {}):
        return val
    return (a.get("derived") or {}).get(field)
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags.py -v`
Expected: PASS (all tests, 13 total across Tasks 1-4).

- [ ] **Step 5: Commit**

```bash
git add src/ingest/derive_tags.py tests/test_derive_tags.py
git commit -m "feat(finder): derive_tags bundle + enriched_or_derived reader (LLM-then-derived)"
```

---

## Task 5: `scripts/derive_tags.py` — no-clobber batch runner

**Files:**
- Create: `scripts/derive_tags.py`
- Test: `tests/test_derive_tags_runner.py`

- [ ] **Step 1: Write the failing test (pure update-builder)**

Create `tests/test_derive_tags_runner.py`:

```python
from scripts.derive_tags import build_derived_update

DOC = {
    "finderSlug": "x", "name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
    "sources": {"google": {"reviews": [{"text": "dal makhani and jain menu", "rating": 5},
                                        {"text": "dal makhani again", "rating": 5}]}},
    "attributes": {"genuine_love": 0.7},
}


def test_update_sets_only_attributes_derived():
    upd = build_derived_update(DOC, now_iso="2026-06-08T00:00:00Z")
    keys = list(upd["$set"].keys())
    assert keys == ["attributes.derived"]               # nothing else touched
    d = upd["$set"]["attributes.derived"]
    assert d["must_try_dish"] == "dal makhani"
    assert "jain_available" in d["dietary_nuance"]
    assert d["at"] == "2026-06-08T00:00:00Z"  # stamped by the runner


def test_update_never_overwrites_llm_fields():
    upd = build_derived_update(DOC, now_iso="2026-06-08T00:00:00Z")
    # the v7 attributes (genuine_love) must NOT appear in the $set
    assert "attributes.genuine_love" not in upd["$set"]
    assert "attributes" not in upd["$set"]  # only the nested attributes.derived key
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags_runner.py -v`
Expected: FAIL — `ModuleNotFoundError: scripts.derive_tags` (or no `build_derived_update`).

- [ ] **Step 3: Write the implementation**

Create `scripts/derive_tags.py`:

```python
"""Batch runner for the cost-free tagging pass. Reads active finderrestaurants,
derives tags, and writes ONLY attributes.derived (never the v7 LLM fields).
Dry-run by default; --apply to write. Idempotent + resumable (re-deriving is
cheap and deterministic). No LLM, no scrape."""
import argparse, asyncio, os, sys
from datetime import datetime, timezone

sys.path.insert(0, os.getcwd())
from src.ingest.derive_tags import derive_tags  # noqa: E402


def build_derived_update(doc: dict, now_iso: str) -> dict:
    """Pure: the no-clobber Mongo update for one doc. Sets ONLY
    attributes.derived (a dotted key, so sibling attributes.* are untouched)."""
    derived = derive_tags(doc)
    derived["at"] = now_iso
    return {"$set": {"attributes.derived": derived}}


async def run(apply: bool, area_regex: str | None, limit: int):
    import motor.motor_asyncio as mm
    uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not uri:
        print("ERROR MONGODB_URI not set"); return
    db = mm.AsyncIOMotorClient(uri).get_default_database()
    C = db.finderrestaurants
    q = {"status": "active", "sources.google": {"$exists": True}}
    if area_regex:
        q["area"] = {"$regex": area_regex, "$options": "i"}
    now_iso = datetime.now(timezone.utc).isoformat()
    n = applied = with_dish = with_diet = 0
    cursor = C.find(q, {"name": 1, "cuisines": 1, "sources.google.reviews": 1,
                        "sources.google.attributes": 1, "attributes": 1})
    if limit:
        cursor = cursor.limit(limit)
    async for doc in cursor:
        n += 1
        upd = build_derived_update(doc, now_iso)
        d = upd["$set"]["attributes.derived"]
        if d["must_try_dish"]:
            with_dish += 1
        if d["dietary_nuance"]:
            with_diet += 1
        if apply:
            await C.update_one({"_id": doc["_id"]}, upd, upsert=False)
            applied += 1
    print(f"{'APPLIED' if apply else 'DRY-RUN'}: scanned={n} with_must_try={with_dish} "
          f"with_dietary={with_diet} written={applied}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write (default: dry-run)")
    ap.add_argument("--area-regex", default=None)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    asyncio.run(run(a.apply, a.area_regex, a.limit))


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_derive_tags_runner.py -v`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/derive_tags.py tests/test_derive_tags_runner.py
git commit -m "feat(finder): derive_tags batch runner — no-clobber attributes.derived, dry-run default"
```

---

## Task 6: Coverage dry-run + sample apply (manual gate)

**Files:** none (operational verification)

- [ ] **Step 1: Dry-run a sample area, read the coverage lift**

Run (env loaded so MONGODB_URI is set):
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module
( set -a; . .env; set +a; PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.derive_tags --area-regex "^bandra" --limit 300 )
```
Expected: a line like `DRY-RUN: scanned=300 with_must_try=NN with_dietary=NN written=0`. Confirm `with_must_try` and `with_dietary` are a meaningful fraction (the point of the pass).

- [ ] **Step 2: Apply to Bandra (reversible — it only writes attributes.derived)**

Run: same command with `--apply` added.
Expected: `APPLIED: ... written=NN`.

- [ ] **Step 3: Spot-check one doc**

Run a one-off motor read of a Bandra doc and confirm `attributes.derived` is populated and `attributes.genuine_love`/`signature_dishes` (v7) are unchanged.

- [ ] **Step 4: Commit (nothing to commit — operational). Record the coverage numbers in the PR/notes.**

---

## Self-Review (completed)

- **Spec coverage (Workstream A):** review-mined dishes ✓ (Task 1), dietary union from cuisines+about+name+reviews ✓ (Task 2), category tags ✓ (Task 3), `attributes.derived` namespace + provenance + no-clobber ✓ (Tasks 4–5), `enriched_or_derived` reader ✓ (Task 4), idempotent dry-run-default runner ✓ (Task 5). Workstreams B (retrieval) and C (dietary gate + Plate profile) are the next two plans (2/3-B, 2/3-C) — they CONSUME `enriched_or_derived` + `attributes.derived` from this plan.
- **Placeholder scan:** none — every step has runnable code/commands.
- **Type/name consistency:** `derive_dishes`/`derive_dietary`/`derive_categories`/`derive_tags`/`enriched_or_derived`/`build_derived_update`, `attributes.derived`, `dietary_nuance`, `must_try_dish`, `signature_dishes`, `categories`, `DERIVED_VERSION` used consistently. `derive_tags` reuses `query_understanding.DISH_DICTIONARY`.
- **Known follow-ups:** dish substring matching is O(docs×dishes×reviews) — fine for a one-off batch (~minutes); optimize with a combined regex only if it's too slow. Confidence model is coarse (high/low) — sufficient for the "confirm with staff" flag in Plan 2/3-C.
