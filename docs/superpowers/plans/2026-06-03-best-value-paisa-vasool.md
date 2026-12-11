# Best Value / Paisa Vasool — Concierge Capability Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.
> **Branch:** `feat/restaurant-finder-v0`. Brain `sling-agentic-module/`, PWA `finder-pwa/`.

**Goal:** answer Gen-Z "best deal / cheap-but-good / paisa vasool" search **inside the concierge** (the hero input — not a separate Deals page) by ranking **most-loved-per-rupee**, not just cheapest. Zero merchant supply; pure own-data discovery. Works on today's data, gets sharp after the v7 enrichment populates `price_tier` across the catalog.

**The key idea:** distinct from plain "cheap" (which only lifts low price). **Value = `genuine_love × cheapness`** — a ₹250 place everyone raves about beats both a ₹250 mediocre place AND a ₹2,000 merely-good place. Intent-gated (fires only on value intent; neutral otherwise, so normal queries are unaffected).

**Tech:** Python (query_understanding + scoring) · React (concierge card framing) · pytest/vitest.
PYTEST ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`. PWA `npm run test:run`/`npm run build`.

## Existing (reuse, don't rebuild)
- `query_understanding.py`: `_rules_price_intent` → `price_intent="cheap"|"premium"` (`_VALUE_INTENT_RE`-style regex ~L499) + `budget_band`/`budget_max_per_head_inr`.
- `scoring.py`: `_price_fit(attrs, q)` (bidirectional, intent-gated) + `comps["genuine_love"]` (GENUINE_LOVE_WEIGHT) + the post-confidence additive sum in `score_one`.
- `StructuredQuery` (`models/finder.py`): `price_intent`, `budget_band`, `budget_max_per_head_inr`.

---

## Task 1: `value` intent in query_understanding

**Files:** Modify `src/services/finder/query_understanding.py`, `src/models/finder.py`; Test `tests/test_query_understanding.py`.

### Step 0: READ `query_understanding.py` — `_rules_price_intent` + the cheap/premium regexes + how the parsed fields are set on `StructuredQuery` + an existing parser test.

- [ ] **Step 1: Failing test** — `tests/test_query_understanding.py`:
```python
def test_value_intent_detected():
    for q in ["best value dinner in bandra", "paisa vasool thali", "value for money biryani",
              "good but cheap cafe", "where's worth it near me", "bang for buck"]:
        sq = understand(q, ...)        # match the real understand() signature
        assert sq.value_intent is True
def test_plain_cheap_is_not_value():
    sq = understand("cheapest food near me", ...)
    assert sq.value_intent is False        # plain "cheap"/"cheapest" → price_intent cheap, NOT value
def test_normal_query_no_value():
    sq = understand("romantic dinner in bandra", ...)
    assert sq.value_intent is False
```
(Adapt to the real `understand()` signature / how parser fields are accessed — read the existing tests.)

- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement**
  - `models/finder.py`: add `value_intent: bool = False` to `StructuredQuery` (with a short Field description: "best-value / paisa-vasool intent — rank most-loved-per-rupee").
  - `query_understanding.py`: add `_VALUE_RE = re.compile(r"\b(?:value[\s-]*for[\s-]*money|paisa[\s-]*vasool|best[\s-]*value|bang[\s-]*for[\s-]*(?:the[\s-]*)?buck|worth[\s-]*it|good[\s-]*(?:but|and)[\s-]*cheap|cheap[\s-]*(?:but|and)[\s-]*good|affordable[\s-]*(?:but|and)[\s-]*good)\b", re.I)`. A `_rules_value_intent(s) -> bool` returns `bool(_VALUE_RE.search(s))`. Set `value_intent` on the StructuredQuery in the rules path (and ensure the LLM path / merge preserves it — if understand() merges rules+LLM, OR the value flag in). When `value_intent` is True, ALSO ensure `price_intent` leans `"cheap"` (value implies a price lean) if not already set — so `_price_fit` cooperates.
  - Keep it deterministic (regex, no LLM needed for this flag).
- [ ] **Step 4:** Run → PASS + `PYTEST tests/ -k "query_understanding or understand" -q --ignore=tests/test_zomato_scrape.py` (no regression).
- [ ] **Step 5: Commit** `feat(finder): detect value/paisa-vasool intent in query understanding`.

---

## Task 2: `value_fit` ranking term (most-loved-per-rupee)

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring.py` (or `tests/test_dual_axis_scoring.py`).

### Step 0: READ `scoring.py` — `_price_fit`, how `comps["genuine_love"]` is read (`attrs.get("genuine_love")`), the `price_tier` ordinal mapping (value/mid/premium/luxury), the post-confidence additive sum in `score_one`, the weight constants (GENUINE_LOVE_WEIGHT, PRICE_FIT_WEIGHT), and the `comps`/`breakdown` dict.

