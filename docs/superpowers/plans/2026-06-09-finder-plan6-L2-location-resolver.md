# Finder Plan 6 — Layer 2: Robust location resolution (typed = tapped)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`).

**Goal:** a typed location must resolve as well as a tapped area chip — colloquial names (BKC, SoBo, town), sub-areas (lokhandwala, bandstand), and typos (andehri) all land on a real searchable area; genuinely ambiguous input becomes a disambiguation signal (the *asking* is Layer 3).

**Architecture:** a new pure `locations.py` — an alias map + `resolve_location(text, known_areas)` returning `resolved | ambiguous | unknown`. A cached `known_areas()` pulls the catalog's distinct `area`/`subArea` so fuzzy matching is always current. A thin, flag-gated normalization in the area parse makes typed aliases/typos resolve immediately; Layer 3 consumes the `ambiguous`/`unknown` statuses to ask a disambiguation chip-question.

**Tech Stack:** Python 3.11 + pytest. Uses stdlib `difflib` (no new deps).

**Spec:** `…/2026-06-09-finder-concierge-conversational-narrowing-design.md` → "Robust location resolution".

---

## Background (verified)
- `query_understanding.py`: `_rules_area(raw)` extracts an area STRING; `_clean_area`, `_AREA_PATTERNS`, `_AREA_STOPWORDS`, `_NON_AREA`. The LLM/rules path sets `StructuredQuery.area` (a free string).
- `orchestrator.build_base_filter`: area is a case-insensitive regex on `area` OR `subArea`, via `_area_spelling_pattern(q.area)` (handles Indian spelling variants). **Area is NEVER relaxed** — so an unknown typed area → no_match (the planner should instead disambiguate). Docs have both `area` and `subArea`.
- `landmarks.py`: `LANDMARKS` (beaches/malls/stations with lat/lng + aliases + optional `parent`); the concierge landmark guard already resolves "near <POI>". Layer 2 does NOT duplicate POIs — it covers AREA/locality resolution.
- DB: `db.finderrestaurants` (motor). Distinct `area`/`subArea` = the canonical area vocabulary.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <p> -v` (from `sling-agentic-module/`).

---

## Task 1: `locations.py` — alias map + `resolve_location` (pure, TDD)

**Files:** Create `src/services/finder/locations.py`; Test `tests/test_locations.py`.

- [ ] **Step 1: failing test** — `tests/test_locations.py`:
```python
from src.services.finder.locations import resolve_location, normalize_alias

KNOWN = [
    "bandra west", "bandra east", "bandra kurla complex", "andheri west",
    "andheri east", "lokhandwala", "lower parel", "parel", "colaba",
    "fort", "juhu", "powai", "matunga", "dadar", "worli", "khar",
]


