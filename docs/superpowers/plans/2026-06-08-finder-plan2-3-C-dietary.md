# Finder Plan 2/3-C — Dietary Gate + Confirm Flags (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the data-starved hard dietary filter with an **asymmetric, never-violate** gate that matches the UNION of LLM + derived + Google-cuisine + name signals — so veg/Jain/vegan queries return real veg places (not Flurys), Jain doesn't `no_match` everywhere (lenient via pure-veg + a "confirm with staff" flag), and a non-veg place is never shown as veg. Behind `FINDER_RANKING_V2`; v1 filter unchanged.

**Architecture:** A pure `_dietary_clause(q)` builds a Mongo `$and` of per-tag `$or` clauses (each tag satisfied by any of: `attributes.dietary_nuance`, `attributes.derived.dietary_nuance`, Google `cuisines` regex, `name` regex). Jain is lenient (also matches pure-veg) and flagged for confirmation; vegan/halal stay strict. A `dietary_confirm(doc, q)` sets a `confirmDietary` string on the response when a strict diet was matched only via a weak signal.

**Tech Stack:** Python 3.11, Pydantic, pytest.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-plan2-3-tagging-retrieval-dietary-design.md` (§5). Builds on Plan 2/3-A (`attributes.derived.dietary_nuance`).

**Current code facts:**
- `orchestrator.build_base_filter` line ~641-642: `if q.dietary_strict: f["attributes.dietary_nuance"] = {"$all": q.dietary_strict}` (the data-starved hard filter — jain 2% → no_match).
- `q.dietary_strict` vocab: `pure_veg, jain_available, halal_certified, sattvic, no_onion_garlic, eggless_desserts, vegan_options` (closed; `models/finder.py`).
- `orchestrator` has `import os` and `import os as _os`; the v2 flag is `_os.environ.get("FINDER_RANKING_V2") == "1"`.
- `RestaurantOut` (`models/finder.py`) has `slug,name,...,reason,distanceKm`. `_to_out(doc)` (orchestrator:241) builds it. `recommend()` builds `pick`/`backups` and has `q` in scope.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <test> -v`

---

## File Structure
- Create `src/services/finder/dietary_gate.py` — `_dietary_clause(q)` + `dietary_confirm(doc, q)` (pure).
- Modify `src/services/finder/orchestrator.py` — wire the clause into `build_base_filter` (flag-gated); set `confirmDietary` on the slate.
- Modify `src/models/finder.py` — add `confirmDietary: Optional[str]` to `RestaurantOut`.
- Tests: `tests/test_dietary_gate.py`.

---

## Task 1: `_dietary_clause` — asymmetric union gate

**Files:**
- Create: `src/services/finder/dietary_gate.py`
- Test: `tests/test_dietary_gate.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_dietary_gate.py`:

```python
from src.services.finder.dietary_gate import _dietary_clause
from src.models.finder import StructuredQuery


def _fields(clause):
    """Flatten the nested $and/$or to the set of doc fields referenced."""
    out = set()
    def walk(c):
        for k, v in c.items():
            if k in ("$and", "$or"):
                for sub in v:
                    walk(sub)
            else:
                out.add(k)
    walk(clause)
    return out


def test_none_when_no_dietary():
    assert _dietary_clause(StructuredQuery(raw="biryani in bandra")) is None


def test_pure_veg_matches_llm_derived_cuisine_and_name():
    c = _dietary_clause(StructuredQuery(raw="veg", dietary_strict=["pure_veg"]))
    f = _fields(c)
    assert {"attributes.dietary_nuance", "attributes.derived.dietary_nuance",
            "cuisines", "name"} <= f


def test_jain_is_lenient_includes_pure_veg():
    c = _dietary_clause(StructuredQuery(raw="jain", dietary_strict=["jain_available"]))
    # the jain $or must include a pure_veg fallback element (so jain doesn't
    # no_match everywhere on 2% data) — assert a pure_veg value appears.
    import json
    blob = json.dumps(c)
    assert "jain_available" in blob and "pure_veg" in blob


def test_multiple_diets_are_anded():
    c = _dietary_clause(StructuredQuery(raw="x", dietary_strict=["pure_veg", "vegan_options"]))
    assert "$and" in c and len(c["$and"]) == 2  # one $or per requested tag
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_dietary_gate.py -v`
Expected: FAIL — `ModuleNotFoundError: src.services.finder.dietary_gate`.

- [ ] **Step 3: Implement**

Create `src/services/finder/dietary_gate.py`:

