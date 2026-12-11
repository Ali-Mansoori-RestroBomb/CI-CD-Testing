# Finder Plan 2 + 3 — Cost-Free Tagging · Relevance Retrieval · Dietary Gates

**Date:** 2026-06-08
**Status:** Design (decisions confirmed; pending spec review → plan)
**Builds on:** `2026-06-08-finder-ranking-v2-design.md` (§6 Retrieve, §8 Dietary). Implements its Plan 2 + Plan 3 together, behind `FINDER_RANKING_V2`.

---

## 1. Context — both plans are data-gated (measured 2026-06-08, live catalog 22,795 active)

- **Dietary tags are sparse:** pure_veg 14%, **jain 2%**, **vegan 4%**, **halal 0%**, no_onion_garlic 0%; any `dietary_nuance` 57%; Google "Vegetarian restaurant" cuisine 7%.
- **Dish/category sparse:** `must_try_dish` 33%; chaat **0**, jain **0**, street food **17** docs tagged in `cuisines`.
- A *hard* Jain gate on 2% data → "jain food" = `no_match` almost everywhere. So the gates and the retrieval need richer tags first.

**Mine-able source data we ALREADY have (no scrape, no LLM):**
- **74% of docs have review text** (`sources.google.reviews[].text`, ~60 each).
- **34% have the parsed Google about-panel** (`sources.google.attributes`: serviceOptions, dietary, servesAlcohol, atmosphere, crowd…).
- `cuisines` (100%, Google categories) + `name` (100%).

**Decision (user, 2026-06-08): do the enrichment COST-FREE.** Haiku only adds nuance (`genuine_love` sentiment, review-synthesis prose) which is already ~74% done. The gaps blocking Plans 2/3 — *does this place serve biryani / is it veg / does it do chaat* — are exactly what deterministic review-mining does well, for **$0**.

## 2. Goals / Non-Goals

**Goals**
- Fill dish / dietary / category tags by rules over existing data → no LLM cost.
- Specific queries reach relevant places even when buried past the 100-doc cap (Mongo-side relevance pool).
- Dietary becomes a *safe, asymmetric, never-violated* gate that still returns results (no jain-everywhere-no_match).
- Allergen avoidance (medical, conservative); a device-scoped remembered Plate profile.
- All behind `FINDER_RANKING_V2`; v1 untouched.

