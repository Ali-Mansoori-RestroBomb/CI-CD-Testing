# Finder Ranking v2 — Relevance-First Engine + Adaptive Conversation

**Date:** 2026-06-08
**Status:** Design (approved in brainstorm; pending spec review → plan)
**Owners:** finder
**Supersedes/extends:** `docs/finder/v0-ranking-spec.md`, the additive scorer in `sling-agentic-module/src/services/finder/scoring.py`

---

## 1. Context & Problem

Finder is live (`restrofinder.com` / `app.restrofinder.com`), data is enriched (v7 done, photos hosted). But the **core ranking is single-sided**: the same place wins regardless of the query.

**Live evidence (2026-06-08, same device, Bandra coords):**

| Query | Winner | What it is |
|---|---|---|
| biryani in bandra | **Hitchki** | Bar · Cocktail bar · Event venue |
| best chicken in bandra | **Hitchki** | Bar · Cocktail bar · Event venue |
| pizza in bandra | **Hitchki** | Bar · Cocktail bar · Event venue |
| romantic dinner in bandra | House of Mandarin | Chinese (vibe path worked) |
| cheap south indian in bandra | Mysore Thatte Tales | South Indian (cuisine path worked) |

The backups also repeat across queries (Freny's appears for biryani, chicken, pizza, romantic, *and* south indian).

**Root cause (confirmed in `scoring.py`):** the final score is an additive sum dominated by ~12–16 points of *query-independent* "quality mass" (`genuine_love ×4.0`, `bayes ×2.0`, `review_specificity ×2.0`, `cross_source ×1.5`, `footfall`, `first_party ×2.0`, `cohort`). The query-specific relevance is too weak to overcome it:
- `dish_match` is only +3.0 and an **exact set-membership** test (`{"biryani"} & signature_dishes`) — misses "chicken biryani".
- The multiplicative **relevance gate** is **binary** (1.0 vs 0.35) and **returns 1.0 (no gate)** when the parser doesn't classify the term as food intent — so specific dishes silently bypass it.
- `review_specificity` actually **rewards generalists** (more signature dishes ⇒ higher score) — backwards for "best biryani".

This is architectural, not a weight to nudge. Past patches (bar_fit, category_fit, flavor_boost, sweet_boost…) are symptoms of fighting the wrong shape.

## 2. Goals / Non-Goals

**Goals**
- Specific asks nailed (biryani → a biryani place), never lose the "best for *your* query" promise (else we lose to Google/Zomato/Swiggy).
- Vague asks (~40% of users) nailed too — great, *diverse* answers.
- Multilingual / Hinglish / regional / foreign phrasing understood.
- Compound & situational intents — "Sat night less crowded", "food + drink", "silence for a date", "bar hopping" — the moat aggregators can't serve.
- Safety-grade dietary (veg/Jain/vegan) and allergen handling that is **never violated**.
- Mathematically principled and explainable, with the same enrichment driving ranking *and* what we show.
- Calibrated against an eval harness, not by guessing.

**Non-Goals (this spec)**
- The concierge UI rebuild (it *consumes* this engine; chat orchestration is specified here but PWA chat polish is separate).
- New scraping/enrichment (v7 is done; we rank/display on existing fields).
- A learned/ML ranker (deterministic, explainable core; LLM only in understanding + optional concierge re-rank).

## 3. Architecture

A **4-stage pipeline** plus an **adaptive conversational layer**, replacing "fetch 100 → additive-sum-score".

```
raw query (one turn)
  │
  ▼
① UNDERSTAND  → Intent { food, vibe, constraints(dietary/allergen/fitness/crowd/…),
  │              place, mode, meta(vagueness, ambiguity, lang, specified/missing axes) }
  ▼
② RETRIEVE    → relevance-true candidate pool (Atlas Search: HARD gates + relevance bias)
  ▼
③ RANK        → score = match_strength × quality_modifier + situational
  ▼
④ ASSEMBLE    → diverse slate (pick + varied backups + near-miss)  OR  honest no-match
                 + engine-generated chips
  │
  ▼
CONVERSATION  → ANSWER | CLARIFY | RECOVER  (adaptive: answer if confident, else ask ONE
                 question with chips; ≤1–2 questions; accumulated intent across turns)
```

**Core scoring law:**
```
score(doc) = match_strength(doc, intent)        // [0,1]   relevance, graded, primary-dominated
           × quality_modifier(doc)              // [0.6,1.4] BOUNDED multiplier
           + situational(doc, intent, location) // additive, ungated, bounded
```
Three invariants: relevance is multiplicative & graded (not an additive nudge); quality is a *bounded modifier* that can reorder similar-relevance places but never manufacture relevance; vagueness is a first-class mode (no primary axis ⇒ quality + diversity decide).

## 4. The Intent schema

```
Intent {
  food:        { dishes[], cuisines[], category[], specialty }      // normalized, fuzzy
  vibe:        { occasion, moods[], experience }
  constraints: { price_intent, value_intent,
                 dietary[],            // HARD gate (veg/jain/vegan/eggetarian) — remembered
                 avoid_allergens[],    // HARD gate (medical) — remembered, disclaimed
                 health[],             // SOFT (protein/fiber/low_cal/low_carb/light_meal)
                 bar_required, food_plus_drink, seating[],
                 crowd_pref,           // lively | quiet | less_crowded
                 noise_pref,           // e.g. silence
                 time_window,          // open_now | late_night | sat_night | …
                 group_size,
                 soft_attrs[] }        // kid_friendly | work_friendly/wifi | sea_facing | pet_friendly
  place:       { area, sub_area, landmark, lat, lng }
  mode:        single | crawl                                       // bar/cafe-hopping
  meta:        { vagueness ∈ [0,1], ambiguity[], language,
                 specified_axes[], missing_axes[] }                 // drives chips + posture
}
```

## 5. Stage ① — Understand (robust, multilingual)

3 layers, resilient + multilingual:
1. **Normalize first** (feeds both rules and LLM): transliteration/slang map — Hinglish (`sasta→cheap`, `tadakta-fadakta→spicy`, `aas-paas→nearby`), regional ("misal", "curd rice"), common foreign phrasings. Extends existing `_hinglish_normalize`.
2. **Rules** (deterministic backbone): fuzzy dish dictionary (substring + edit-distance so "biryani" hits "chicken biryani"), cuisine/category/specialty, price/value, bar/food+drink, crowd/noise/time, dietary/allergen/health, landmark/sub-area, group size. **Guarantee: any recognized food word always populates `food.*` + a dish→cuisine inference** — no silent bypass of relevance.
3. **LLM augment** (multilingual brain): Haiku/4o-mini fills foreign/odd phrasing, compound intents, `vagueness`, and `ambiguity` (e.g. "cheesy" → `[pizza, cheesecake]`). Rules-only fallback on cost-cap/outage (existing resilience; degrades in quality, never availability).

Beyond filters, the parse emits `vagueness`, `ambiguity`, and `specified/missing axes` — the fuel for the adaptive conversation.

## 6. Stage ② — Retrieve (relevance-true pool)

One **Atlas Search** query from the Intent:
- **Hard filters** (`must`/`filter`, before ranking): geo (area or radius), **dietary gate**, **allergen exclude**, `bar_required`, price ceiling, open-now (when time-critical). Out-of-bounds places can't enter the pool.
- **Relevance bias** (`should`, weighted): dish/term over `signature_dishes`+`must_try_dish`+name+review snippets; cuisine/category/specialty; normalized raw text. Pool returns **already ordered by match** — specialists guaranteed in-pool (fixes the 100-doc natural-order cap that drops the long tail).
- **Vague** → hard gates only; broad pool; ranking + diversity decide.
- **Sparse area** → existing relaxation hierarchy (widen radius / drop soft constraints), reported in `relaxed[]` for honesty.

## 7. Stage ③ — Rank (the math)

### 7.1 `match_strength ∈ [0,1]` — primary-dominated relevance
Per-axis scores in [0,1] for each axis the query specifies:
- **dish centrality** (replaces binary dish_match): `must_try_dish==dish → 1.0` · in `signature_dishes → 0.8` · in reviews/name → 0.6 · cuisine-implies-dish → 0.4 · else 0. Fuzzy + multilingual.
- **cuisine** (exact 1.0 / related 0.6) · **specialty** = `specialty_strength[token]` · **category** (1.0 if asked type) · **vibe/occasion** (occasion-weight fit) · **fitness** (macro match) · **constraints** (crowd/noise/time/food+drink/sea-facing/work/kid — each 0..1) · **dietary-within-allowed** (dedicated jain/vegan ranks higher) · **price/value fit**.

Combine with **primary dominance**:
```
match_strength = primary_match × (0.5 + 0.5 · secondary_match)
```
- `primary_match` = score of the dominant ask (dish/cuisine/category for food queries; vibe for experiential). **The gate** — low primary ⇒ low match regardless of secondaries.
- `secondary_match` = weighted avg of other active axes, modulating within [0.5, 1.0].
- **Vague** (no primary) ⇒ `primary_match = 1.0` for all ⇒ quality + diversity decide.

### 7.2 `quality_modifier ∈ [0.6, 1.4]` — bounded
Normalize quality (genuine_love · bayes · cross_source · recency, with fraud guards — distribution/gap/generic — pulling down) to [0,1] via **catalog-percentile** normalization (so signals are comparable), then map linearly to [0.6, 1.4]. Reorders similar-relevance places; can never lift an irrelevant one.

### 7.3 `situational` — additive, ungated, bounded
proximity (existing distance factor), open-now boost, **less-crowded boost (inverse `popularTimes` for the window)**, festival, first-party lift. Capped so they nudge, never dominate.

### 7.4 Worked example — "biryani in bandra"
| Place | primary (biryani) | match_strength | ×quality | +situational | **score** |
|---|---|---|---|---|---|
| Biryani specialist | must_try=biryani → 1.0 | ~1.0 | ×1.1 | +0.2 | **≈1.30** |
| Hitchki (bar) | not central → ~0.15 | ~0.15 | ×1.4 | +0.1 | **≈0.31** |

The bar's 1.4× quality can't rescue 0.15 relevance. Biryani → biryani, by construction.

### 7.5 No-match floor (relevance-aware)
If top `match_strength` < floor (primary axis genuinely unserved nearby) → **no-match → recover** (nearest alt + narrowing chip) instead of a confident wrong answer.

## 8. Dietary · Allergen · Fitness (the "Plate" profile)

| Class | Rule | Type |
|---|---|---|
| Jain | no meat/egg/onion/garlic/root veg | HARD exclude (strictest) |
| Vegan | no meat/egg/dairy/honey | HARD exclude |
| Pure veg | no meat/egg | HARD exclude |
| Eggetarian | veg + egg | HARD exclude (meat) |
| Non-veg | everything | no filter; veg/non-veg mood = SOFT |
| Allergen (nuts/shellfish/gluten/dairy/egg/soy) | avoid | HARD avoid (medical), disclaimed |
| Fitness (protein/fiber/cal/low-carb) | prefer | SOFT relevance axis |

- **Asymmetric & one-directional**: veg/Jain/vegan *remove* options and are never crossed; non-veg gets the full catalog with mood as a soft nudge.
- **Applied at retrieval (hard gate) + dish level (never suggest a violating dish) + ranking (soft bonus within the allowed set).**
- **Allergen = medical, conservative**: enrichment means "commonly uses X", not "free of X" → exclude likely exposure, never *guarantee*; always "**tell staff — we can't guarantee a nut-free kitchen.**"
- **Unknown handling**: for strict diets, exclude clear violations, include pure-veg/likely-friendly **flagged to confirm** — results without starving.
- **Remembered**: dietary + allergens are a **device-scoped profile** (set once / inferred / editable in `/me`), carried into every Intent automatically; per-query may override upward only for non-veg.
- **Soft attrs** fire only when asked: kid-friendly (`group_friendly`+family mood), work-friendly/wifi (`good_for_mood:work_friendly`+quiet), sea-facing (`sea_facing`), pet-friendly (`outdoor`+pet signal — *data thin, flag honestly*).

## 9. Compound & situational intents

- **Crowd**: `popularTimes[day][hour]` for the window; `less_crowded` **inverts** busyness, `lively` keeps it — bidirectional, intent-driven.
- **Silence**: `noise_level=quiet` + ambience lift; loud/DJ/party demoted (`vibe_mismatch`).
- **Food + drink**: combined `bar=True` **AND** real food (full-meal `serves_as`/food cuisines).
- **Time-aware**: `open_hours` for the window (hard for open-now) + time-appropriateness + crowd-at-that-time.
- **Crawls** (`mode: crawl`): a **geo-clustered route of 3–5 spots within walking distance**, not a single pick — a distinct assembler output.

## 10. Stage ④ — Assemble (slate · fallback · chips)

- **Diverse slate (MMR)**: pick = top; backups = high score **but different facet** (cuisine/sub-area/price/vibe). near-miss = honest "would match if you relax X". Fixes repeating backups.
- **Honest fallback**: no in-bounds match over the floor → say so + nearest alt + one narrowing chip.
- **Engine-generated chips (deterministic, always valid)**: NARROW (disambiguate/clarify from `missing_axes` + real nearby facets), REFINE (post-answer adjacents: cheaper/cozier/open-now/more-lively), RECOVER (no-match). LLM phrases; engine backstops.

## 11. Conversational orchestration (adaptive)

Same engine powers `/recommend` (one-shot) and `/concierge` (multi-turn). The engine returns its **state** (known / missing / confidence); the conversation picks a mode:
- **ANSWER** (confident): pick + diverse slate + REFINE chips.
- **CLARIFY** (vague/ambiguous): ONE question + NARROW chips. ≤1–2 questions, never interrogate.
- **RECOVER** (no-match): nearest alt + RECOVER chips.

**Posture = adaptive** (answer when confident, ask one sharp chip-question when not). **Continuous chat = accumulated intent**: each turn merges into the running Intent and re-runs the pipeline; "refine = re-search, never repeat".

## 12. Consistency with review enrichment (explainability)

Every ranking signal **is** a v7 enrichment field, and the same fields render to the user:
- dish centrality ↔ `must_try_dish`/`signature_dishes` (deep-dive "what to order")
- `genuine_love`/`gem_signal`, `review_synthesis` ("what people say / heads-up"), `price_tier`, `dietary_nuance`/`allergen_signals`, `health_signals`, `serves_as`/`ambience`/`good_for_mood`/`noise_level`.

So the **"why this place" line is generated from the top contributing axes of the doc's own `match_strength`** — rank reason = card "why" = deep-dive = concierge sentence, all from one source. Grounded (can only claim what enrichment supports — same anti-hallucination guard the concierge uses) and degrades gracefully where enrichment is thin (no `must_try` claim if absent; dietary/allergen stays "confirm with staff").

## 13. Eval harness (build FIRST) & calibration

- Labeled set of ~40–60 queries across: specific dish, broad cuisine, vague, vibe/occasion, compound/situational, Hinglish, dietary, allergen, fitness, crawl — each with a **property assertion** (biryani → winner cuisine/must_try has biryani; Jain → winner has zero meat dishes; less-crowded → winner low busyness at window; romantic → quiet/cozy; "south indian" must still pass = no regression).
- Runs against the engine; reports pass-rate per category + regressions. Extends `scripts/smoke_engine.py`.
- Pure-function unit tests for `match_strength`, `quality_modifier`, normalization.
- **Weights are tuned to the harness, never blind.**

## 14. Rollout / migration

- Implement behind a flag `FINDER_RANKING_V2` (env). Keep v1 path callable.
- **Shadow mode**: run v2 alongside v1 on real traffic, log both picks (no user-facing change), diff. Calibrate weights with the harness + shadow diffs.
- Flip per-area or globally once the harness passes and shadow diffs look right (specific queries change, working cases — south indian/romantic — don't regress).
- `scoring.py` grows large; split into a `ranking/` package (`match.py`, `quality.py`, `situational.py`, `assemble.py`) so each unit is testable in isolation.

## 15. Files affected (initial)
- `src/models/finder.py` — Intent schema (extends `StructuredQuery`).
- `src/services/finder/query_understanding.py` — multilingual normalize, fuzzy dish, guarantees, vagueness/ambiguity, dietary/allergen/health/crowd/time parse.
- `src/services/finder/` new `retrieval.py` (Atlas Search relevance-true pool) + `orchestrator.py` wiring.
- `src/services/finder/scoring.py` → `ranking/` package (`match.py`, `quality.py`, `situational.py`).
- `src/services/finder/confidence.py` — relevance-aware no-match floor.
- `src/services/finder/` `assemble.py` — diverse slate + chips + crawl mode.
- `src/services/finder/concierge*.py` — consume engine state (modes, chips, accumulated intent).
- Profile storage (device-scoped dietary/allergen) — PWA `finderStorage` + Intent injection.
- `scripts/smoke_engine.py` → eval harness; new unit tests.

## 16. Open questions / future
- Per-dish love (vs place-level `genuine_love`) — needs review-text mining; later.
- Crawl routing quality (walking-distance clustering heuristic) — v1 simple, refine later.
- Exact weight values + the [0.6,1.4] / [0.5,1.0] / no-match-floor constants — set by calibration, not in this spec.
- RN mobile app inherits this engine via the same `/finder` API — no engine change.


 Coverage / do we need to scrape

  - Stations/areas: no major station missing; ~94 areas are thin/sparse (5–19
  docs), mostly outer MMR (Virar, Dombivli, Mankhurd, Kharkopar…).
  - Categories: strong on the big ones; thin on rare cuisines (korean 51, ramen
  31, bengali 14, vietnamese 11, andhra/peri 6, waffle 1); zero-tagged chaat 0 /
  jain 0 / street food 17 — a tagging gap, not supply.
  - Verdict: mostly NOT scraping. Biggest wins are enrichment (derive
  chaat/jain/street-food tags from reviews) + the dish→cuisine map. Targeted
  scraping only for genuinely-rare cuisines + outer-MMR thickening (gosom +
  Zomato backfill_zomato_urls.py).