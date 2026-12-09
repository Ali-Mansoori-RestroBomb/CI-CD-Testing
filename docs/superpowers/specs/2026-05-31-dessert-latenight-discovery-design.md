# Restaurant Finder — Dessert & Late-Night Discovery — Design

**Date:** 2026-05-31 · **Status:** approved (brainstorm) → writing-plans next
**Related:** `docs/superpowers/specs/2026-05-31-concierge-time-awareness-design.md` (time-awareness ships alongside this)

## Goal

Make the Finder genuinely good at the thing people want most at night — **dessert,
ice cream, shakes, falooda** — so it stops losing to a Google search. Today a diner
in Mira Road who asks for "creamy ice cream / thick shake / falooda" gets a fine-
dining North-Indian place or nothing, while Google shows Creamchills, Naturals,
Frozen Bottle, Bab Falooda. This closes that gap end-to-end: **the right places in
the catalog**, **ranked correctly for sweet intents**, and **time-aware** about
what's open.

## Root cause (measured 2026-05-31)

The catalog is **systematically missing dessert venues**. The seed pipeline
(`scripts/seed_mumbai_catalog.py:171`) scrapes a single Google Maps query per area:

```python
google_scrape.scrape(f"restaurants in {area} mumbai", ...)
```

On Google Maps, **"restaurants" is a place-category that excludes** ice-cream
shops, dessert parlors, falooda joints, juice/shake bars, and bakeries — those are
*separate* Google categories. A "restaurants in X" scrape never returns them.
Result, Mumbai-wide across 6,871 active docs:

| Expected to be everywhere | In DB |
|---|---|
| Baskin Robbins | 0 |
| Naturals (~100 Mumbai outlets) | 2 |
| Havmor / Giani's | 0 / 0 |
| Frozen Bottle | 1 |
| `falooda` cuisine | 0 |
| `ice cream` cuisine | 32 (0.5%) |

In Mira/Bhayander (301 docs) only **9** are ice-cream/dessert/falooda.

## Workstreams

This ships in three independently-valuable stages, each its own implementation
plan. **Stage A (data) is the priority** and is validated on a pilot area set
before going wide.

### Stage A — Category ingestion (the data fix)

Scrape the missing Google categories per area, alongside the existing
"restaurants" query, through the **same dedup + enrich + persist** pipeline (so no
new storage path, and overlaps merge cleanly into existing docs).

