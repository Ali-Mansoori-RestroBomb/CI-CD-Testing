# RestroFinder — LLM Intent Resolver + Nearest-First Near-Me — Design

**Date:** 2026-06-18
**Status:** Approved, ready for implementation plan
**Owner:** Finder retrieval / concierge

## Problem

The concierge returns off-category, vague results for perfectly clear queries.
Live example: a user in Mira Bhayandar asked **"salads and bowls near me"** and the
top pick was a **bar** (and earlier, a **cake shop**) — while real health-food
spots (NUTRIHEALTH, Pro Diet Kitchen, Harvest Salad Co) sat 1.3–2.6 km away in the
same belt.

Root cause, proven by tracing the live engine:

- The query is understood by a **rules parser** that maps phrasings to a finite
  cuisine taxonomy via a hand-written word map (`_DESCRIPTOR_EXPANSION`). It has
  `"salad"` but not `"salads"` (plural) or `"bowls"`, so **"salads and bowls"
  parses to `cuisine_tokens = []`** — no category.
- With no category, the relevance gate has nothing to gate on. A loose dish-token
  match ("bowls") lets a bar score `match_strength = 0.800`; genuine health spots
  that don't literally list "salads/bowls" score `0.000`.
- The ranking is **correct when the category is present**: for `"healthy"`
  (`cuisine_tokens = [health food, salad, healthy]`) the bar scores `0.000` and
  health spots win. The failure is entirely **upstream, in understanding.**

No prompt or word map can enumerate every dish, synonym, plural, and grammar for
every cuisine. The taxonomy-via-enumeration approach is the wrong abstraction.

Two secondary gaps surfaced in the same trace:

- **Near-me retrieval is not nearest-first.** Candidates come from an 8 km
  bounding box fetched in natural Mongo order (no distance sort), capped at 100,
  or from an `area`-string filter. A place tagged `area:"Thane"` but physically
  2.2 km away ("Harvest Salad Co | Mira Road") is excluded by the string filter;
  and the natural-order cap can drop the nearby diet spots before scoring.
- **Vague results are shown.** When nothing in the resolved category is nearby,
  the engine still presents a confident off-category hero card instead of
  honestly offering to widen.

## Goal

Replace the rules parser's term-understanding with an **LLM intent resolver** that
maps *whatever the user writes* to the cuisine category/intent it connects to —
robust to any phrasing, plural, slang, or grammar — feeding the **unchanged**
retrieval → ranking → voice pipeline. Make near-me **nearest-first from 0 m** so
the closest matching spot is never missed. Never show off-category "vague"
results. Keep cost low and **never serve a wrong/stale cached result.**

### The non-negotiable: do not disturb what works

This is the primary design constraint. Four guarantees, each enforced:

1. **No new flag — one consistent behavior everywhere.** Flag soup that drifts
   between local and prod is itself a cause of "works sometimes" (we hit it live).
   So the resolver REPLACES the existing LLM parse — it runs wherever the existing
   `FINDER_LLM_PARSE` is on (default `always`), and the existing `FINDER_LLM_PARSE=off`
   stays as the one kill-switch (rules-only). A full revert is a clean `git revert`
   of this self-contained feature.
2. **Always falls back — the real safety net (stronger than a flag).** LLM
   unavailable / slow past budget / invalid output → the resolver returns `None`
   and the current rules parser runs. Never a hard failure; never worse than today.
3. **Same downstream contract.** The resolver writes into the *exact*
   `StructuredQuery` fields the rules parser produces today (`cuisine_tokens`,
   `signature_dish_tokens`, etc.). Retrieval, ranking, and the voice never know
   anything changed.
4. **Additive, inherently-safe guards.** Nearest-first near-me only re-orders
   candidates by distance; never-vague only fires when the pick genuinely doesn't
   serve the asked category (today already a confusing answer). Both ship
   always-on as strict improvements; the working ranking pipeline is untouched.

### Non-goals

- No LLM re-ranker / judge over candidates (rejected — keeps the working pipeline,
  avoids per-candidate cost). The LLM only does *understanding*.
- No embedding pipeline / vector search (a future scale-up, not now).
- No change to ranking, quality, diversity, dietary/allergen hard filters, or the
  voice. Dietary/allergen safety stays deterministic (never LLM-only).
