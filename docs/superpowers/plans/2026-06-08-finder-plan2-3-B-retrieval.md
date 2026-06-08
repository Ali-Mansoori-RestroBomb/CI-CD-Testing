# Finder Plan 2/3-B — Relevance Retrieval + Derived-Data Readers (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the v2 ranking + retrieval actually USE the cost-free derived tags from Plan 2/3-A: `dish_centrality` reads the derived `must_try`/`signature_dishes` when the v7 LLM field is absent, and the candidate pool prioritizes the derived categories (chaat/street-food, where Google's cuisine tag is empty). Behind `FINDER_RANKING_V2`.

**Architecture:** Two small, surgical changes. (1) `ranking/match.py` reads dish fields via `enriched_or_derived` (LLM-then-derived) instead of raw `attributes`. (2) `orchestrator._find_with_filter` widens its existing cuisine-first "prioritize" clause to also match `attributes.derived.categories` + `attributes.(derived.)signature_dishes`, and `recommend()` passes the query's category/dish signals. No new infra; the retrieval already does a prioritized fetch.

**Tech Stack:** Python 3.11, pytest. No new deps.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-plan2-3-tagging-retrieval-dietary-design.md` (§4). Depends on Plan 2/3-A (`src/ingest/derive_tags.enriched_or_derived`, `attributes.derived`).

**Test env:** from the worktree `sling-agentic-module/`:
`PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <test> -v`

**Current code facts:**
- `ranking/match.py::_doc_dish_text(doc)` reads `must = a.get("must_try_dish")`, `sigs = a.get("signature_dishes")` straight off `attributes` (the v7 LLM fields).
- `orchestrator._find_with_filter(db, filt, limit, prioritize_cuisines)` (line 816): when `prioritize_cuisines` is set, it fetches docs matching `{"cuisines": {"$elemMatch": {"$regex": pat}}}` FIRST, then fills general.
- `recommend()` calls it with `prioritize_cuisines=(q.cuisine_tokens or None)` (line 1058).

---

## File Structure
- Modify `src/services/finder/ranking/match.py` — `_doc_dish_text` reads via `enriched_or_derived`.
- Modify `src/services/finder/orchestrator.py` — `_find_with_filter` widens the prioritize clause; `recommend()` passes derived signals.
- Tests: `tests/test_ranking_match.py` (extend), `tests/test_retrieval_prioritize.py` (new).

---

## Task 1: `dish_centrality` reads derived dish data (LLM-then-derived)

**Files:**
- Modify: `src/services/finder/ranking/match.py`
- Test: `tests/test_ranking_match.py`

- [ ] **Step 1: Write the failing test**

Append to `tests/test_ranking_match.py`:

```python
def test_dish_centrality_uses_derived_when_llm_absent():
    # No v7 signature/must_try on attributes, but derive_tags wrote derived.must_try
    doc = {
        "name": "Lucky Biryani", "cuisines": ["Restaurant"],
        "attributes": {"derived": {"must_try_dish": "chicken biryani",
                                   "signature_dishes": ["chicken biryani", "raan"]}},
    }
    assert dish_centrality(doc, {"biryani"}) == 1.0   # via derived must_try (fuzzy)


def test_dish_centrality_prefers_llm_over_derived():
    doc = {
        "name": "X", "cuisines": ["Restaurant"],
        "attributes": {"must_try_dish": "dal makhani",                 # v7 LLM
                       "derived": {"must_try_dish": "chicken biryani"}},  # derived
    }
    # LLM must_try is 'dal makhani' → 'biryani' should NOT score 1.0 off the derived field
    assert dish_centrality(doc, {"dal makhani"}) == 1.0
    assert dish_centrality(doc, {"biryani"}) < 1.0
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_ranking_match.py -k derived -v`
Expected: FAIL — derived data is ignored (`dish_centrality` reads only `attributes.must_try_dish`).

- [ ] **Step 3: Implement**

In `src/services/finder/ranking/match.py`, add the import near the top (after the existing imports):

```python
from src.ingest.derive_tags import enriched_or_derived
```

Replace `_doc_dish_text`:

```python
def _doc_dish_text(doc: dict) -> tuple[str, list[str], str]:
    # Prefer the v7 LLM dish fields; fall back to the cost-free derived tags
    # (Plan 2/3-A) so a place with thin enrichment still matches its dishes.
    must = str(enriched_or_derived(doc, "must_try_dish") or "").lower()
    sigs = [str(s).lower() for s in (enriched_or_derived(doc, "signature_dishes") or [])]
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    return must, sigs, cuis
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_ranking_match.py -v`
Expected: PASS (all match tests, incl. the 2 new). The earlier fixture tests use `attributes.must_try_dish`/`signature_dishes` directly → `enriched_or_derived` returns those unchanged, so they still pass.

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/ranking/match.py tests/test_ranking_match.py
git commit -m "feat(finder): dish_centrality reads derived dish data (LLM-then-derived)"
```

---

## Task 2: retrieval prioritizes derived categories + dishes

**Files:**
- Modify: `src/services/finder/orchestrator.py`
- Test: `tests/test_retrieval_prioritize.py`

- [ ] **Step 1: Write the failing test (pure prioritize-clause builder)**

Create `tests/test_retrieval_prioritize.py`:

