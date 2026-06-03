# Ranking Relevance Gate — Design

> **Status:** design, 2026-06-03. The core fix to make finder ranking strong + relevant before launch.
> **Branch:** `feat/restaurant-finder-v0`. App: `sling-agentic-module/` (brain ranking).

## Problem (root cause, traced through the code)
The scorer (`scoring.py::score_one`) is a **flat additive sum of ~25 terms**. Quality terms always fire and total ~14–16 of weight (`genuine_love` 4.0 heaviest, + bayes 2.0, footfall, review_specificity 2.0, cross_source, first_party 2.0, cohort…). Relevance terms (`dish_match` 3.0, `specialty_match` 2.5, `experience_fit`…) only fire when the parser extracts a specific intent — and **often extract nothing**:
- `dish_match` needs `q.signature_dish_tokens`, which the parser populates ONLY for literal dish names (pizza, biryani). Descriptors ("cheesy", "creamy") and broad cuisines ("italian", "chinese") → empty.
- The doc's `cuisines` array (Google categories: "Pizza restaurant", "Italian restaurant") is **never matched** against the query.

**Result:** for any query that isn't a literal dish name, relevance ≈ 0, so the ~16 always-on quality weight decides → it returns the highest-*quality* place ignoring the ask ("cheesy" → top-rated North Indian). And because it's additive, even when relevance fires, quality can override it. **Quality dominates relevance — the core flaw.**

## Fix — two parts

### Part A — populate relevance (query_understanding.py)
1. **Descriptor → food expansion** (`_DESCRIPTOR_EXPANSION`): a closed map from food adjectives/vibes to dish + cuisine tokens. Examples:
   - `cheesy` → dishes {pizza, pasta, lasagna, mac and cheese, cheese maggi, garlic bread} + cuisines {italian, continental}
   - `creamy` → dishes {pasta, white sauce pasta, alfredo, risotto, korma, butter chicken} + cuisines {italian, continental}
   - `crispy` → dishes {fried chicken, wings, fries, pakora, crispy} 
   - `saucy`/`tangy`/`smoky` → light expansions; keep conservative.
   (Applied in the rules path so it's deterministic; merged with LLM dish output.)
2. **Cuisine intent** — add `cuisine_tokens: list[str]` to `StructuredQuery`, populated from:
   - explicit cuisine words in the query (italian, chinese, thai, mexican, japanese, korean, lebanese, continental, north indian, south indian, mughlai, punjabi, bengali, gujarati, ...),
   - the descriptor expansion's cuisine set,
   - the LLM `cuisine` output (already produced, currently unused).
   Closed vocab, lowercased, normalized.

### Part B — cuisine matching + the relevance gate (scoring.py)
1. **Cuisine match** — a new relevance signal: does the doc's `cuisines` array (lowercased Google categories) overlap/substring-match `q.cuisine_tokens`? (e.g. cuisine_token "italian" matches doc cuisine "Italian restaurant"; "pizza" matches "Pizza restaurant".) Add `comps["cuisine_match"]` (additive, modest weight ~2.5) AND use it in the gate below.
2. **Relevance gate** (`_relevance_factor(doc, q) -> float` in `[REL_GATE_FLOOR, 1.0]`, REL_GATE_FLOOR = 0.35):
   - `has_food_intent = bool(q.signature_dish_tokens or q.specialty_cuisine_token or q.cuisine_tokens or q.sweet/spicy intent)`.
   - If NOT `has_food_intent` → return **1.0** (vague query → no gate; quality + vibe decide). THIS PRESERVES existing behavior for non-food queries.
   - Else compute match strength against the doc:
     - **strong** (dish-token overlap, OR specialty exact match, OR a cuisine_token clearly in doc.cuisines) → **1.0**
     - **partial** (a weak/related cuisine overlap, or sweet/spicy-cuisine match without dish) → **0.7**
     - **none** → **REL_GATE_FLOOR (0.35)**
3. **Apply multiplicatively** in `score_one`: multiply the composite score by `_relevance_factor` BEFORE the post-confidence situational adds (distance/festival stay additive on top, so proximity still works). So a non-matching high-quality place gets ×0.35 → can't bury a matching place. A matching place keeps ×1.0.

### Why this is correct, not just a patch
- It converts the model from "additive sum where quality dominates" to "relevance gates, quality ranks within relevant" — the correct shape for search.
- Vague queries are untouched (gate = 1.0) → no regression on "good place in Bandra".
- Cuisine-array matching (not just sparse signature_dishes) makes relevance robust on real data.
- Floor 0.35 (not 0) avoids `no_match` in thin areas — returns the best available, demoted-but-present.
- The existing `dish_match`/`specialty_match`/`experience_fit` additive terms STAY (they reward matches positively); the gate ADDS the missing demotion of non-matches.

## Out of scope (note, don't build now)
- Experience/vibe gating (romantic→party-bar) — already handled by `vibe_mismatch` (-3.5) + `experience_fit`; leave as-is. Gate focuses on FOOD/cuisine relevance (the broken axis).
- "Near me" defaulting to a wrong area when no location (separate location-handling bug).
- Self-hosting images; dish-data coverage (improves with v7 enrichment).

## Verification (broad — not just "cheesy")
Live smoke after the build (brain restart), across query SHAPES, asserting the pick is relevant:
- **Descriptor:** "cheesy in bandra" → a pizza/pasta/italian place (NOT north indian). "creamy pasta" → italian/pasta.
- **Cuisine:** "italian in andheri" → italian; "chinese near me" → chinese/indo-chinese.
- **Dish (regression):** "biryani in andheri" → biryani place (unchanged/better).
- **Vague (no-gate regression):** "good place in bandra" → quality decides, no degradation vs today.
- **Value/premium (regression):** "paisa vasool thali", "fine dining in bandra" → unchanged behavior.
- **Fraud (regression):** inflated small place still demoted (volume-gate intact).
- Unit: `_relevance_factor` (vague→1.0, match→1.0, non-match→0.35); descriptor expansion (cheesy→pizza/italian tokens); cuisine_match. Full `tests/` no new failures (the 1 pre-existing `test_build_base_filter_area_only` stays).