def test_alias_bkc_to_bandra_kurla():
    assert normalize_alias("bkc") == "bandra kurla complex"
    r = resolve_location("bkc", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "bandra kurla complex"


def test_alias_sobo_and_town():
    assert resolve_location("sobo", KNOWN)["status"] == "resolved"
    assert resolve_location("town", KNOWN)["status"] == "resolved"


def test_exact_known_area():
    r = resolve_location("lokhandwala", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "lokhandwala"


def test_substring_subarea():
    r = resolve_location("bandra west", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "bandra west"


def test_typo_fuzzy_resolves():
    r = resolve_location("andehri west", KNOWN)   # transposed 'eh'
    assert r["status"] == "resolved" and "andheri" in r["area"]


def test_ambiguous_returns_options():
    r = resolve_location("parel", KNOWN)          # 'parel' ⊂ 'lower parel' AND == 'parel'
    # both 'parel' and 'lower parel' are plausible → resolved to the exact OR ambiguous
    assert r["status"] in ("resolved", "ambiguous")
    if r["status"] == "ambiguous":
        assert "parel" in " ".join(r["options"]).lower()


def test_unknown_returns_unknown():
    r = resolve_location("zzzznowhere", KNOWN)
    assert r["status"] == "unknown"


def test_empty_is_unknown():
    assert resolve_location("", KNOWN)["status"] == "unknown"
```

- [ ] **Step 2: run → FAIL** (module missing).

- [ ] **Step 3: implement** — `src/services/finder/locations.py`:
```python
"""Plan 6 Layer 2 — robust AREA/locality resolution so a TYPED location resolves
as well as a tapped chip. Alias map (colloquial → canonical) + exact/substring +
difflib fuzzy match against the catalog's known areas. Returns resolved /
ambiguous / unknown; the concierge (Layer 3) turns ambiguous/unknown into a
disambiguation chip-question. POIs ('near phoenix') stay in landmarks.py."""
from __future__ import annotations

import difflib
import re

# Colloquial / abbreviation → canonical area (lowercase). Extend freely.
_ALIAS_MAP = {
    "bkc": "bandra kurla complex",
    "sobo": "colaba", "so bo": "colaba", "south bombay": "colaba",
    "south mumbai": "colaba", "town": "fort", "ccity": "colaba",
    "lokhandwala andheri": "lokhandwala",
    "amboli": "andheri west", "four bungalows": "andheri west",
    "seven bungalows": "andheri west", "yari road": "versova",
    "hiranandani": "powai", "hiranandani powai": "powai",
    "linking road": "bandra west", "hill road": "bandra west",
    "pali hill": "bandra west", "pali naka": "bandra west",
    "carter road": "bandra west", "bandstand": "bandra west",
    "kemps corner": "kemps corner", "nepean sea road": "malabar hill",
    "lbs": "kurla", "ghatla": "chembur", "the suburbs": "andheri",
    "western suburbs": "andheri", "central suburbs": "ghatkopar",
}

_CLEAN_RE = re.compile(r"[^a-z\s]")


def _clean(text: str) -> str:
    return _CLEAN_RE.sub("", (text or "").lower()).strip()


def normalize_alias(text: str) -> str:
    """Map a colloquial/abbreviated location to its canonical form (or return the
    cleaned text unchanged)."""
    c = _clean(text)
    return _ALIAS_MAP.get(c, c)


def _resolved(area: str, matched: str) -> dict:
    return {"status": "resolved", "area": area, "matched": matched}


def resolve_location(text: str, known_areas: list[str], *, fuzzy_cutoff: float = 0.82) -> dict:
    """Resolve a typed location against the catalog's known area/subArea strings.
    Returns {status: resolved, area} | {status: ambiguous, options} |
    {status: unknown, query}. `known_areas` are canonical (any case)."""
    norm = normalize_alias(text)
    if not norm:
        return {"status": "unknown", "query": text}
    known_l = [a.lower() for a in known_areas if a]

    # 1. exact
    for a in known_l:
        if norm == a:
            return _resolved(a, text)
    # 2. substring either way (prefer the shortest known match = most specific area name)
    subs = sorted([a for a in known_l if norm in a or a in norm], key=len)
    if len(subs) == 1:
        return _resolved(subs[0], text)
    if len(subs) > 1:
        # if one is an exact token of `norm`, take it; else it's genuinely ambiguous
        token_exact = [a for a in subs if a == norm]
        if token_exact:
            return _resolved(token_exact[0], text)
        return {"status": "ambiguous", "options": subs[:3], "query": text}
    # 3. fuzzy (typos)
    close = difflib.get_close_matches(norm, known_l, n=3, cutoff=fuzzy_cutoff)
    if len(close) == 1:
        return _resolved(close[0], text)
    if len(close) > 1:
        return {"status": "ambiguous", "options": close[:3], "query": text}
    return {"status": "unknown", "query": text}
```

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_locations.py -v`. (If `test_ambiguous_returns_options` resolves instead of ambiguates because "parel" exact-matches first, that's acceptable per the test's `in (...)`.)
- [ ] **Step 5: commit**
```bash
git add src/services/finder/locations.py tests/test_locations.py
git commit -m "feat(finder): locations.py — alias map + resolve_location (typed locations resolve like chips)"
```

---

## Task 2: `known_areas()` — cached distinct catalog areas

**Files:** Modify `src/services/finder/locations.py`; Test `tests/test_known_areas.py`.

- [ ] **Step 1: failing test** — `tests/test_known_areas.py`:
```python
import asyncio
from src.services.finder import locations


class _FakeColl:
    def __init__(self, vals): self._vals = vals
    async def distinct(self, field):
        return self._vals.get(field, [])


class _FakeDB:
    def __init__(self, area, sub): self.finderrestaurants = _FakeColl({"area": area, "subArea": sub})


def test_known_areas_unions_area_and_subarea(monkeypatch):
    db = _FakeDB(["Bandra West", "Andheri"], ["Lokhandwala", "Andheri"])
    monkeypatch.setattr(locations, "_db", lambda: db)
    locations._known_cache.clear()
    out = asyncio.get_event_loop().run_until_complete(locations.known_areas())
    assert "bandra west" in out and "lokhandwala" in out
    assert out.count("andheri") == 1   # de-duped, lowercased
```

- [ ] **Step 2: run → FAIL** (`known_areas`/`_db`/`_known_cache` missing).

- [ ] **Step 3: implement** — append to `locations.py`:
```python
# ── cached known-area vocabulary from the catalog ──────────────────────────
from src.services.finder.db import get_db as _db  # confirm the real db accessor (see note)

_known_cache: list[str] = []


async def known_areas() -> list[str]:
    """Distinct lowercased area + subArea strings from the catalog (cached for the
    process). The fuzzy/validation vocabulary for resolve_location."""
    if _known_cache:
        return _known_cache
    db = _db()
    areas = await db.finderrestaurants.distinct("area")
    subs = await db.finderrestaurants.distinct("subArea")
    seen: list[str] = []
    out: list[str] = []
    for v in [*areas, *subs]:
        s = (str(v or "")).strip().lower()
        if s and s not in seen:
            seen.append(s)
            out.append(s)
    _known_cache.extend(out)
    return out
```
**NOTE:** the import `from src.services.finder.db import get_db as _db` is a GUESS — READ how `orchestrator.py` obtains the db (it uses a module-level `_db()`); use the SAME accessor (import it, or replicate the one-liner). The test monkeypatches `locations._db`, so `_db` must be a module-level name in `locations.py`.

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_known_areas.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/locations.py tests/test_known_areas.py
git commit -m "feat(finder): known_areas() — cached distinct catalog areas for fuzzy resolution"
```

---

## Task 3: normalize typed area in the pipeline (flag-gated)

**Files:** Modify `src/services/finder/orchestrator.py`; Test `tests/test_area_normalize.py`.

When `FINDER_RANKING_V2=1`, run the parsed `q.area` through `resolve_location` before `build_base_filter`, so typed aliases/typos resolve to a real area string. (Ambiguous/unknown are passed through unchanged here — Layer 3 turns those into a disambiguation chip-question; this layer just improves the happy path without regressing.)

- [ ] **Step 1: failing test** — `tests/test_area_normalize.py`:
```python
import asyncio
from src.services.finder import orchestrator, locations


def test_normalize_area_resolves_alias(monkeypatch):
    monkeypatch.setattr(locations, "known_areas",
                        lambda: _coro(["bandra kurla complex", "andheri west"]))
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area("bkc"))
    assert out == "bandra kurla complex"


def test_normalize_area_keeps_unknown(monkeypatch):
    monkeypatch.setattr(locations, "known_areas", lambda: _coro(["colaba"]))
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area("zzznowhere"))
    assert out == "zzznowhere"          # unknown → unchanged (no false rewrite)


def test_normalize_area_none(monkeypatch):
    out = asyncio.get_event_loop().run_until_complete(orchestrator._normalize_area(None))
    assert out is None


async def _coro(v):
    return v
```

- [ ] **Step 2: run → FAIL** (`_normalize_area` missing).

- [ ] **Step 3: implement** in `orchestrator.py`:
(a) Add the helper (module level):
```python
async def _normalize_area(area):
    """Plan 6 L2 — resolve a typed area against the catalog (alias/typo) so 'bkc'
    / 'andehri' land on a real area. Unknown/ambiguous → returned unchanged so we
    never silently rewrite to the wrong place (Layer 3 asks to disambiguate)."""
    if not area:
        return area
    from src.services.finder.locations import resolve_location, known_areas
    try:
        r = resolve_location(area, await known_areas())
    except Exception:
        return area
    return r["area"] if r.get("status") == "resolved" else area
```
(b) In `recommend()`, AFTER the parse + plate merge + follow-up merge, BEFORE `build_base_filter`, add (flag-gated):
```python
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        q.area = await _normalize_area(q.area)
```
Place it just before the `base_filter = build_base_filter(...)` line. Do not touch the v1 path.

- [ ] **Step 4: run → PASS** + no regression:
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_area_normalize.py tests/test_locations.py tests/test_known_areas.py tests/test_ranking_orchestrator_flag.py tests/test_finder_recommend.py -q
```
Expected: all pass.

- [ ] **Step 5: commit**
```bash
git add src/services/finder/orchestrator.py tests/test_area_normalize.py
git commit -m "feat(finder): resolve typed area (alias/typo) before search, v2-gated (unknown passes through)"
```

---

## Task 4: live check (controller, brain :8099, FINDER_RANKING_V2=1)
- [ ] Confirm via `/finder/recommend`:
  - "biryani in bkc" → results in Bandra Kurla Complex (alias resolved).
  - "cafe in andehri west" (typo) → Andheri results (fuzzy resolved).
  - "dinner in lokhandwala" → Lokhandwala/Andheri results (sub-area).
  - "food in sobo" / "in town" → South Mumbai (Colaba/Fort) results.
  - A normal area ("biryani in bandra") unchanged (no false rewrite).
  - A nonsense area ("food in zzznowhere") → still no_match (unchanged; Layer 3 will ask).
- [ ] Record findings (note which aliases/typos resolved + any that didn't — the gazetteer is iterative).

---

## Self-Review (completed)
- **Typed = tapped:** alias map (Task 1) + fuzzy/validation against live catalog areas (Tasks 1–2) + pipeline normalization (Task 3) → BKC/SoBo/lokhandwala/andehri-typo resolve. Disambiguation *asking* is Layer 3 (this layer returns the `ambiguous`/`unknown` statuses for it). ✓
- **No false rewrites:** unknown/ambiguous areas pass through unchanged (Task 3) — we never silently send a diner to the wrong place. ✓
- **Flag safety:** Task 3 normalization is `FINDER_RANKING_V2`-gated; v1 unchanged. `locations.py` is pure + has no import-time DB. ✓
- **Reuse not duplicate:** POIs stay in `landmarks.py`; spelling variants stay in `_area_spelling_pattern`; this adds the alias/fuzzy/validation layer on top. `known_areas()` is sourced from the live catalog (always current), cached per process. ✓
- **Placeholder scan:** none. Names: `resolve_location`/`normalize_alias`/`known_areas`/`_normalize_area`/`_ALIAS_MAP`/`_known_cache`. The `_db` accessor + `known_areas` import path are flagged for the implementer to confirm against the real code. ✓