```python
"""Asymmetric, never-violate dietary gate. Each requested diet is satisfied by
the UNION of LLM tags, cost-free derived tags, Google cuisine, and the name —
so it works on sparse data (jain 2%) without no_match-ing everywhere, while a
non-veg place is never matched as veg (the derive_tags pass already refuses to
tag a 'Non-Vegetarian' place pure_veg). Jain is lenient (also matches pure-veg)
and flagged for confirmation; vegan/halal stay strict."""
from src.models.finder import StructuredQuery

# tag → (cuisine regex, name regex). dietary_nuance (LLM + derived) is matched
# by the tag value directly.
_CUISINE_RX = {
    "pure_veg": "vegetarian|pure veg", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}
_NAME_RX = {
    "pure_veg": "shudh|sattvic|udupi|pure veg|jain", "jain_available": "jain",
    "vegan_options": "vegan", "halal_certified": "halal",
}


def _one_tag_or(tag: str) -> dict:
    ors: list[dict] = [
        {"attributes.dietary_nuance": tag},
        {"attributes.derived.dietary_nuance": tag},
    ]
    if tag in _CUISINE_RX:
        ors.append({"cuisines": {"$elemMatch": {"$regex": _CUISINE_RX[tag], "$options": "i"}}})
    if tag in _NAME_RX:
        ors.append({"name": {"$regex": _NAME_RX[tag], "$options": "i"}})
    # Lenient: a Jain ask on 2%-coverage data would no_match everywhere, so also
    # admit pure-veg places (flagged 'confirm Jain' at response time).
    if tag == "jain_available":
        ors.append({"attributes.dietary_nuance": "pure_veg"})
        ors.append({"attributes.derived.dietary_nuance": "pure_veg"})
    return {"$or": ors}


def _dietary_clause(q: StructuredQuery) -> dict | None:
    """Mongo $and of per-tag $or clauses (doc must satisfy every requested diet).
    None when the query names no strict diet (non-veg → no filter, the asymmetry)."""
    tags = [t for t in (q.dietary_strict or []) if t]
    if not tags:
        return None
    return {"$and": [_one_tag_or(t) for t in tags]}
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_dietary_gate.py -v`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/dietary_gate.py tests/test_dietary_gate.py
git commit -m "feat(finder): _dietary_clause — asymmetric union gate (LLM+derived+cuisine+name)"
```

---

## Task 2: wire the gate into `build_base_filter` (flag-gated) + `confirmDietary` flag

**Files:**
- Modify: `src/services/finder/dietary_gate.py` (add `dietary_confirm`)
- Modify: `src/services/finder/orchestrator.py`
- Modify: `src/models/finder.py`
- Test: `tests/test_dietary_gate.py`

- [ ] **Step 1: Write the failing test**

Append to `tests/test_dietary_gate.py`:

```python
from src.services.finder.dietary_gate import dietary_confirm


def test_confirm_jain_when_matched_only_via_pure_veg():
    q = StructuredQuery(raw="jain", dietary_strict=["jain_available"])
    # a pure-veg place with NO explicit jain signal → confirm flag
    doc = {"name": "Sharma Veg", "cuisines": ["Vegetarian restaurant"],
           "attributes": {"dietary_nuance": ["pure_veg"]}}
    assert dietary_confirm(doc, q) is not None
    # an explicitly-jain place → no confirm needed
    doc2 = {"name": "Jain Bhojnalay", "cuisines": ["Vegetarian restaurant"],
            "attributes": {"dietary_nuance": ["jain_available", "pure_veg"]}}
    assert dietary_confirm(doc2, q) is None


def test_no_confirm_for_pure_veg_query():
    q = StructuredQuery(raw="veg", dietary_strict=["pure_veg"])
    doc = {"name": "Sharma Veg", "cuisines": ["Vegetarian restaurant"],
           "attributes": {"dietary_nuance": ["pure_veg"]}}
    assert dietary_confirm(doc, q) is None
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_dietary_gate.py -k confirm -v`
Expected: FAIL — `ImportError: cannot import name 'dietary_confirm'`.

- [ ] **Step 3: Implement**

Append to `src/services/finder/dietary_gate.py`:

```python
import re


def _has_explicit(doc: dict, tag: str) -> bool:
    """True when the doc carries a DIRECT signal for `tag` (not the lenient
    pure-veg fallback) — used to decide whether a 'confirm with staff' flag is
    needed."""
    a = doc.get("attributes") or {}
    if tag in (a.get("dietary_nuance") or []) or tag in ((a.get("derived") or {}).get("dietary_nuance") or []):
        return True
    hay = f"{doc.get('name','')} {' '.join(str(c) for c in (doc.get('cuisines') or []))}"
    rx = _CUISINE_RX.get(tag)
    return bool(rx and re.search(rx, hay, re.I))


