# Finder Plan 2/3-C2 — Allergen-Avoid Gate (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A medical, conservative allergen-avoid gate: "I'm allergic to nuts / no shellfish" → exclude places whose `allergen_signals` flag that allergen, and ALWAYS surface a "tell staff — we can't guarantee" caption (never an absolute promise). Behind `FINDER_RANKING_V2`; v1 unchanged.

**Architecture:** Mirror the dietary gate. The parser extracts `avoid_allergens` into the `StructuredQuery`. A pure `_allergen_clause(q)` builds a Mongo `$nin` over `attributes.allergen_signals` (exclude likely-exposure; docs without allergen data pass + are flagged). `allergen_confirm(q)` produces the always-on confirm caption set on the response.

**Tech Stack:** Python 3.11, Pydantic, pytest.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-plan2-3-tagging-retrieval-dietary-design.md` (§5, allergen). Mirrors Plan 2/3-C (`dietary_gate.py`).

**Current code facts:**
- `StructuredQuery` (`models/finder.py`) has `dietary_strict: list[str]` but NO `avoid_allergens`.
- The enrichment vocab `allergen_signals` values are: `nuts, dairy, gluten, shellfish, egg, soy` (~53% of docs carry it; means "commonly uses X").
- `query_understanding` builds `StructuredQuery(...)` in two paths (`_understand_impl` LLM-merged, `_understand_impl_rules_only`), each passing `dietary_strict=...`.
- `orchestrator.build_base_filter` + the `RecommendResponse` assembly (the `pick_out`/`backups_out` block from Plan C) are where the gate + flag wire in. `_os.environ.get("FINDER_RANKING_V2")` is the flag.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <test> -v`

---

## File Structure
- Modify `src/models/finder.py` — add `avoid_allergens` to `StructuredQuery` + `allergenConfirm` to `RestaurantOut`.
- Modify `src/services/finder/query_understanding.py` — `_rules_avoid_allergens` + set the field in both parse paths.
- Create `src/services/finder/allergen_gate.py` — `_allergen_clause(q)` + `allergen_confirm(q)`.
- Modify `src/services/finder/orchestrator.py` — wire clause into `build_base_filter`; set the flag on the slate.
- Tests: `tests/test_allergen_gate.py`, extend `tests/test_query_understanding_allergen.py`.

---

## Task 1: parse `avoid_allergens` + model fields

**Files:**
- Modify: `src/models/finder.py`
- Modify: `src/services/finder/query_understanding.py`
- Test: `tests/test_query_understanding_allergen.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_query_understanding_allergen.py`:

```python
from src.services.finder.query_understanding import _rules_avoid_allergens


def test_allergic_to_phrasings():
    assert "nuts" in _rules_avoid_allergens("places with no nuts, i'm allergic to peanuts")
    assert "shellfish" in _rules_avoid_allergens("seafood place but shellfish allergy")
    assert "gluten" in _rules_avoid_allergens("gluten free food in bandra")
    assert "dairy" in _rules_avoid_allergens("lactose intolerant, no dairy")


def test_no_allergen_phrasing_is_empty():
    assert _rules_avoid_allergens("best biryani in bandra") == []
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_query_understanding_allergen.py -v`
Expected: FAIL — `ImportError: cannot import name '_rules_avoid_allergens'`.

- [ ] **Step 3a: Implement the extractor**

In `src/services/finder/query_understanding.py`, add (near the other `_rules_*` helpers; `re` is already imported):