- **New category queries** (module-level list). Dessert/sweet is the headline, but
  the single-"restaurants" scrape missed *every* non-"restaurant" Google place-type,
  so the list covers all measured gaps (counts = current Mumbai-wide coverage):
  - **Sweet/dessert:** `ice cream` · `dessert` · `falooda` · `ice cream cake` ·
    `cafe` · `coffee shop` · `bakery` · `juice and shakes` · `sweet shop` (ice
    cream 0.5%, falooda 0%, sweets 0%, coffee chains thin — Starbucks=1).
  - **Street food:** `street food` · `chaat` · `vada pav` · `pav bhaji` (18 docs /
    0% today — the biggest single gap; *the* Mumbai night food).
  - **Quick eats:** `sandwich and rolls` · `frankie` · `pizza` · `food court` (rolls
    1%, food court 0%, Domino's=9).
  - **Value / home-style:** `thali` · `mess and tiffin` (13 docs / 0%).
  - **Nightlife:** `hookah lounge` (6 docs / 0%).

  Each runs as `f"{q} in {area} mumbai"` via the existing `google_scrape.scrape`.
  The list lives in `DESSERT_CATEGORY_QUERIES` (kept that name for continuity even
  though it now spans more than dessert) and is easy to trim/extend after the pilot
  shows which queries gosom returns well. Adequately-covered types are deliberately
  excluded (bar/pub/lounge 14%, burger/QSR 14%, seafood 5%, south indian 7%,
  biryani 2%) — re-scraping them adds cost without coverage.
- **Pilot first.** A curated `DESSERT_PILOT_AREAS` list — **all MMR areas** (Mira
  Road, Mira Road East, Kashimira, Bhayander West/East, Bhayandar Pada, Uttan,
  Naigaon, Vasai West/Road, Virar West, Nalasopara, Thane West/East, Ghodbunder
  Road) **plus the top ~20 dense zones** (Bandra West/East, Khar West, Andheri
  West/East, Juhu, Versova, Lokhandwala, Powai, Lower Parel, Worli, Colaba, Fort,
  Dadar West, Vile Parle, Santacruz West, BKC, Matunga, Ghatkopar West). Validate
  Mira Road feels right, then expand to all 136 areas in a follow-up run (no code
  change — just a wider area list / `--citywide`).
- **Runner.** Extend the seed pipeline with a `--categories` mode that, for each
  target area, runs the dessert category queries (Google source only — Zomato/IG
  unchanged) and persists. A new `seed_area_categories(db, area)` reusing
  `google_scrape.scrape` + `find_matches`/`merge_records`/`upsert_restaurant`.
- **Resumable + idempotent.** `upsert_restaurant` is already idempotent on the
  dedup key, so re-running is safe. A lightweight checkpoint (a
  `finder_ingest_runs` collection keyed by `{area, category}` with a completed
  timestamp) lets a long batch resume after interruption and skip done pairs;
  `--force` re-runs them.
- **Cost/scale.** ~20 category queries × ~37 pilot areas ≈ 750 scrapes (several
  hours of gosom run time). Structured area-by-area so MMR lands first; logs per
  (area, category) with counts so coverage is observable, never silently partial.
  The checkpoint makes it interruptible; if total time is a concern the
  lower-value queries (food court, hookah, mess) can be dropped from the pilot and
  added in the citywide pass.
- **Acceptance:** after the pilot run, Mira/Bhayander ice-cream/dessert/falooda
  docs go from 9 to a meaningful number (target: the chains the user named —
  Naturals, Baskin Robbins, Frozen Bottle, a falooda spot — present where they
  exist on Google), each with hours where Google has them.

### Stage B — Sweet-tooth ranking boost

Mirror the existing `_flavor_boost` (spicy) in
`services/finder/scoring.py`. A dessert/sweet intent must re-rank toward dessert
venues instead of falling through to trust-rank and returning a fine-dining place.

- `_SWEET_QUERY_RE` matches: `dessert, ice cream, icecream, gelato, falooda, kulfi,
  shake, thick shake, milkshake, sundae, sweet, mithai, frozen yogurt, pastry,
  cake, waffle`.
- `_SWEET_CUISINE_RE` matches doc cuisines: `ice cream, dessert, gelato, falooda,
  kulfi, bakery, cake, pastry, cafe, sweet, mithai, frozen, waffle, juice, shake,
  confection, patisserie, creamery`.
- `_sweet_boost(doc, q) -> float` returns `+2.0` when the query is a sweet intent
  and the doc reads as a dessert venue (same shape/magnitude as `_flavor_boost`),
  added post-confidence in `score_one`, surfaced in the breakdown as
  `sweet_boost`.
- The same boost pattern extends to a **street-food intent** (`chaat / vada pav /
  pav bhaji / street food` → boost chaat/street-food cuisines) if the pilot shows
  those queries also fall through to trust-rank; included here as a fast follow
  once the Stage-A data lands, not a separate stage.

### Stage C — Time-awareness + over-disambiguation polish

Per the committed `2026-05-31-concierge-time-awareness-design.md`: the concierge
knows the current **Mumbai (IST) time**, sets time-appropriate tone, and triggers
**model-decided open-now** via an `open_now` flag on `find_restaurants` (maps to
the engine's existing `must_be_open_now` / `is_open_at`). Late night with little
open → it says so and broadens gracefully.

Plus one small prompt tweak surfaced by testing: the concierge **over-asks** — it
disambiguated "dessert" again after the diner had already narrowed to
"shake/dessert". Tighten `_SYS`: disambiguate a term **at most once per thread**;
once the diner has answered a clarifying question (or named a concrete category),
search instead of asking again.

Location behaviour is unchanged and correct: silently use geolocation when granted,
ask for the area only when it isn't.

## Architecture & data flow

- **Ingestion (Stage A):** `seed_mumbai_catalog.py` gains `seed_area_categories` +
  `DESSERT_CATEGORY_QUERIES` + `DESSERT_PILOT_AREAS` + a `--categories` CLI mode +
  the `finder_ingest_runs` checkpoint. Output = new/merged `finderrestaurants`
  docs. No schema change (existing `IngestedRestaurant` → `upsert_restaurant`).
- **Ranking (Stage B):** `scoring.py` `_sweet_boost`, wired into `score_one`. Pure,
  deterministic, no I/O.
- **Concierge (Stage C):** `concierge.py` time system-message + `open_now` tool
  param; `concierge_tools.find_restaurants(open_now=…)`; `_SYS` time + no-double-
  disambiguation clauses. (Time mechanics per the referenced spec.)

A dessert query then flows: catalog HAS the dessert venues (A) → parser/scorer rank
them up for sweet intent (B) → concierge filters to what's open now and speaks to
the hour (C) → diner sees Creamchills/Naturals/Frozen Bottle, open, near them.

## Error handling & degradation

- A failed category scrape for one (area, category) is logged and skipped; the
  checkpoint lets it retry next run. One bad pair never aborts the batch.
- `gosom`/network failure → that area's category is recorded as not-done so a
  resume picks it up.
- `_sweet_boost` is pure; absent fields → 0.0, no effect.
- If after Stage A a sweet query still finds little open at 1 AM, Stage C's tone +
  the engine's existing relaxation handle it ("most dessert spots are shut — here's
  one still open / a 24×7 option").
- All Concierge v2 guards stay (location-required, dedup, plain-text Q&A, chips,
  history cap, reply-names-the-pick).

## Testing

- **Stage A:** unit — `seed_area_categories` builds the right per-category query
  strings and routes records through dedup/persist (mock `scrape`/`upsert`);
  checkpoint skips completed (area, category) and `--force` overrides. Post-run
  data check (a script): Mira/Bhayander dessert-cuisine count rose and named chains
  are present.
- **Stage B:** unit — `_sweet_boost` boosts a dessert-cuisine doc only on a sweet
  query (and not on, say, "biryani"); a live `recommend("ice cream in mira road")`
  returns a dessert venue once data exists.
- **Stage C:** unit — `mumbai_now_line` formatting; `find_restaurants(open_now=True)`
  appends "open now"; no-double-disambiguation behaviour. Manual late-night E2E.

## Non-goals

- Not re-scraping the full 136 areas in this spec's first run — pilot (MMR + dense)
  first; citywide is a later no-code-change run.
- No new data source for ingestion — reuse the existing gosom/Zomato pipeline,
  just with category queries.
- No real-time hours feed — open-now uses the catalog's stored Google hours via the
  existing `is_open_at`.
- No paid Google Places API — keep the current gosom scraper.

## Risks / mitigations

- **Scrape volume / time** — pilot scoped to ~37 areas × ~8 categories; resumable
  checkpoint; run area-by-area with MMR first so value lands before the long tail.
- **Duplicate/blurry merges** — reuse the proven `find_matches`/`merge_records`
  dedup; category docs for an existing restaurant merge into it rather than
  duplicating. Spot-check the pilot.
- **gosom category coverage** — validate on Mira Road that "ice cream in mira road"
  actually returns Naturals/Frozen Bottle/Creamchills before the wide run; if a
  category is weak, drop or rephrase it.
- **Sweet boost over-firing** — same proven pattern as `_flavor_boost`; only fires
  on explicit sweet words, +2.0 is enough to surface dessert venues without
  swamping a genuine meal query.