def dietary_confirm(doc: dict, q: StructuredQuery) -> str | None:
    """A 'confirm with staff' line when a strict diet was satisfied only via a
    weak/lenient signal (today: Jain matched via pure-veg, not an explicit Jain
    tag). None when the match is explicit or no strict diet was asked."""
    if "jain_available" in (q.dietary_strict or []) and not _has_explicit(doc, "jain_available"):
        return "Pure-veg here — confirm Jain (no onion/garlic) with staff."
    return None
```

In `src/models/finder.py`, add to `RestaurantOut` (after `distanceKm`):

```python
    # Plan 3 — set when a strict diet (Jain) was matched via a weak signal; the
    # PWA renders it as a 'confirm with staff' caption. None otherwise.
    confirmDietary: Optional[str] = None
```

In `src/services/finder/orchestrator.py`:
1. Near the top imports add: `from src.services.finder.dietary_gate import _dietary_clause, dietary_confirm`.
2. Replace the dietary block in `build_base_filter` (the `if q.dietary_strict:` at line ~641):

```python
    # Dietary strict. v2: asymmetric union gate (LLM + derived + cuisine + name)
    # so sparse diets (jain 2%) don't no_match everywhere and a non-veg place is
    # never matched as veg. v1: the original hard dietary_nuance $all (unchanged).
    if q.dietary_strict:
        if _os.environ.get("FINDER_RANKING_V2") == "1":
            _clause = _dietary_clause(q)
            if _clause:
                f["$and"] = f.get("$and", []) + [_clause]
        else:
            f["attributes.dietary_nuance"] = {"$all": q.dietary_strict}
```

3. In `recommend()`, after the `pick` RestaurantOut and `backups` list are built (just before the `RecommendResponse(...)` return), set the flag on each — find where `_to_out(pick)` / `[_to_out(b) for b in backups]` happen and set `confirmDietary`. Concretely, where the response is assembled, set:

```python
    pick_out = _to_out(pick)
    pick_out.confirmDietary = dietary_confirm(pick, q)
    backups_out = []
    for b in backups:
        bo = _to_out(b)
        bo.confirmDietary = dietary_confirm(b, q)
        backups_out.append(bo)
```
and use `pick=pick_out, backups=backups_out` in the `RecommendResponse(...)`. (If the existing code already inlines `_to_out` in the `RecommendResponse(...)` constructor, refactor those two args to the locals above — do NOT change any other response field.)

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_dietary_gate.py tests/test_ranking_orchestrator_flag.py -v`
Expected: PASS (all dietary tests + the orchestrator import/flag tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/dietary_gate.py src/services/finder/orchestrator.py src/models/finder.py tests/test_dietary_gate.py
git commit -m "feat(finder): wire asymmetric dietary gate into build_base_filter + confirmDietary flag (v2)"
```

---

## Task 3: Live validation on Bandra-tagged data (controller-run)

**Files:** none (operational).

- [ ] **Step 1:** With `FINDER_RANKING_V2=1`, run dietary queries in BANDRA (where `attributes.derived` is populated) through `recommend()`: "jain food in bandra", "pure veg restaurant in bandra", "vegan in bandra". Confirm: the pick is a real veg/jain place (not Flurys), jain returns results (lenient) with `confirmDietary` set, and no non-veg place is returned. Compare against pre-C behavior. Record results.

---

## Self-Review (completed)
- **Spec coverage (§5):** asymmetric gate (veg/jain/vegan exclude; non-veg → None → no filter) ✓ (Task 1); union of LLM+derived+cuisine+name ✓; never-violate (the derive_tags pass refuses non-veg→pure_veg, and the gate only ADMITS on positive signals) ✓; include-pure-veg-and-flag for Jain ✓ (Task 1 lenient + Task 2 `confirmDietary`); v1 unchanged behind the flag ✓.
- **Deferred (follow-on Plan C2):** allergen-avoid gate (same shape, `avoid_allergens`), health soft axis (Plan 1 hook), and the PWA device-scoped Plate profile (`finder-pwa` `finderStorage` + injection + `/me`). The brain already honors `dietary` on the request; the PWA persistence is a separate frontend plan.
- **Placeholder scan:** none. **Type/name consistency:** `_dietary_clause`, `dietary_confirm`, `_one_tag_or`, `_has_explicit`, `confirmDietary`, `_CUISINE_RX`/`_NAME_RX` consistent.
- **Known follow-up:** vegan stays strict (4% data) — acceptable (a pure-veg place isn't vegan); coverage improves when the full derive_tags apply runs.