```python
# user allergen phrasing → the enrichment `allergen_signals` vocab.
_ALLERGEN_SIGNALS = [
    ("nuts",      re.compile(r"\b(nut|nuts|peanut|peanuts|almond|cashew|tree[\s-]*nut)\b", re.I)),
    ("shellfish", re.compile(r"\b(shellfish|shrimp|prawn|prawns|crab|lobster)\b", re.I)),
    ("dairy",     re.compile(r"\b(dairy|lactose|milk[\s-]*allergy)\b", re.I)),
    ("gluten",    re.compile(r"\b(gluten|gluten[\s-]*free|coeliac|celiac|wheat[\s-]*allergy)\b", re.I)),
    ("egg",       re.compile(r"\begg[\s-]*(allerg|free)\w*\b", re.I)),
    ("soy",       re.compile(r"\bsoy[\s-]*(allerg|free)\w*\b", re.I)),
]
# only treat these as an allergen ask when there's an avoidance/allergy cue (so a
# query that merely NAMES a nut dish isn't read as 'avoid nuts').
_ALLERGEN_CUE = re.compile(
    r"allerg|intoleran|free\b|\bno\b|without|avoid|can'?t (eat|have)|sensitiv", re.I)


def _rules_avoid_allergens(raw: str) -> list[str]:
    """Allergens the diner wants AVOIDED — only when an avoidance/allergy cue is
    present (so 'cashew chicken' isn't read as 'avoid nuts'). De-duped, ordered."""
    s = raw or ""
    if not _ALLERGEN_CUE.search(s):
        return []
    out: list[str] = []
    for tag, rx in _ALLERGEN_SIGNALS:
        if rx.search(s) and tag not in out:
            out.append(tag)
    return out
```

- [ ] **Step 3b: Add the model fields** — in `src/models/finder.py`:

In `StructuredQuery`, after the `dietary_strict` field add:
```python
    avoid_allergens: list[str] = Field(
        default_factory=list,
        description="Allergens to AVOID (nuts/shellfish/dairy/gluten/egg/soy) — "
                    "matched against enrichment.allergen_signals ('commonly uses X').",
    )
```
In `RestaurantOut`, after `confirmDietary` add:
```python
    # Plan C2 — always set when the diner named an allergy; a 'tell staff, can't
    # guarantee' caption (medical, never an absolute promise). None otherwise.
    allergenConfirm: Optional[str] = None
```