**Non-Goals**
- No Haiku/LLM enrichment batch (explicitly cost-free).
- No new Atlas Search index (Mongo-side fetch first; Atlas dish-index is a later option).
- No scraping (separate outer-MMR/rare-cuisine track, deferred).
- Full review-synthesis/sentiment (already v7's job, done).

## 3. Workstream A — Cost-free rules tagging pass

New `sling-agentic-module/scripts/derive_tags.py` + `src/ingest/derive_tags.py` (pure functions).

**Per active doc, derive from existing fields (no network):**
- **Dishes** — mine `reviews[].text` against the dish dictionary (the 213-dish list already in `query_understanding`), count mentions:
  - `derived.signature_dishes` = dishes mentioned in ≥`MIN_MENTIONS` (e.g. 2) reviews.
  - `derived.must_try_dish` = the single most-mentioned dish (ties → highest-rated review's dish).
  - `derived.review_dish_count` = how many reviews named any dish (the real "review_specificity").
- **Dietary** — combine, OR-of-signals → `derived.dietary_nuance[]`:
  - Google cuisines regex: `vegetarian|pure veg` → pure_veg; `jain` → jain_available; `vegan` → vegan_options; `halal` → halal_certified.
  - Google about-panel (`sources.google.attributes`) dietary/serviceOptions when present.
  - Name regex: `shudh|pure veg|veg\b|jain|sattvic|udupi` → pure_veg/jain; `halal` → halal.
  - Review keyword mining: "jain (food|menu|options)", "vegan options", "halal", "no onion no garlic", "pure veg".
  - **Confidence:** `derived.dietary_confidence` = high (≥2 independent signals or an explicit Google/name tag) | low (single review mention).
- **Category** — cuisines + name + review keywords → `derived.categories[]` (chaat, street_food, dessert, bakery, cafe, seafood, bbq, …) for the zero-tagged ones.

**Write contract (no-clobber, like the about-backfill):**
- All derived fields go under `attributes.derived.*` (a distinct namespace) + `attributes.derived.at` timestamp + `attributes.derived.version`.
- The LLM v7 fields (`attributes.signature_dishes`, `genuine_love`, etc.) are **never overwritten**.
- Readers (scoring/retrieval/gates) prefer the LLM field when present, else fall back to `derived.*` — one helper `enriched_or_derived(doc, field)`.
- `update_one({$set: {"attributes.derived": ...}})`, `upsert=False`. Idempotent; `--dry-run` default; resumable.

**Testable as pure functions** over a fixture doc (reviews/about/name/cuisines) → expected tags. No DB/LLM in the unit tests.

## 4. Workstream B — Plan 2: Mongo-side relevance retrieval

In `orchestrator.build_base_filter` / the fetch path:
- The area-less branch already guarantees dish/activity/specialty matches in the pool (lines 677-694). **Extend the same guarantee to AREA queries:** when the query has dish/cuisine/category/specialty tokens, fetch the matching docs FIRST (a relevance query over `cuisines` + `attributes.signature_dishes` + `attributes.derived.*`), then fill to the cap with the general area fetch — de-duped, matches first. (Mirrors the existing cuisine-first fetch at lines 830-836, generalised.)
- Net: a relevant place is never dropped because it sat past the 100 natural-order docs within an area.
- No new index; reuses `cuisines`/`attributes` (indexed). Atlas dish/review index stays a documented later option.

## 5. Workstream C — Plan 3: dietary gates + Plate profile

**Asymmetric gate** in `build_base_filter` (replacing the bare `dietary_nuance $all` at line 642), gated on `FINDER_RANKING_V2`:
- **veg / jain / vegan / eggetarian → HARD exclude**, matched on the UNION of: `attributes.dietary_nuance` (LLM) ∪ `attributes.derived.dietary_nuance` ∪ Google `cuisines` regex ∪ name regex. Non-veg → no filter.
- **Unknown-handling (never starve):** for jain/vegan (sparse), the gate = "is pure-veg OR has the positive tag"; pure-veg-but-not-explicitly-jain docs are *included and flagged* `confirmDietary: "ask for jain"` in the response, never shown as guaranteed.
- **Dish level:** never *suggest* a dish that violates the diet (filter `signature_dishes`/`must_try` shown on the card).
- **Allergen-avoid** (`avoid_allergens`): conservative — exclude docs whose `allergen_signals`/derived signals flag the allergen; always append `confirmAllergen` copy ("tell staff; we can't guarantee"). Medical, never absolute.
- **Health** stays a soft ranking axis (Plan 1's `match_strength` already has the hook).

**Remembered Plate profile (device-scoped):**
- Brain: accept `dietary` / `avoid_allergens` already on the request; no change needed server-side beyond honoring them in the gate.
- PWA (`finder-pwa`): persist `{dietary, avoid_allergens}` in `finderStorage` (a `finder_plate` key), inject into every `/recommend` + concierge call, editable in `/me`. Set on first relevant moment (a chip) or inferred from a query ("jain food" → offer to remember). Carried automatically so we never re-ask or slip.
- Response surfaces `confirmDietary`/`confirmAllergen` flags for the PWA to render the "confirm with staff" line.

## 6. Rollout / testing
- All gated behind `FINDER_RANKING_V2`; v1 path unchanged.
- Pure-function unit tests for `derive_tags` (dishes/dietary/category from a fixture) + the gate logic + the relevance-pool builder.
- Real-catalog validation: run `derive_tags --apply` on a sample area, re-run the stress queries (jain/vegan/halal/chaat/street-food/dal-makhani) → confirm relevant picks + honest `confirm` flags, no regression on the working set.
- Eval harness (`scripts/eval_ranking.py`) extended with dietary + category assertions.

## 7. Files (initial)
- Create `src/ingest/derive_tags.py` (pure derivation) + `scripts/derive_tags.py` (batch runner, dry-run default).
- Modify `src/services/finder/orchestrator.py` (relevance pool for area queries; asymmetric dietary gate).
- Modify `src/services/finder/scoring.py` / `ranking/match.py` (read `enriched_or_derived` for dish/dietary).
- Modify `src/services/finder/response_utils.py` + models (`confirmDietary`/`confirmAllergen` flags).
- `finder-pwa`: `finderStorage` Plate profile + injection + `/me` edit.
- Tests + eval-harness cases.

## 8. Open / later
- Atlas dish/review Search index (if Mongo-side relevance proves insufficient).
- Outer-MMR + rare-cuisine targeted scraping (separate track).
- Optional Haiku re-enrich of the ~9.3k no-must_try docs (only if rules dish-mining proves too coarse — measure first).
