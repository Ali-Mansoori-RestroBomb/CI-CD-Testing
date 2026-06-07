# Review Intelligence — Stage B (Enrichment Fields) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Extend the LLM enrichment to extract the Review-Intelligence signals the fair ranking needs — `genuine_love`, `gem_signal`, `serves_as`, `sample_implied_rating` — India-aware, from the deep review sample Stage A now stores.

**Architecture:** Add the 4 fields to `EnrichedAttributes` (schemas.py), to the JSON the LLM returns + its field instructions + few-shot examples (enrich_vibe.py), and to `_to_attrs` with clamping/vocab cleaning. Bump `schema_version` to `v4`. The existing `enrich_pending`/`enrich_redo` runners then populate them (re-enrich on the deep reviews).

**Tech Stack:** Python 3.10 · pytest (LLM mocked). **Spec:** `docs/superpowers/specs/2026-05-31-review-intelligence-fair-ranking-design.md` (Layer 1).

## Conventions
- `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. `-q -p no:cacheprovider`.
- These modules import without `bs4`. Branch `feat/restaurant-finder-v0`. Commit per task.

---

## Task 1: `EnrichedAttributes` — new fields

**Files:** Modify `sling-agentic-module/src/ingest/schemas.py`; Test `sling-agentic-module/tests/test_ingest_schemas.py`.

- [ ] **Step 1: Failing test** (append to `tests/test_ingest_schemas.py`):
```python
def test_enriched_attributes_has_review_intelligence_fields():
    from src.ingest.schemas import EnrichedAttributes
    a = EnrichedAttributes()
    assert a.genuine_love == 0.0 and a.gem_signal == 0.0
    assert a.serves_as == [] and a.sample_implied_rating is None
    a2 = EnrichedAttributes(genuine_love=0.8, gem_signal=0.6,
                            serves_as=["dessert", "ice_cream"], sample_implied_rating=4.6)
    assert a2.genuine_love == 0.8 and a2.serves_as == ["dessert", "ice_cream"]
    assert a2.sample_implied_rating == 4.6
```

- [ ] **Step 2: Run, verify FAIL** (`tests/test_ingest_schemas.py::test_enriched_attributes_has_review_intelligence_fields`).

- [ ] **Step 3:** In `schemas.py`, find the `class EnrichedAttributes(BaseModel):` block. After the `reviewer_cohort_quality` field (and before the `enrichment: EnrichmentMeta` field), add:
```python
    # Review-Intelligence (Layer 1, 2026-06-01) — extracted from review TEXT.
    genuine_love: float = Field(
        default=0.0,
        description="0-1: depth/authenticity of praise (specific dish-named, "
        "emotional raving high; flat 'good food' low). Quality, not star count.",
    )
    gem_signal: float = Field(
        default=0.0,
        description="0-1: hidden-gem-ness — reviewers calling it underrated / "
        "chhupa rustam / hole-in-the-wall + love disproportionate to fame.",
    )
    serves_as: list[str] = Field(
        default_factory=list,
        description="CLOSED vocab of what people actually go there FOR: dessert, "
        "ice_cream, savory_snack, street_food, full_meal, cafe, drinks_bar, "
        "bakery_sweet, bakery_savory. The intent gate (a pav bakery is bakery_savory, not dessert).",
    )
    sample_implied_rating: Optional[float] = Field(
        default=None,
        description="1-5: the rating the SAMPLED reviews imply — for the gap test "
        "(if much higher than the true average, the visible reviews are cherry-picked).",
    )
```

- [ ] **Step 4: Run, verify PASS.** **Step 5: Commit** (`schemas.py` + test): `feat(ingest): EnrichedAttributes review-intelligence fields`.

---

## Task 2: `enrich_vibe` — emit + build the new fields (India-aware)

**Files:** Modify `sling-agentic-module/src/ingest/enrich_vibe.py`; Test `sling-agentic-module/tests/test_enrich_vibe.py` (create).

- [ ] **Step 1: Failing test** — create `tests/test_enrich_vibe.py`:
```python
from src.ingest.enrich_vibe import _to_attrs, _SERVES_AS_VOCAB