- No new catalog fields or migration.

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Understanding | **LLM resolver replaces the rules term-parser** (as the authority) | A model understands any phrasing; a word map can't be enumerated. |
| Model | **`gpt-4o-mini`** default, escalate to `4o` if a query ever disappoints | Already wired (`concierge_llm.py`); cheap+fast+smart. Results > cost. |
| Output contract | **Same `StructuredQuery` fields** as today | Zero downstream change; pipeline untouched. |
| Grounding | LLM maps to a **data-derived food-category list** (catalog cuisines minus the non-food filter), not raw 1,459 | Output always connects to real places; no hand-written term maps. |
| Near-me | **Nearest-first by geo, progressive radius from 0 m** | Never miss the closest match; area-string filter excluded belt neighbours. |
| Never-vague | If resolved category has no nearby match → **widen offer, no off-category card** | Honest; kills cake/bar-for-salad. |
| Cache | Cache the **understanding** (query+context → intent); **never** cache results across location/session | Big cost cut, zero risk of wrong/stale results. |
| Flags | **No new flag.** Resolver replaces the LLM parse; rides existing `FINDER_LLM_PARSE` | Flag soup that drifts local↔prod causes "works sometimes." Auto-fallback is the safety. |
| Rollback | `FINDER_LLM_PARSE=off` (rules-only) or `git revert` the feature | Don't disturb prod; no new permanent knob. |

## Architecture

Three small units, plus the cache. Each is independently testable. No new flag —
the resolver replaces the existing LLM parse; the near-me + never-vague guards
ship always-on (inherently safe).

### Unit 1 — `intent_resolver.py` (new): the LLM understanding step

A single function that turns a raw query (+ optional prior-turn context) into the
same structured intent the rules parser emits — but reliably, for any phrasing.

- `async resolve_intent(raw: str, context: dict | None) -> dict | None`
  - Calls `gpt-4o-mini` with a compact system prompt: "Given a diner's message,
    output the food **categories** and intent it maps to. Categories MUST come
    from this list: «grounding list». Also extract specific dishes, dietary,
    budget, area, occasion." Returns strict JSON matching the existing LLM-parse
    schema keys (`cuisine`, `signature_dish_tokens`, `dietary`, `budget_*`,
    `area`, `occasion`, …) so the existing merge consumes it unchanged.
  - **Grounding list:** the catalog's food cuisine categories — computed once as
    `distinct(cuisines)` minus the existing `_NON_FOOD_CATEGORY_RE` matches,
    frequency-trimmed to the canonical set (a few dozen). Built at startup (or
    cached daily); data-derived, not hand-maintained. Passed into the prompt so
    the model can only map to categories that exist → "always connects."
  - Returns `None` on any failure (timeout past budget, bad JSON, empty) → caller
    falls back to rules.

- **Integration:** in `query_understanding.understand()`, the LLM-parse step
  calls `resolve_intent` instead of the current Haiku `complete()` call — in the
  same spot, after the existing `FINDER_LLM_PARSE=off` short-circuit — and merges
  its output through the **same** `_merge_lists` / `cuisine_tokens` path already
  there (line ~1311–1320). On `None` it returns the rules parse. No new flag; the
  existing `FINDER_LLM_PARSE=off` path (rules-only) is untouched.

### Unit 2 — nearest-first near-me retrieval

When the request carries lat/lng and the query is "near me" / no explicit area:

- Retrieve candidates **ordered by true distance, closest first**, expanding the
  radius progressively (start ~1.5 km, step out to ~3 / 5 / 7 km) and stopping as
  soon as enough **category matches** are found. The belt emerges from geography —
  no area-name strings, no hard-coded belt tables.
- Implementation slots into the existing candidate-fetch in `orchestrator.py`
  (the `_fetch_limit` / bbox block): add a distance sort and progressive radius so
  the nearest category matches are pulled before the 100-doc cap, instead of
  natural Mongo order. Reuse `geo.coordinates` ([lng,lat]); prefer a `2dsphere` +
  `$near`/`$geoNear` if an index exists, else bbox + in-memory distance sort
  (decided in the plan after checking the index).
