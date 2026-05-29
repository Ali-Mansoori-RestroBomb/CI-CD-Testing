# Restaurant Finder v0 — Ranking & Data Spec

**Status:** locked 2026-05-28 — single source of truth for v0 launch.

**One-line:** rank restaurants by *trust signals derived from multi-source consensus*, not by who paid Google / Zomato / Instagram for placement. Strip paid noise at ingestion. Pre-compute heavy reasoning at enrichment time. Keep the runtime ranker deterministic, explainable, and Indian-context-aware.

---

## Why this exists

Three months ago a user searched *"best karaoke nights in Mira Bhayandar"* on the Finder and got Tibs Frankie (a takeaway with no karaoke connection). The diagnosis: we had no activity signal AND we always returned something even when the data was thin.

Wave 1 + Wave 2 added closed-vocab activity/dish/audience/specialty fields and a confidence floor. This spec codifies what comes next — the ranking layers that make the Finder actually *prefer* good restaurants over loud ones, and that handle compound Indian queries like *"best Malvani in Borivali with indoor seating under ₹1000 per head"*.

DoorDash's Zesty died in 6 months because it had no merchant leverage and no community moat. Our advantage isn't more data — it's *fairer* data ranked by community trust, not by Google ad spend.

---

## The 4-layer ranking framework

```
┌──────────────────────────────────────────────────────────────┐
│ LAYER 4 — COMMUNITY MOAT (v1, post-launch)                  │
│   First-party vibe-tags + tastemaker graph.                  │
│   Once a place has ≥10 community tags, this overrides every  │
│   other signal. The moat compounds with usage.               │
├──────────────────────────────────────────────────────────────┤
│ LAYER 3 — INDIAN CONTEXT (NEW in v0)                         │
│   • Dietary nuance: jain / halal / sattvic / eggless / vegan │
│   • 12 Indian occasions (vs the previous 3)                  │
│   • Area food-personality bias                               │
│   • Negative signal mining from reviews                      │
│   • Reviewer cohort weighting                                │
├──────────────────────────────────────────────────────────────┤
│ LAYER 2 — TRUST SCORING (NEW in v0)                          │
│   • Cross-source consensus (Google + Zomato + Instagram)     │
│   • Organic buzz vs paid placement                           │
│   • Review specificity (dish mentions vs generic praise)     │
│   • Recency decay                                            │
│   • Anti-SEO + anti-promo penalties                          │
├──────────────────────────────────────────────────────────────┤
│ LAYER 1 — HARD CONSTRAINTS (NEW in v0)                       │
│   • Area, budget, seating, dietary, dish, specialty           │
│   • Pass = continue; fail = drop or relaxation hierarchy      │
└──────────────────────────────────────────────────────────────┘
```

A query flows top-down: Layer 1 filters the candidate pool, Layer 2 ranks the survivors, Layer 3 adjusts for Indian-specific signals, Layer 4 (later) lets the community override anything.

---

## Data sources & pipeline

### Sources

| Source | Tooling | Cost | Bias risk |
|---|---|---|---|
| **Google Maps** | `gosom` Go binary (already wired) | $0 | High — paid ads + SEO. Filter "Sponsored". |
| **Zomato** | `playwright-stealth` + ScrapegraphAI to extract listing JSON | $0 (Cloudflare arms-race) | Medium — Zomato Pro promoted listings. Filter "Promoted". |
| **Instagram** | `instagrapi` for hashtag + location tags, or ScrapegraphAI on public profile pages | $0 (throwaway account required) | Low — organic discovery dominant. Filter "Paid Partnership". |
| **OSM** | Drop — no review signal, polluted catalog with 2k unrecommendable docs | — | None (no paid layer exists) |
| **Apify** | Fallback per-area if free path fails | ~$5 citywide | Same as the source it scrapes |

### Pipeline

```
                       ┌──── Google (gosom)       ────┐
   90 MMR areas ──────►├──── Zomato (stealth+SGAI) ───┤
                       └──── Instagram (instagrapi) ──┘
                                       │
                                       ↓
                    ┌─────────────────────────────────┐
                    │  Strip paid/promoted listings    │
                    │  BEFORE persist                  │
                    └─────────────────────────────────┘
                                       │
                                       ↓
                    ┌─────────────────────────────────┐
                    │  Dedup across sources            │
                    │  (name + coords proximity)       │
                    └─────────────────────────────────┘
                                       │
                                       ↓
                    ┌─────────────────────────────────┐
                    │  Mongo finderrestaurants upsert  │
                    └─────────────────────────────────┘
                                       │
                                       ↓
                    ┌─────────────────────────────────┐
                    │  Wave 3 enrichment              │
                    │  (Claude Haiku, schema_v3)       │
                    └─────────────────────────────────┘
```

