# Restaurant Finder — Review Intelligence + Fair Ranking — Design

**Date:** 2026-05-31 · **Status:** approved (brainstorm) → writing-plans next
**Builds on:** the existing finder ranking (`services/finder/scoring.py`,
`orchestrator.py`) + enrichment (`ingest/enrich_vibe.py`, `scripts/enrich_pending.py`).

## Goal

Make discovery genuinely better than a Google search, from **day one, with zero
first-party data** — by *reading and understanding* reviews instead of counting
stars. Rank on review-derived truth (what a place is really known for, how
genuinely loved it is, whether it's a hidden gem, its red flags), resist bought
reviews with signals fakes can't touch, and surface hidden gems — not just the
most-reviewed/most-advertised places. This is **Layer 1 (Review Intelligence) +
Layer 2 (Fair Ranking)**. Layer 3 (a usage-driven learning loop / earned trust)
is designed-for here but ships later, activating as real users arrive.

## The moat

Google ranks by aggregate rating × count × ad-spend × SEO and never understands
what reviews *say*. We read them. Our edge is **semantic review intelligence** — a
structured understanding of each place extracted by an LLM from its reviews —
which is what makes the engine "not another Google with a chat box."

## Layer 1 — Review Intelligence (enrichment)

Extend the existing LLM enrichment (`enrich_vibe.py`) to emit new `attributes`
fields per place, India-aware. (Keeps the existing fields: `signature_dishes`,
`ambience`, `specialty_cuisine`, `dietary_nuance`, etc.)

New fields:
- **`genuine_love`** (float 0–1) — depth/authenticity of praise. Specific,
  emotional, dish-named reviews score high; flat "good food, nice place" scores
  low. *This is the quality signal that replaces naive stars.*
- **`gem_signal`** (float 0–1) — hidden-gem-ness: reviewers using gem language
  + love disproportionate to fame.
- **`red_flags`** (closed list) — `hygiene · declined · overpriced · rude_staff ·
  slow_service · inconsistent · cloud_kitchen_only`.
- **`serves_as`** (closed list, ≥1) — what the place is *actually for*, from
  reviews: `dessert · ice_cream · savory_snack · street_food · full_meal · cafe ·
  drinks_bar · bakery_savory · bakery_sweet`. **The intent gate** (fixes the
  "pav bakery returned for dessert" class — Anand's `serves_as = ['savory_snack',
  'bakery_savory']` → excluded from a dessert intent regardless of its Google
  "Bakery" tag).
- **`sample_implied_rating`** (float 1–5) — the rating the *read sample* implies,
  for the gap test below.
- **`consensus_dishes`** (list) — the hero dishes reviews *repeatedly* name (a
  consensus-weighted refinement of `signature_dishes`).

**India-aware vocabularies** are written into the prompt so the model has no excuse
to miss local signal:
- Gem language: *chhupa rustam, hidden gem, underrated, hole-in-the-wall, paisa
  vasool, value for money, must-try, legendary, iconic, "since 19xx", local
  favourite*.
- Genuine-love markers: *swaad, lajawab, mast, ekdum, yaad aata hai*, dish-named
  raving (vs flat praise).
- Red flags: *stale, oily, unhygienic, overpriced for what it is, "only on
  Swiggy/Zomato now", AC not working, went downhill, rude*.
- Dish vocab (for `serves_as`/`consensus_dishes`): *kulfi, falooda, rabri, jalebi,
  gulab jamun, kheer, shrikhand, basundi, malai, mishti doi, sandesh; pav, vada,
  misal, bhaji, frankie, dosa*, etc.

## Fake-resistance — signals bought reviews can't touch

We do **not** try to out-sample fakes by reading more. Trust is earned from
signals that hold even if every visible review is bought:

1. **The gap test** (always available — needs only `rating + count + sample`).
   `gap = sample_implied_rating − aggregate_rating`. A visibly-rosier sample than
   the true average means the unseen reviews drag it down → hidden dissatisfaction
   the cherry-picked top hides. `gap > 0.3` → a `trust_discount` scaling with the
   gap. Directly catches "the top 100 are the good/fake ones."
2. **Distribution shape** (use-if-available). If the scraper exposes the 1–5★
   histogram (computed over *all* reviews), `pct_low = (1★+2★)/total`. A
   high-volume place with `pct_low ≈ 0` is statistically manufactured (real popular
   places carry a 5–20% complainer tail) → discount. Natural spread → trust. If the
   histogram isn't available, signals 1/3/4 stand alone.
3. **Volume cap + gem zone.** Bayesian-shrink the rating
   (`bayes = (C·m + n·r)/(C + n)`, prior `m≈4.0`, `C≈50`) and **cap** how much
   review volume can add (log-saturated, hard ceiling) — a 2,000-review place can't
   bulldoze a 200-review gem. The `gem_signal` bonus is gated to a **moderate
   review band (~30–500)** where the read sample *is* most of the reviews and is
   hard to fully fake — exactly where hidden gems live.
4. **Footfall** (`popularTimes`, already captured) — is the place *actually busy*?
   Fully review-independent; you can buy reviews, not a crowded Tuesday. Absent
   popularTimes = neutral (new/small places lack it), never penalised.

## Review sampling decision (decided once — we don't re-scrape constantly)

- **Pull as many reviews as the scraper gives** in the single ingest pass (target
  ~50–100), and store them (today we store ~8). Read them all for the text
  intelligence.
- **Capture the rating histogram** if the scraper exposes it.
- **Enrich once** on this comprehensive sample. **Re-enrich on a slow cadence** —
  a monthly cron, or only when a place's `reviewCount` jumps materially — never per
  query. This is how we avoid "scrape and enrich again and again."
- **Validate the scraper first:** the plan's first step confirms whether `gosom`
  can fetch more reviews / a sort order / the histogram. If it can sort
  (lowest/newest), bias the sample toward critical + recent (where truth hides). If
  it can't, pull a deeper single sample + rely on the gap test + distribution +
  footfall (which don't need sort).

## Layer 2 — Fair ranking

Rework the trust score in `scoring.py` to compose the review-intelligence signals.
The score (per surviving candidate) blends, with deliberate weights:
- **`genuine_love`** — heaviest quality term (the "is it actually loved" signal).
- **`gem_signal` → gem bonus** — gated to the moderate-volume band.
- **footfall** — real-busyness lift.
- **Bayesian-shrunk, volume-capped rating** — a quality floor; volume is a
  tiebreaker, not the driver.
- **− `trust_discount`** (gap test) and **− distribution penalty** (manufactured).
- **− `red_flags`** penalty (per flag, capped).
- Existing context terms stay: cross-source consensus, recency, occasion/dietary
  fit, distance, the spicy/sweet boosts, festival. `first_party_lift` stays and
  grows in Layer 3.

**Intent gate (replaces the coarse cuisine hard-filter):** the candidate's
`serves_as` / `consensus_dishes` must match the query intent. A dessert intent
requires `serves_as ∩ {dessert, ice_cream, bakery_sweet, cafe, drinks_bar}`;
a savory-only place is excluded. Relaxable (like `relax_sweet`) for thin areas.

**The fair slate (out of ~100–200, show 3–4):** extend `diverse_alternates` to
guarantee composition — hero = best quality-adjusted match; then **always one
hidden gem** (highest `gem_signal` in-band not already shown) + one different angle
(cheaper / closer / different cuisine). Every answer carries something Google's
first screen wouldn't.

**Honesty:** the card "why" can name the reason — *"a local gem — small, but
reviewers rave about the kulfi falooda"* — making our judgement transparent.

## Cold-start & Layer 3 hook

Everything above runs on review text + `popularTimes` + aggregate rating — **no
first-party data required**. Layer 3 (the learning loop) is *not built here* but is
designed for: the existing `finder_events` stream (searches, picks, "i'm going",
"find something else" rejections, later "i went here"/returns) becomes training
signal that adjusts ranking weights and accrues per-place earned trust over time.
The Layer-2 scoring keeps `first_party_lift` as the seam where that plugs in.

## Stages (each its own implementation plan)

- **Stage A — Ingest depth.** Validate the scraper's review depth/sort/histogram;
  pull + store ~50–100 reviews per place and the histogram when available. (Touches
  `ingest/google_scrape.py`, `ingest/persist.py`, schema.)
- **Stage B — Review Intelligence enrichment.** New `attributes` fields + India
  vocab in `enrich_vibe.py`; re-enrichment run over the catalog (start MMR + dense,
  reuse `enrich_pending.py`).
- **Stage C — Fair ranking.** The scoring rework (genuine_love / gem / footfall /
  gap-test / distribution / volume-cap / red-flags), the `serves_as` intent gate,
  and the gem-guaranteed slate.

Stage C delivers the visible win but depends on B's fields; B depends on A's deeper
sample for quality. Build A → B → C. (Mira Road already has data + base enrichment,
so C can be validated there as B's fields land.)

## Error handling & degradation

- Missing new fields (un-re-enriched docs) → each scoring term defaults to neutral
  (0), so old docs still rank on the existing signals; no crashes.
- No histogram → skip the distribution term; gap-test + footfall + volume-cap carry
  fake-resistance.
- No `popularTimes` → footfall neutral.
- Intent gate yields too few → `relax_serves_as` widens (mirrors `relax_sweet`).
- Re-enrichment is idempotent and resumable (reuse `enrich_pending`'s pattern).

## Testing

- **Stage A:** unit — the parser stores N reviews + histogram from a fixture; a
  scraper-capability probe script reports depth/sort/histogram support.
- **Stage B:** unit — the enrichment output schema includes/validates the new
  fields against closed vocabs; a fixture review set yields a sane `serves_as` /
  `genuine_love` / `red_flags`. (LLM call mocked.)
- **Stage C:** unit — `gap_discount` (rosy sample vs low aggregate), Bayesian
  shrink + volume cap (200-review gem can outrank a 2000-review chain), gem-band
  gating, `serves_as` intent gate (savory bakery excluded from dessert), the
  gem-guaranteed slate. Live: "thick shake in mira road" no longer returns a savory
  pav bakery; a genuine low-volume gem can win.

## Non-goals

- Not building the Layer-3 learning loop here (designed-for, ships later).
- No model fine-tuning — "learning" later means weight/feedback adaptation, not
  live training.
- No per-review timestamps / velocity-spike detection (the scraper doesn't give
  review dates) — fake-resistance comes from gap-test + distribution + footfall.
- No new data source — same gosom/Zomato pipeline, just deeper review capture.

## Risks / mitigations

- **Scraper can't go deeper / no histogram** — Stage A's probe decides; the model
  degrades to gap-test + footfall + volume-cap (all sort/histogram-independent).
- **Re-enrichment cost** (LLM over the catalog) — Haiku/Groq is cheap per doc; run
  MMR + dense first, slow cadence after; idempotent so it's resumable.
- **LLM mis-grades `genuine_love`/`serves_as`** — closed vocabs + few-shot India
  examples in the prompt; spot-check on the pilot; the gap-test/footfall are
  deterministic backstops independent of the LLM's judgement.
- **Over-aggressive gem bias** — gem bonus gated to the moderate-volume band and
  capped; the hero stays a confident match, gems are guaranteed only in the slate.