- [ ] **Step 1: Failing test** — `tests/test_value_scoring.py`:
```python
# value intent: a high-love CHEAP place must beat a high-love EXPENSIVE place AND a low-love cheap place
def test_value_fit_rewards_love_per_rupee():
    q = _q(value_intent=True)                     # StructuredQuery with value_intent
    loved_cheap   = _doc(genuine_love=0.9, price_tier="value")
    loved_pricey  = _doc(genuine_love=0.9, price_tier="luxury")
    meh_cheap     = _doc(genuine_love=0.1, price_tier="value")
    vf = lambda d: _value_fit(d["attributes"], q)
    assert vf(loved_cheap) > vf(loved_pricey)     # cheaper, same love → more value
    assert vf(loved_cheap) > vf(meh_cheap)        # same price, more love → more value
def test_value_fit_neutral_without_intent():
    assert _value_fit({"genuine_love":0.9,"price_tier":"value"}, _q(value_intent=False)) == 0.0
def test_value_fit_neutral_without_price():
    assert _value_fit({"genuine_love":0.9}, _q(value_intent=True)) == 0.0   # no price_tier → neutral
```
(Adapt `_q`/`_doc` helpers + the `_value_fit` signature to the file's real patterns — mirror the existing `_price_fit` tests.)

- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement**
  - `_value_fit(attrs, q) -> float`: `0.0` when `not q.value_intent`. Else: read `love = float(attrs.get("genuine_love") or 0.0)` and `tier = attrs.get("price_tier")`; `0.0` if no `price_tier` (neutral — degrades gracefully on un-priced docs). Map tier → a cheapness multiplier (value:1.0, mid:0.6, premium:0.2, luxury:0.0). `return love * cheapness`. (Quality-per-rupee: high love × cheap → high; loved-but-pricey or cheap-but-meh → low.)
  - Add `VALUE_FIT_WEIGHT` (≈ 3.0 — peer of genuine_love/dish_match; enough to reorder for value queries, not to dominate). Wire `comps["value_fit"] = _value_fit(attrs, q)` + `VALUE_FIT_WEIGHT * comps["value_fit"]` into the post-confidence additive sum + the returned `breakdown`. Post-confidence + intent-gated = zero impact on non-value queries.
- [ ] **Step 4:** Run → PASS + `PYTEST tests/ -k "scoring or value or dual_axis" -q --ignore=tests/test_zomato_scrape.py` (no regression — existing scoring unchanged when value_intent False).
- [ ] **Step 5: Commit** `feat(finder): value_fit ranking — most-loved-per-rupee, intent-gated (paisa vasool)`.

---

## Task 3: concierge framing + paisa-vasool badge (PWA)

**Files:** Modify the concierge pick-sentence + the card (`finder-pwa/src/components/finder/ConciergeCard.jsx` and/or the recommend card / `cardActions`); maybe the brain concierge `_SYS` for the value voice. Test light.

### Step 0: READ `ConciergeCard.jsx` (the pick sentence + badge area) + how the brain concierge writes the pick line (`concierge.py` / the response). Find where a "why this place" line + any existing badges render.

- [ ] **Step 1: Implement**
  - **Badge:** when the result is a value pick (the response/card carries a `value` flag OR the doc is value-tier + high-love on a value query), render a small **🪙 paisa vasool** / **top value** badge on the card. (Pass a `value: true` flag through the recommend/concierge response when `value_intent` produced the slate, OR derive it client-side from price_tier+love — pick the simplest that's reliable; backend flag is cleaner.)
  - **Voice (optional, cheap):** the concierge pick sentence on a value query should tie to value ("unreal food, won't dent your wallet") — a small `_SYS` nudge in `concierge.py` (in the cached prefix, like the other guardrails) so the LLM frames value picks that way. Keep it minimal; don't over-engineer.
- [ ] **Step 2:** PWA: `npm run test:run` green + `npm run build` clean (light test that the badge renders when the value flag is set). Brain: if you touch `concierge.py`/response, `PYTEST tests/ -k concierge -q` green.
- [ ] **Step 3: Commit** `feat(finder): paisa-vasool badge + value framing on concierge picks`.

---

## Final verification
- `understand("paisa vasool thali")` → `value_intent True`; "cheapest food" → False; normal query → False.
- `_value_fit`: loved-cheap > loved-pricey > meh-cheap on a value query; 0.0 without intent or without price_tier; non-value queries' scores unchanged (regression green).
- PWA: the 🪙 badge shows on value picks; build clean.
- **Data note:** rich after the v7 enrichment run (price_tier + genuine_love across ~10–15k). Pre-v7 it works on the ~1,886 v4-enriched docs (value picks limited to those with price_tier). This is expected — ship now, sharpens after v7.

## Self-review notes
- **Value ≠ cheap** — `_value_fit` is `love × cheapness`, NOT just cheapness. That's the whole point.
- **Intent-gated + post-confidence** — zero effect on non-value queries (mirror `_price_fit`/`experience_fit`).
- **Degrades on un-priced docs** — `_value_fit` returns 0.0 with no `price_tier`, so pre-v7 docs aren't wrongly ranked; the feature just gets better as price data fills in.
- Reuse `genuine_love` + `price_tier` (already in the schema/scoring) + the existing `price_intent` plumbing.