- Distance still feeds the existing scoring; this only fixes **which** candidates
  reach scoring.

### Unit 3 — never-vague guard

A result counts only if it passes the **existing** category relevance gate. After
retrieval + ranking:

- If there is at least one real category match → show it (today's behavior).
- If there is **no** real match within the belt cap → return the existing
  `thin/no_match` + `widenAvailable` signal, and the concierge leads with
  *"nothing «category» right by you — want me to widen?"* with **no off-category
  card**. (Concierge ANSWER path honors `thin`/no-real-match instead of streaming
  the off-category pick.)

### Cache

- **Understanding cache:** key = normalized `raw` (+ a compact context signature
  for refinements). Value = the resolver's intent JSON. Location-independent and
  deterministic → safe, high hit-rate, removes most LLM cost. Reuses the existing
  `_understand_cached` LRU pattern (or a small TTL dict).
- **No result cache across location/session.** Ranking stays per-request so two
  users in different areas never share places. Cost is saved only where it's
  provably safe.

## Data flow

```
"salads and bowls near me"  (+ lat/lng, prior-turn context)
  → understand():
        FINDER_LLM_PARSE off? → rules-only (unchanged kill-switch)
        else → resolve_intent (gpt-4o-mini, grounded, cached)
                 └─ None on failure → rules parse (fallback)
        → merge into StructuredQuery.cuisine_tokens (UNCHANGED contract)
  → near-me? retrieve NEAREST-FIRST, progressive radius (Unit 2)
  → existing ranking + dietary/allergen hard filters + relevance gate
  → real category match?
        ├─ yes → cards + voice (UNCHANGED)
        └─ no  → "nothing «category» nearby — widen?" no off-category card (Unit 3)
```

## Error handling

- Resolver failure (timeout/bad JSON/empty) → `None` → rules parse runs. Logged,
  never raised.
- Grounding-list build failure → resolver runs without the list (still works,
  slightly less grounded) or the whole step falls back to rules; never blocks.
- Geo retrieval failure → fall back to today's bbox/area fetch.
- Cache miss/error → compute fresh; cache is never load-bearing.
- Flag off → none of the above runs; today's behavior exactly.

## Testing

- **Resolver:** "salads and bowls", "something light", "post-gym food", "bowls",
  "sasta khana", plurals/typos → each yields a sensible food **category** that
  exists in the grounding list. Failure (mock LLM raises / returns junk) →
  `resolve_intent` returns `None`.
- **Contract parity:** with the flag on and a stubbed resolver returning the
  health-food category, `understand("salads and bowls")` produces non-empty
  `cuisine_tokens` and the ranking trace puts NUTRIHEALTH/Pro Diet above the bar
  (regression of the live bug); with the flag off, output is byte-identical to the
  current parser.
- **Nearest-first:** at Mira Bhayandar coords, the candidate set for a health
  query includes the 1.3–2.6 km spots and orders by distance; a closer match is
  never dropped for a farther one.
- **Never-vague:** when the grounding/ranking yields no real category match, the
  response carries `thin/no_match`, and the concierge emits the widen offer with
  no card.
- **Cache:** same query+context → one resolver call then cache hits; different
  coords never reuse another request's results.

Backend tests run under the brain venv:
`cd sling-agentic-module && PYTHONPATH=. .venv/bin/python -m pytest <path> -q`

## Rollout

- **No new flag** — live wherever `FINDER_LLM_PARSE` is on (default). Smoke-test
  locally first (the Mira Bhayandar salad case is the acceptance test); behavior
  is identical local↔prod. `FINDER_LLM_PARSE=off` is the kill-switch; a full
  revert is `git revert`.
- Deploy = brain restart. No PWA build (backend-only). No migration, no settings change.
- Cost watch: log resolver calls vs cache hits; confirm spend is dominated by
  cache misses only. Escalate model to `4o` only if a real query disappoints.

## Phases (one plan, but layered so the core can land first)

1. **Unit 1 (the root fix)** — LLM resolver + grounding + cache + fallback.
   Alone, this makes the bar lose and health spots win.
2. **Unit 2** — nearest-first near-me retrieval.
3. **Unit 3** — never-vague guard in the concierge.