def test_to_attrs_builds_review_intelligence_fields_with_cleaning():
    data = {
        "genuine_love": 0.85, "gem_signal": 0.7,
        "serves_as": ["dessert", "ice_cream", "NOT_A_REAL_TAG"],   # unknown dropped
        "sample_implied_rating": 4.9,
        "signature_dishes": ["kulfi falooda"],
    }
    a = _to_attrs(data, "anthropic", [])
    assert a.genuine_love == 0.85 and a.gem_signal == 0.7
    assert a.serves_as == ["dessert", "ice_cream"]          # vocab-filtered
    assert a.sample_implied_rating == 4.9


def test_to_attrs_clamps_and_defaults():
    a = _to_attrs({"genuine_love": 5, "gem_signal": -1, "sample_implied_rating": 99}, "x", [])
    assert a.genuine_love == 1.0 and a.gem_signal == 0.0      # clamped to [0,1]
    assert a.sample_implied_rating == 5.0                      # clamped to [1,5]
    a2 = _to_attrs({}, "x", [])
    assert a2.genuine_love == 0.0 and a2.serves_as == [] and a2.sample_implied_rating is None


def test_serves_as_vocab_has_the_gate_values():
    for v in ["dessert", "ice_cream", "savory_snack", "full_meal", "cafe", "bakery_savory"]:
        assert v in _SERVES_AS_VOCAB
```

- [ ] **Step 2: Run, verify FAIL** (cannot import `_SERVES_AS_VOCAB`).

- [ ] **Step 3a: Add the vocab + clamp helper.** Near the other vocab constants (e.g. after `_NEGATIVE_SIGNALS_VOCAB` / before `_to_attrs`), add:
```python
_SERVES_AS_VOCAB = [
    "dessert", "ice_cream", "savory_snack", "street_food", "full_meal",
    "cafe", "drinks_bar", "bakery_sweet", "bakery_savory",
]


def _clean_unit(val, lo: float = 0.0, hi: float = 1.0):
    """Clamp a number to [lo, hi]; return None on non-numeric (caller defaults)."""
    try:
        return max(lo, min(hi, float(val)))
    except (TypeError, ValueError):
        return None
```

- [ ] **Step 3b: Build the fields in `_to_attrs`.** Inside the `return EnrichedAttributes(...)` call, before the `enrichment=EnrichmentMeta(...)` line, add:
```python
        genuine_love=_clean_unit(data.get("genuine_love")) or 0.0,
        gem_signal=_clean_unit(data.get("gem_signal")) or 0.0,
        serves_as=_clean_str_list(data.get("serves_as"), vocab=_SERVES_AS_VOCAB, max_n=4),
        sample_implied_rating=_clean_unit(data.get("sample_implied_rating"), 1.0, 5.0),