- [ ] **Step 3c: Wire the extractor into BOTH parse paths** — in `query_understanding.py`, find the two `return StructuredQuery(` constructions (each passes `dietary_strict=...`). In EACH, add the kwarg:
```python
        avoid_allergens=_rules_avoid_allergens(raw),
```
(`raw` is the function's input parameter in both paths.)

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_query_understanding_allergen.py -v`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/models/finder.py src/services/finder/query_understanding.py tests/test_query_understanding_allergen.py
git commit -m "feat(finder): parse avoid_allergens (cue-gated) + model fields"
```

---

## Task 2: `_allergen_clause` gate + wire + `allergenConfirm`

**Files:**
- Create: `src/services/finder/allergen_gate.py`
- Modify: `src/services/finder/orchestrator.py`
- Test: `tests/test_allergen_gate.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_allergen_gate.py`:

```python
from src.services.finder.allergen_gate import _allergen_clause, allergen_confirm
from src.models.finder import StructuredQuery


def test_none_when_no_allergen():
    assert _allergen_clause(StructuredQuery(raw="biryani")) is None


def test_excludes_docs_that_use_the_allergen():
    c = _allergen_clause(StructuredQuery(raw="no nuts", avoid_allergens=["nuts"]))
    # a $nin over allergen_signals so docs that COMMONLY USE nuts are dropped;
    # docs with no allergen data still pass (and are flagged).
    assert c == {"attributes.allergen_signals": {"$nin": ["nuts"]}}


def test_confirm_is_always_set_when_allergen_named():
    msg = allergen_confirm(StructuredQuery(raw="no nuts", avoid_allergens=["nuts"]))
    assert msg is not None and "nuts" in msg.lower()
    assert allergen_confirm(StructuredQuery(raw="biryani")) is None
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_allergen_gate.py -v`
Expected: FAIL — `ModuleNotFoundError: src.services.finder.allergen_gate`.

- [ ] **Step 3a: Implement** — create `src/services/finder/allergen_gate.py`:

```python
"""Medical allergen-avoid gate. Conservative: EXCLUDE places whose enrichment
`allergen_signals` flags an avoided allergen (the tag means 'commonly uses X',
not 'contains X'), and ALWAYS surface a 'confirm with staff — we can't guarantee'
caption. Docs with no allergen data still pass (we can't claim they're unsafe),
but the caption applies to every result when an allergy was named."""
from src.models.finder import StructuredQuery


def _allergen_clause(q: StructuredQuery) -> dict | None:
    """Mongo clause dropping docs whose allergen_signals contains any avoided
    allergen. None when no allergen was named."""
    allergens = [a for a in (q.avoid_allergens or []) if a]
    if not allergens:
        return None
    return {"attributes.allergen_signals": {"$nin": allergens}}


def allergen_confirm(q: StructuredQuery) -> str | None:
    """Always-on medical caption when the diner named an allergy. Never a
    guarantee — allergen_signals is 'commonly uses', and coverage is partial."""
    allergens = [a for a in (q.avoid_allergens or []) if a]
    if not allergens:
        return None
    names = ", ".join(allergens)
    return f"Tell staff about your {names} allergy — we can't guarantee a {names}-free kitchen."
```

- [ ] **Step 3b: Wire into the orchestrator** — in `src/services/finder/orchestrator.py`:

(i) Add to the imports: `from src.services.finder.allergen_gate import _allergen_clause, allergen_confirm`.

(ii) In `build_base_filter`, immediately AFTER the dietary block (the `if q.dietary_strict:` block from Plan C), add:
```python
    # Allergen avoid (medical, v2 only). Exclude places that COMMONLY USE an
    # avoided allergen; docs with no allergen data still pass (flagged at the
    # response). Never relaxed.
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        _ac = _allergen_clause(q)
        if _ac:
            f["$and"] = f.get("$and", []) + [_ac]
```

(iii) In `recommend()`, in the `pick_out`/`backups_out` block (added in Plan C), ALSO set the allergen caption. Change:
```python
    pick_out = _to_out(pick)
    pick_out.confirmDietary = dietary_confirm(pick, q)
    backups_out = []
    for b in backups:
        bo = _to_out(b)
        bo.confirmDietary = dietary_confirm(b, q)
        backups_out.append(bo)
```
to also set `allergenConfirm` (same value for every result — it's query-level):
```python
    _allergen_msg = allergen_confirm(q)
    pick_out = _to_out(pick)
    pick_out.confirmDietary = dietary_confirm(pick, q)
    pick_out.allergenConfirm = _allergen_msg
    backups_out = []
    for b in backups:
        bo = _to_out(b)
        bo.confirmDietary = dietary_confirm(b, q)
        bo.allergenConfirm = _allergen_msg
        backups_out.append(bo)
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_allergen_gate.py tests/test_ranking_orchestrator_flag.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/allergen_gate.py src/services/finder/orchestrator.py tests/test_allergen_gate.py
git commit -m "feat(finder): allergen-avoid gate ($nin allergen_signals) + always-on confirm caption (v2)"
```

---

## Task 3: Live validation (controller-run)

**Files:** none (operational).
- [ ] With `FINDER_RANKING_V2=1`, run "nut free dessert in bandra", "no shellfish seafood in bandra", "gluten free in bandra" → confirm the pick carries an `allergenConfirm` caption and a place that commonly uses the allergen is dropped. Record results.

---

## Self-Review (completed)
- **Spec coverage (§5 allergen):** cue-gated parse so naming a nut dish ≠ avoiding nuts ✓ (Task 1); conservative `$nin` exclusion of likely-exposure docs ✓; always-on medical "confirm, can't guarantee" caption ✓ (Task 2); flag-gated, v1 unchanged ✓.
- **Placeholder scan:** none. **Type/name consistency:** `_rules_avoid_allergens`, `avoid_allergens`, `_allergen_clause`, `allergen_confirm`, `allergenConfirm` consistent; vocab matches the enrichment `allergen_signals` (nuts/dairy/gluten/shellfish/egg/soy).
- **Known follow-up:** allergen_signals is ~53% LLM-only (Plan A didn't derive allergens) — the gate is conservative-by-exclusion + the caption is always shown, so partial coverage degrades safely. The PWA device-scoped **Plate profile** (persist + auto-inject dietary/allergens, edit in /me) is the remaining frontend plan (C3).