### What gets dropped at ingestion

Any listing where the source flags the placement as paid:

- Google: `is_sponsored` / "Ad" tag → drop
- Zomato: `is_promoted` / "Promoted" badge → drop
- Instagram: `paid_partnership` flag → drop from the social-buzz signal (but keep the restaurant in our catalog if it's also found organically elsewhere)

Removing these BEFORE persist means our ranking algorithm never has to choose between a paid-placement and an organic one — paid never enters the pool. Cleanest possible bias correction.

---

## Layer 1 — Hard constraints

The parser extracts these from the raw query. Each becomes a Mongo filter clause. **Constraint failures drop a candidate; they don't penalise it.**

### Constraint vocabulary

| Constraint | How to detect | Mongo filter |
|---|---|---|
| **Area** | rules-first (regex on 80 known suburb names) → Claude fallback | `area: regex(query.area, 'i')` |
| **Budget max per head** | regex `\b(\d+)\s*(rs|rupees|₹|/-)\b` → ceiling with +20% tolerance | `perHeadInr: { $lte: query.budget_max * 1.2 }` |
| **Seating required** | `indoor|outdoor|rooftop|al fresco|garden|sea facing` | `attributes.seating_type: { $in: [...] }` |
| **Dietary strict** | `jain|halal|pure veg|vegan|eggless|sattvic|no onion garlic` | `attributes.dietary_nuance: { $in: [...] }` |
| **Group size** | `for (\d+) people|family of (\d+)` | `attributes.group_size_max: { $gte: n }` |
| **Must be open now** | `right now|tonight|open now|currently|late night` | `attributes.openHours.<day>.contains(<current_time>)` |
| **Specialty cuisine** | `malvani|mughlai|bohri|gujarati|jain|south indian|...` | `attributes.specialty_cuisine: query.specialty` |

### Relaxation hierarchy (when 0 candidates pass)

Drop constraints in this order, returning a `near_miss` with explanation:

1. **Budget** — expand tolerance from +20% to +50% ("we relaxed your ₹1000 budget to ₹1500")
2. **Seating** — expand `["indoor"]` to `["indoor", "mixed"]`
3. **Group size** — expand by ±2 people
4. **Specialty cuisine** — broaden to umbrella cuisine (`malvani` → `coastal indian`)
5. **NEVER relax area** — "best biryani in Bandra" must NOT return Andheri picks

After relaxation, surface in the API response:

```json
{
  "pick": null,
  "no_match": {
    "headline": "no indoor Malvani in Borivali under ₹1000",
    "subline": "we found 2 candidates if you raise the budget to ₹1500",
    "relaxed": ["budget +50%"]
  },
  "near_miss": [...]
}
```

The PWA renders this as the dark+neon empty-state card from Wave 2.

---

## Layer 2 — Trust scoring

Among the survivors of Layer 1, compute a `trust_score`. Top score wins.

```python
trust_score =
    + 3.0 × dish_match              # signature_dishes ∩ query.dish_tokens
    + 2.5 × specialty_match         # specialty_cuisine == query.specialty
    + 2.0 × review_specificity      # % of reviews mentioning specific dishes
    + 1.5 × cross_source_consensus  # in top-N organic on ≥2 of {Google, Zomato, Insta}
    + 1.5 × organic_buzz            # Instagram organic mentions, last 90 days
    + 1.0 × recency_factor          # ratio of reviews from last 6 months
    + 2.0 × first_party_lift        # community vibe-tag count (when ≥10)

    − 2.0 × promo_penalty           # any paid placement flag we didn't strip
    − 1.0 × generic_reviews         # high count + low specificity = SEO-farmed
    − 0.5 × single_source_only      # only one source knows them
```

### Component definitions

- **dish_match** = `|signature_dishes ∩ query.signature_dish_tokens|`
- **specialty_match** = `1 if specialty_cuisine == query.specialty_cuisine_token else 0`
- **review_specificity** = `count(reviews mentioning a signature dish) / total_reviews`
- **cross_source_consensus** = `count of {Google, Zomato, Insta} where this place ranks in their organic top-20 for the area`
- **organic_buzz** = `log(1 + instagram_organic_mentions_90d)`
- **recency_factor** = `count(reviews where age ≤ 180 days) / total_reviews`
- **first_party_lift** = `community_tag_count / 10`, capped at 3.0
- **promo_penalty** = `1 if any source flagged paid placement that slipped through filter else 0`
- **generic_reviews** = `1 if total_reviews > 1000 and review_specificity < 0.05 else 0`
- **single_source_only** = `1 if exactly one of {Google, Zomato, Insta} has the place else 0`

### Why these weights

- **+3.0 dish_match** — strongest soft signal; a user asking for dal makhani wants dal-makhani-known places
- **+2.5 specialty_match** — strong because specialty is a deliberate user intent
- **+2.0 review_specificity** — anti-SEO; long detailed reviews beat 1k generic
- **−2.0 promo_penalty** — strong because it's the central bias we're correcting against
- **−1.0 generic_reviews** — moderate; high-review-count + low-specificity is the SEO-farmed pattern

Weights are starting points. Smoke testing in Task 59 will calibrate them.

---

## Layer 3 — Indian context

Additive bonus/penalty on top of `trust_score`.

```python
indian_score = trust_score
    + 3.0 × activity_match          # |query.activity_tokens ∩ doc.activities|  (v3.1)
    + 1.5 × occasion_fit            # query.indian_occasion ∈ doc.indian_occasions
    + 1.0 × dietary_fit             # query.dietary_strict ⊆ doc.dietary_nuance
    + 0.5 × area_personality_fit    # doc fits area's food personality
    + 1.0 × cohort_quality          # % reviews from trusted reviewers
    + 1.5 × specialty_strength      # confidence the doc is GOOD at the queried specialty

    − 1.5 × negative_signals        # per-signal penalty (capped)
```

> **activity_match (v3.1, 2026-05-29)** — added after the "karaoke in Mira
> Bhayandar → Tibs Frankie" failure. Weighted at +3.0 (parity with dish_match)
> because an explicit activity ask ("cricket", "karaoke", "live music") is as
> hard a signal as a dish ask: a venue tagged `activities=['sports_screening']`
> must outrank a generic restaurant for "watch the match" queries. Implemented
> in `scoring.py` (`comps["activity_match"]`); documented here per audit M11.

### Indian-specific enrichment fields (Wave 3 — schema_version: "v3")

Added to `EnrichedAttributes`:

```python
dietary_nuance: list[str] = []
    # CLOSED VOCAB:
    # pure_veg, jain_available, halal_certified, sattvic,
    # no_onion_garlic, eggless_desserts, vegan_options,
    # lacto_vegetarian, brahmin_style, has_meat_options
    # (default empty — most places only get tagged with what reviews verify)

indian_occasions: list[str] = []
    # CLOSED VOCAB:
    # family_with_elders, brother_sister_hangout, office_lunch,
    # bachelor_bachelorette, pre_wedding_family_meet, kids_birthday,
    # anniversary_couple, first_date, late_night_solo, post_clubbing,
    # casual_friends_catchup, cricket_match_screening, sunday_brunch_family,
    # ladies_lunch_only

negative_signals: list[str] = []
    # CLOSED VOCAB:
    # slow_service, expensive_for_quality, stomach_upset_reports,
    # rude_staff, no_parking, too_loud_for_conversation,
    # crowded_weekends, inconsistent_quality, owner_changed_decline,
    # closed_unannounced, hygiene_concerns

specialty_strength: dict[str, float] = {}
    # CONFIDENCE PER CLAIMED CUISINE
    # e.g. {"malvani": 0.92, "chinese": 0.31}
    # mined from review specificity for that cuisine.
    # 0.0-1.0. Defaults to enrichment.confidence if no specifics found.

reviewer_cohort_quality: float = 0.5
    # 0.0-1.0 — fraction of reviews from trusted cohorts
    # (Zomato Foodie Level 7+, Google Local Guide tier 5+, verified critics)
    # vs first-time reviewers. Anti-review-farming signal.

area_personality: str | None = None
    # The food personality of this area, mined from the cluster of restaurants in it.
    # Used at query-time for soft bias.
    # e.g. "Borivali East" → "gujarati_marwari_jain_dominant"
    #      "Mohammed Ali Road" → "bohri_mughlai_muslim_dominant"
    #      "Sion" → "south_indian_tamil_heritage"
```

### Closed-vocab guardrails

Wave 3's Claude prompt MUST:

- List the exact closed vocabularies in the system prompt
- Say "pick zero or more — empty is correct if reviews don't mention it"
- Few-shot with at least 4 examples spanning veg, non-veg, mixed-occasion, and a place with no clear specialty
- Reject hallucinated values via post-processing (`_clean_str_list` already exists; extend to new vocabs)

---

## Layer 4 — Community moat (v1, NOT in v0 launch)

When a place has accumulated ≥10 first-party vibe-tags from finder users, the community signal becomes the dominant ranker:

```python
if first_party_tag_count(doc) >= 10:
    indian_score = first_party_score(doc, query)
```

Where `first_party_score` is computed from:
- Tag overlap with query intent (e.g. `date_night_win` tags strong for date-night queries)
- Average tagger trust (some users tag more accurately than others — "tastemakers")
- Recency of community tags

This layer is intentionally OFF in v0 because we have 1 feedback event so far. It activates organically as the catalog gets used.

---

## Query parser — additions over Wave 2

Wave 2's parser outputs `StructuredQuery` with:

```python
mood, cuisine, budget_band, occasion, area, radius_km, group_size,
dietary, signature_dish_tokens, activity_tokens, audience_tokens,
specialty_cuisine_token, strict_mode
```

Wave 3 adds:

```python
budget_max_per_head_inr: int | None
budget_min_per_head_inr: int | None
seating_required: list[str]          # ["indoor", "outdoor", "rooftop", ...]
group_size_exact: int | None          # "for 6 people" → 6 (hard, not soft)
dietary_strict: list[str]             # ["jain", "halal", "pure_veg"]
indian_occasion: str | None           # one of the 12 Indian occasions
must_be_open_now: bool                # "right now", "tonight"
```

Rules-first detection (regex) for cheap deterministic tokens, then Claude fills semantic gaps.

---

## Response shapes

### Successful match

```json
{
  "pick": { "slug": "...", "name": "...", ... },
  "backups": [ {...}, {...} ],
  "why": "Anant Ashram is known for its sol kadhi and bombil fry — the Malvani reviews specifically rave about the fish curry. Indoor seating, ₹950 per head average.",
  "confidence": "high-trust-multi-source",
  "score_breakdown": {
    "trust": 8.4,
    "indian_context": 2.5,
    "first_party": 0,
    "total": 10.9
  },
  "query_struct": {...},
  "recId": 31
}
```

### No match — strict failure (with relaxation suggestion)

```json
{
  "pick": null,
  "no_match": {
    "headline": "no indoor Malvani in Borivali under ₹1000",
    "subline": "raise the budget to ₹1500 and we have 2 spots",
    "relaxed_options": ["budget +50%", "seating += mixed"]
  },
  "near_miss": [
    { "slug": "...", "name": "Anant Ashram", "would_match_if": "budget ≤ ₹1500" }
  ],
  "alternatives": [...]
}
```

### Confidence labels

| Label | Meaning |
|---|---|
| `high-trust-multi-source` | Pick has cross-source consensus + first-party lift |
| `high-trust-single-source` | Strong on one source, weak signal elsewhere |
| `low-match` | Constraints relaxed OR weak trust score |
| `no_match` | Constraints failed even after relaxation |

---

## What's intentionally NOT in v0

- TikTok scraping (banned in India since 2020)
- Reddit scraping (no strong Indian foodie community)
- LLM at runtime for ranking decisions (cost, latency, non-deterministic)
- Tastemaker graph (needs first-party data we don't have yet)
- Festival/seasonal calendar awareness (post-launch nice-to-have)
- Multi-lingual review mining (Marathi/Hindi/Gujarati — v1)
- Bollywood/influencer mention extraction (no clean source)

---

## Acceptance bar for v0 launch

Smoke-test 10 real Indian queries (Task 59). Pass criteria: **8/10 return a result a real Mumbai person would accept.**

Sample queries:

1. "best malvani in Borivali indoor under 1000"
2. "Jain thali in Ghatkopar"
3. "Bohri biryani in Mahim"
4. "office lunch BKC under 500"
5. "family dinner with parents in Andheri"
6. "1am hunger in Lower Parel"
7. "pre-wedding meet venue Juhu"
8. "kid's birthday Powai"
9. "cricket match screening Worli"
10. "Diwali sweets Borivali"

Each result evaluated on: (a) constraints satisfied, (b) trust signal genuine (not paid/SEO-promoted), (c) the "why" paragraph makes sense.

---

## Open spend authorisation

- Wave 3 re-enrichment: ~$15-20 Anthropic Haiku (one final pass over expanded catalog) — gated on user sign-off in Task 58
- Apify fallback: up to $5 in the free tier credits, only invoked per-area if free scraping fails
- Everything else: $0 (gosom, playwright-stealth, ScrapegraphAI, instagrapi, Nominatim are all free)