```
And change the EnrichmentMeta `schema_version="v3"` to `schema_version="v4"`.

- [ ] **Step 3c: Add the fields to the output-JSON template + instructions + a few-shot.** In the prompt string(s) in `enrich_vibe.py`:
  - In the JSON template block (the one listing `"signature_dishes": [], ... "why": ""`), add these keys: `"genuine_love": 0.0, "gem_signal": 0.0, "serves_as": [], "sample_implied_rating": null,`.
  - In the field-instructions section, add:
    ```
    - genuine_love: 0.0-1.0. How GENUINELY loved is this place, from the review TEXT (not the star number)? Specific, emotional, dish-named raving scores high — incl. Hinglish love markers: swaad, lajawab, mast, ekdum, yaad aata hai, paisa vasool, "best X I've had", "drove far for it". Flat generic "good food, nice place" or marketing-bot text scores low.
    - gem_signal: 0.0-1.0. Is this an under-discovered HIDDEN GEM? High when reviewers say hidden gem / underrated / chhupa rustam / hole-in-the-wall / local secret / "no one knows about this" / paisa vasool, and the love is disproportionate to its fame. Low for an obvious well-known chain.
    - serves_as: CLOSED VOCABULARY — what people actually GO there for (use the dishes + reviews, NOT the Google category): {serves_as_vocab}. A bakery known for pav/bread/khari/samosa is bakery_savory + savory_snack (NOT dessert). A place known for kulfi/falooda/cakes/pastries/ice cream is dessert / ice_cream / bakery_sweet. A sit-down meal spot is full_meal. Pick 1-3.
    - sample_implied_rating: 1.0-5.0. Based ONLY on the review texts given, what overall rating do they imply? (Used to spot cherry-picked reviews.)
    ```
    If the instructions use a `{serves_as_vocab}` placeholder, format it with `", ".join(_SERVES_AS_VOCAB)` wherever the other vocabs are formatted into the prompt; otherwise inline the list.
  - Add the four keys to at least one few-shot example's JSON (sensible values, e.g. a dessert place: `"genuine_love": 0.8, "gem_signal": 0.55, "serves_as": ["dessert","ice_cream"], "sample_implied_rating": 4.6`).

- [ ] **Step 4: Run, verify PASS** (`tests/test_enrich_vibe.py`) + confirm the module imports: `PYTHONPATH=. <venv>/python -c "import src.ingest.enrich_vibe; print('ok')"`.

- [ ] **Step 5: Commit** (`enrich_vibe.py` + test): `feat(ingest): enrichment emits genuine_love/gem_signal/serves_as/sample_implied_rating (India-aware)`.

---

## Task 3: Re-enrich Mira Road on the new schema (operational)

**Files:** none. (Existing MMR docs are `v3`-enriched; re-enrich to populate v4 fields on the deeper reviews.)

- [ ] **Step 1: Check the re-enrich path.** Read `scripts/enrich_redo.py` (and `enrich_pending.py`) to see how to force re-enrichment of already-enriched docs — by `--area-regex` + ignoring `enrichedAt`, or a `--schema-version` filter. Use whichever re-runs v3 docs.

- [ ] **Step 2: Re-enrich a Mira Road batch:**
```bash
cd sling-agentic-module
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m scripts.enrich_redo --area-regex 'Mira Road' --limit 30  # adjust flags to what the script supports
```
(If `enrich_redo` lacks the right flags, use `enrich_pending` with whatever forces re-enrichment; the goal is v4 fields on ~30 Mira docs.)

- [ ] **Step 3: Verify the new fields landed:**
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "
from pymongo import MongoClient
from src.config.settings import settings
kw={'serverSelectionTimeoutMS':8000}
if getattr(settings,'mongodb_tls_skip_verify',False): kw['tlsAllowInvalidCertificates']=True
db=MongoClient(settings.mongodb_uri,**kw).get_default_database()
for d in db.finderrestaurants.find({'area':{'\$regex':'Mira Road','\$options':'i'},'attributes.serves_as.0':{'\$exists':True}}).limit(5):
    a=d['attributes']
    print(d['name'][:30], '| serves_as:', a.get('serves_as'), '| love:', a.get('genuine_love'), '| gem:', a.get('gem_signal'), '| implied:', a.get('sample_implied_rating'))
"
```
Expected: dessert/ice-cream places show `serves_as` with dessert/ice_cream; a savory bakery shows `bakery_savory`; `genuine_love`/`gem_signal`/`sample_implied_rating` populated.

- [ ] **Step 4:** No commit (data). Note results.

---

## Done criteria
- `EnrichedAttributes` has the 4 fields; `enrich_vibe` emits + cleans them; `schema_version=v4`; India love/gem markers + `serves_as` guidance in the prompt.
- Unit tests pass (LLM mocked). Re-enriched Mira docs show sensible `serves_as`/`genuine_love`/`gem_signal`.