```python
from src.services.finder.orchestrator import _prioritize_clause
from src.models.finder import StructuredQuery


def test_clause_matches_cuisines_categories_and_dishes():
    q = StructuredQuery(raw="chaat in dadar", area="dadar", cuisine_tokens=["chaat", "street food"],
                        signature_dish_tokens=["pani puri"])
    clause = _prioritize_clause(q)
    assert clause is not None
    ors = clause["$or"]
    fields = {list(c.keys())[0] for c in ors}
    # prioritizes by Google cuisines, derived categories, and signature dishes
    assert "cuisines" in fields
    assert "attributes.derived.categories" in fields
    assert ("attributes.signature_dishes" in fields
            or "attributes.derived.signature_dishes" in fields)


def test_clause_none_for_vague_query():
    q = StructuredQuery(raw="good place in dadar", area="dadar")
    assert _prioritize_clause(q) is None
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_retrieval_prioritize.py -v`
Expected: FAIL — `ImportError: cannot import name '_prioritize_clause'`.

- [ ] **Step 3: Implement**

In `src/services/finder/orchestrator.py`, add this helper (near `_find_with_filter`, after `_deepcopy_filter`):

```python
def _prioritize_clause(q: StructuredQuery) -> dict[str, Any] | None:
    """A Mongo $or that matches docs relevant to the query's food intent —
    Google cuisines, the cost-free derived categories (chaat/street-food, which
    Google barely tags), and signature dishes (v7 + derived). None for a vague
    query (no food intent). Used to GUARANTEE relevant docs are in the candidate
    pool (the cuisine-first fetch) instead of buried past the natural-order cap."""
    cuis = [c for c in (q.cuisine_tokens or []) if c]
    dishes = [d for d in (q.signature_dish_tokens or []) if d]
    if not (cuis or dishes):
        return None
    ors: list[dict] = []
    if cuis:
        pat = "|".join(re.escape(c) for c in cuis)
        ors.append({"cuisines": {"$elemMatch": {"$regex": pat, "$options": "i"}}})
        ors.append({"attributes.derived.categories": {"$in": cuis}})
    if dishes:
        ors.append({"attributes.signature_dishes": {"$in": dishes}})
        ors.append({"attributes.derived.signature_dishes": {"$in": dishes}})
    return {"$or": ors}
```

Then change `_find_with_filter` to accept a prebuilt clause (keep back-compat). Replace its signature + the `prioritize_cuisines` block:

```python
async def _find_with_filter(
    db: AsyncIOMotorDatabase, filt: dict[str, Any], limit: int = 100,
    prioritize_cuisines: list[str] | None = None,
    prioritize_clause: dict[str, Any] | None = None,
) -> list[dict]:
    """Fetch up to `limit` candidate docs. When a prioritize signal is given,
    FIRST fetch the docs that match it (guaranteed in the pool), then fill with
    the general fetch. `prioritize_clause` (a prebuilt $or over cuisines/derived
    categories/dishes) takes precedence; `prioritize_cuisines` stays for callers
    that only have cuisine tokens."""
    clause = prioritize_clause
    if clause is None and prioritize_cuisines:
        pat = "|".join(re.escape(c) for c in prioritize_cuisines if c)
        clause = {"cuisines": {"$elemMatch": {"$regex": pat, "$options": "i"}}}
    if clause:
        cfilt = _deepcopy_filter(filt)
        cfilt["$and"] = cfilt.get("$and", []) + [clause]
        matched = await db.finderrestaurants.find(cfilt).limit(limit).to_list(length=limit)
        seen = {d["_id"] for d in matched}
        general = await db.finderrestaurants.find(filt).limit(limit).to_list(length=limit)
        return matched + [d for d in general if d["_id"] not in seen]
    cursor = db.finderrestaurants.find(filt).limit(limit)
    return await cursor.to_list(length=limit)
```

Then in `recommend()` change the first fetch (line ~1057) to use the richer clause:

```python
    docs = await _find_with_filter(
        db, base_filter, limit=100, prioritize_clause=_prioritize_clause(q),
    )
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_retrieval_prioritize.py tests/test_ranking_orchestrator_flag.py -v`
Expected: PASS. (`test_ranking_orchestrator_flag` confirms the orchestrator still imports + `_pick_scorer` works.)

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/orchestrator.py tests/test_retrieval_prioritize.py
git commit -m "feat(finder): retrieval prioritizes derived categories + dishes in the candidate pool"
```

---

## Task 3: Live validation on Bandra-tagged data (controller-run)

**Files:** none (operational).

- [ ] **Step 1:** With `FINDER_RANKING_V2=1`, run the previously-weak dish/category queries in BANDRA (where `attributes.derived` is populated) through `recommend()` and confirm the derived data improves them (e.g. a chaat/street-food query now finds a relevant place; a dish with no v7 data ranks a real place). Compare against the same queries before B. Record results.

---

## Self-Review (completed)
- **Spec coverage (§4):** relevant docs guaranteed in the pool via the prioritized fetch, now extended to derived categories + dishes ✓ (Task 2); the derived data is actually consumed by ranking ✓ (Task 1). Mongo-side (no Atlas) per the spec/decision.
- **Placeholder scan:** none.
- **Type/name consistency:** `enriched_or_derived` (from Plan A), `_prioritize_clause`, `_find_with_filter(..., prioritize_clause=)`, `attributes.derived.categories/signature_dishes` used consistently. `_find_with_filter` keeps `prioritize_cuisines` for back-compat (the relaxation-loop callers at orchestrator.py:1091 pass neither, unaffected).
- **Known follow-up:** the relaxation-loop fetches (line 1091) don't pass a prioritize clause — acceptable (they run only when the primary fetch found nothing, and they're already broadened).
