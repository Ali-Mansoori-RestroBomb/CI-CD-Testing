# Restaurant Finder v0 — Roadmap

> **Canonical plan.** Last updated 2026-05-29. Survives across chat sessions — if you're picking up cold, start here.

**Related docs:**
- [`v0-ranking-spec.md`](./v0-ranking-spec.md) — the locked ranking algorithm spec
- [`PHASE_6_OAUTH_SETUP.md`](./PHASE_6_OAUTH_SETUP.md) — operator runbook for Google/Apple OAuth via Supabase

---

## TL;DR

| Phase | Goal | Hours | $ Spend | Status |
|---|---|---:|---:|---|
| **A** | Engine 75% → 100% | ~28h | ~$6 | ⏳ Next |
| **B** | 4 user features (Action Sheet, AI Concierge, Group Decisions, Insta Vibe Card) | ~30h | $0 | ⏳ After A |
| **C** | POS-Finder connection (verified merchants) | ~15h | $0 | ⏸ Deferred to v0.5 (month 2-3) |
| **D** | Analytics: events + superadmin insights dashboard | ~25h | $0 | 🟡 D1+D2 ✅ (capture + taxonomy live) · D3/D4 dashboard next |

**Total to v0 launch:** ~58h work + ~$6 Anthropic/Apify spend (Phase D adds ~25h; D1 event-capture is pre-launch priority since behaviour can't be backfilled).

---

## Where we are right now (2026-05-29)

### What's done

- ✅ **Catalog:** 6,871 active docs across Mumbai + MMR (Navi Mumbai, Thane, Vasai-Virar, Mira-Bhayander). Started at 4,303; expanded via 90-area then 136-area scrape using gosom Google Maps binary + Apify fallback.
- ✅ **Enrichment:** 100% of 5,959 Google-sourced docs enriched on v3 schema (signature_dishes, activities, audience, specialty_cuisine, dietary_nuance, indian_occasions, negative_signals, specialty_strength, reviewer_cohort_quality).
- ✅ **Ranking algorithm (Layer 1+2+3):** hard constraints (area/budget/seating/dietary/bar_required) → trust scoring (dish/specialty/cross-source/recency/first-party) → Indian context (occasion_fit/dietary_fit/cohort_quality/specialty_strength/activity_match) → confidence floor + relaxation hierarchy.
- ✅ **Parser v3.2:** ~170 dishes, ~40 specialty cuisines, Hinglish-aware area extraction, hookah/sheesha detection, time-window signals (breakfast/brunch/lunch/late-dinner/midnight), festival tokens, 15+ Gen-Z mood words, bar_required Layer-1 constraint, has_meat_options dietary, "X friends" group-size pattern.
- ✅ **Mobile-first PWA:** Bombay Late Night aesthetic, Bricolage Grotesque display + Geist + JetBrains Mono, dark canvas + neon accents (magenta/flame/acid/cyan), Cinematic Welcome onboarding, search bar with cycling placeholders + voice mic, 2×3 quick-prompt grid, recommendation card, restaurant detail page, vibe-tag prompt, score page.
- ✅ **Feedback engine:** Supabase tables (`finder_users`, `finder_feedback_events`, `finder_recommendation_log`, `finder_restaurant_stats`), RLS policies, KPI views, kpi_summary() admin endpoint.
- ✅ **Smoke test:** 50-query stress test on diverse Indian queries (Hinglish + slang + casual + Bollywood-aspirational + Gen Z mood + occasion-specific) — **80% pass rate** at v3.2 parser.

### What's not done (the 25%)

| Gap | User impact | Phase |
|---|---|---|
| Near-me / location-aware ranking | Mumbai traffic-blind picks; "near me" doesn't work | A2.1 |
| Open-now filter | "1am hunger" can return places closed at 6pm | A2.2 |
| Conversational follow-up | Each query stateless; "cheaper" / "in Lower Parel instead" lose context | A3.1 |
| Cold-start trending view | Empty home until user types | A3.2 |
| Phone numbers + Zomato URLs | Action Sheet's Call + Book buttons blocked | A1.1 + A1.2 |
| Festival/season calendar | Parser knows Diwali but scorer ignores | A2.4 |
| City-wide search | "Best biryani in Mumbai" returns 0 | A2.3 |
| Recency from actual reviews | Uses scrape timestamp as proxy | A1.4 |
| Targeted Worli/BKC re-enrich | Sports/cricket queries underperform | A1.3 |

---

## Audit & status correction (2026-05-30)

A full 5-agent code audit (frontend · Node · Sling · data · spec) corrected
several Phase-A "done" markers that were overstated, and fixed the highest-
severity findings. **Verified reality after the 2026-05-30 fix pass:**

- **A2.3 city-wide search** — now IMPLEMENTED (was MISSING). `_CITY_WIDE_SENTINELS`
  in `orchestrator.py` clears a parsed "mumbai"/"bombay" area so the query ranks
  city-wide. Verified live: "best biryani in mumbai" now returns picks.
- **A1.4 recency-from-reviews** — still NOT done. `scoring._recency_factor` uses
  `google.fetchedAt` (scrape time), the exact proxy A1.4 was meant to replace.
  Needs `reviews[].time` mining; do not treat as shipped.
- **A1.3 Worli/BKC targeted re-enrich** — no script/run artifact exists; unverified.
- **A4.3 distance-in-relaxation** — NOT implemented; distance is a soft score
  factor + hard 8km cutoff only, never part of the relaxation hierarchy.
- **A1.2 booking URLs** — implemented differently (query-time `_booking_urls`,
  no `backfill_zomato_urls.py`); matched EazyDiner direct URLs are still unused.

**Fixed on 2026-05-30 (commits on this branch):**
- C1 — `/finder/*` now rate-limited at the Node proxy (was unthrottled; each
  `/recommend` fires 2 Haiku calls).
- C2 — first-party lift now counts DISTINCT users + all feedback types rate-
  limited (device-id was a spoofable ranking lever).
- H1 — migration `00014` lets no-match recommendations log (CHECK + column).
  **Must be applied to Supabase.**
- H2 — `/finder/trending` no longer hard-filters on enrichment (was returning 0
  whenever enrichment lagged ingestion).
- H3 — A2.3 city-wide sentinel (above).
- H5 — restaurant page now renders the B1 Action Sheet from `bookingUrls`.
- H6/H7 — distance-penalty docstring reconciled; `review_specificity` formula
  fixed (was inverted by ÷reviewCount).

Still open (Medium/Low — see audit report): sessionId never sent from PWA,
no-match "refine" CTA drops the query, `near_miss`/`relaxed` unconsumed, Node
`seatingType` schema drift, `/restaurant/{slug}` over-exposes the raw doc, no
TTL index on `finder_sessions`.

---

## Status update — 2026-06-02 (post-audit work)

Major work landed on `feat/restaurant-finder-v0` since 2026-05-29 — much of it
**not in the original v0 plan** — deepening the moat (read reviews, not stars)
and opening the premium segment.

### Shipped since the roadmap was written
- ✅ **Dessert / late-night discovery** — category ingestion + sweet-intent ranking + time-awareness.
- ✅ **AI Concierge v2** (= roadmap **B2**, exceeded) — rich cards, tappable chips, two-way clarifying Q&A, time awareness, Action-Sheet buttons. Models `gpt-4o-mini` (cheap) + `claude-haiku` (smart). **2026-06-02 fluency pass:** vibe-mismatch penalty (romantic no longer returns a loud party-bar), warmer pick-sentence voice (ties to the diner's words + a real card fact, never praises a contradicting feature), "not too expensive" → cheap intent.
- ✅ **Review Intelligence — Stage A/B/C** (the moat). A: deep reviews (gosom `-extra-reviews` → ~60 diverse reviews + `reviewHistogram`). B: enrichment emits `genuine_love`, `gem_signal`, `serves_as`, `sample_implied_rating`, schema **v4**. C: fair ranking — Bayesian volume-capped rating + genuine_love + gem bonus + footfall − gap-test − distribution penalty, the `serves_as` intent gate (kills pav-bakery-for-dessert), gem-guaranteed slate.
- ✅ **Premium / Luxury expansion** (new segment, schema **v5**). Dual-axis: experience (`fine_dining`/`date_night`/romantic/ambience) ⊥ price (`price_tier` value→luxury + `price_per_head_inr`). `experience_fit` + bidirectional `price_fit` ranking, premium enrichment vocab + price estimation (precedence Zomato > LLM > Google midpoint), premium-spread slate (no-price → cheaper + splurge range), LUXURY_QUERIES scrape capability. Cross-segment fixes: revived dead `occasion_fit`, `sea_facing` field, `_price_band` midpoint, budget min-floor. **Slice (Bandra/Khar/Juhu/Powai) enriched + live-validated.**
- ✅ **Prompt caching** on enrichment (static prefix cached → ~$0.0044/doc; full catalog ~$66).

### Data pipeline status (2026-06-02)
- Catalog **~11,450 active** (grew from 6,871); **10,712 Google-sourced**.
- **Deep reviews ~73%** (gosom on the 120s cap, finishing ~3-4 AM).
- **Enrichment:** v5 is new → only the slice is on v5; **~10,712 docs to (re)enrich** (~$66 cached) — held until gosom finishes.
- **Category backfill** PAUSED at 237/~700 pairs · **Luxury scrape** built, not run.

### Still genuinely remaining
- **B3 — Group Decision Flow** (the "#1 product unlock" — viral). NOT built.
- **B4 — Insta-Story Vibe Card** (viral share card). NOT built.
- **D3/D4** — superadmin analytics dashboard.
- **Engine/data debt:** A1.1 phone backfill (~40% missing), **A1.2 real Zomato deep-link URLs** (Action Sheet "Book on Zomato" currently dumps users on a Zomato *search page* — bad UX), A1.4 recency from review timestamps, A4.3 distance-in-relaxation.
- **Premium follow-ups:** full-catalog v5 enrichment, belt rollout, weight calibration (cheap×vibe, fine_dining tagging).
- **Audit cleanups:** PWA never sends `sessionId`, no-match "refine" drops the query, `near_miss`/`relaxed` unconsumed, migration `00014` to apply to Supabase, PWA cards don't show `price_tier`/spread reasons yet.

---

## PHASE A — Engine 75% → 100% (Weeks 1-2)

**Total: ~28-30 hours · ~$6 cash · zero new dependencies**

### A1. Data quality bottom-ups (Week 1, Days 1-2 — ~6 hours, ~$6)

#### A1.1 Phone number backfill
- **Current:** ~60% of docs have phones from gosom scrape
- **Fix:** Run Apify Google Maps actor on remaining 40% to fetch phones
- **Effort:** 2h code + 30min runtime
- **Cost:** ~$3 Apify
- **Deliverable:** `scripts/backfill_phones.py` + ~95% phone coverage
- **Unblocks:** Action Sheet 📞 Call button

#### A1.2 Zomato URL matching
- **Fix:** Match restaurant name + area against Zomato URL pattern (`zomato.com/mumbai/<slug>`); store as `sources.zomato.url`
- **Effort:** 2h code + 30min runtime
- **Cost:** $0
- **Deliverable:** `scripts/backfill_zomato_urls.py`
- **Unblocks:** Action Sheet 🍽 Book on Zomato

#### A1.3 Targeted Worli/BKC re-enrichment
- **Fix:** Re-run `enrich_redo.py` on 200 Worli + 100 BKC docs with augmented prompt that infers `sports_screening` from "big screens", "match days", "TVs"
- **Effort:** 1.5h code + 30min runtime
- **Cost:** ~$3 Anthropic
- **Unblocks:** Cricket queries with proper venue surfacing

#### A1.4 Recency signal upgrade
- **Current:** `recency_factor` uses `google.fetchedAt` (when WE scraped)
- **Fix:** Extract actual review timestamps from `sources.google.reviews[].time`; compute `recent_review_ratio` (% from last 180 days)
- **Effort:** 2h code, $0
- **Unblocks:** Recently-trending places rank above legacy-popular ones

### A2. Engine intelligence (Week 1, Days 3-5 — ~8 hours)

#### A2.1 Near-me location-aware ranking
- **Fix:** Use `RecommendRequest.context.lat/lng`; apply soft penalty `-0.5 × max(0, distance_km - 3)`; boost docs within 1km by +1.0
- **Effort:** 3h code + tests
- **Deliverable:** Updated `scoring.py` with `distance_factor` component
- **Unblocks:** Mumbai traffic-aware picks. Foundational for Group Decisions ("near our combined locations")

#### A2.2 Open-now actual filtering
- **Fix:** When `must_be_open_now=True`, add Mongo filter on `openHours.<current_day>` containing current IST time
- **Effort:** 2h code (timezone-aware)
- **Unblocks:** "1am hunger", "open now", "tonight" queries actually return open places

#### A2.3 City-wide search
- **Fix:** Detect "Mumbai" / "Bombay" / "all over Mumbai" as no-area sentinel → search all 6,871 docs ranked by trust (with distance penalty if context lat/lng given)
- **Effort:** 1h code
- **Unblocks:** Default-area exploration

#### A2.4 Festival/season calendar awareness
- **Fix:** New `festival_boost` component:
  - Diwali week → boost `specialty_cuisine` in {gujarati, rajasthani, marwari} + sweet `signature_dishes`
  - Ramzan → boost `dietary_nuance=halal_certified` + `specialty_cuisine` in {bohri, mughlai, awadhi}
  - Christmas → boost {continental, french-bistro, italian}
  - IPL season → boost `activities=[sports_screening]`
- **Calendar source:** Hardcode 2026 dates in `services/finder/calendar.py`
- **Effort:** 3h code
- **Unblocks:** Seasonal relevance without explicit user mention

### A3. Conversational engine (Week 2, Days 1-3 — ~7 hours)

#### A3.1 Session memory + follow-up parsing
- **Current:** Each `/finder/recommend` call is stateless
- **Fix:** Add `sessionId` to RecommendRequest. New Mongo `finder_sessions` collection. `merge_with_session()` helper:
  - "Cheaper" → previous.budget × 0.6
  - "In Lower Parel instead" → override area
  - "No biryani" → exclude dish
  - "Different option" → exclude previous picks
- **Effort:** 4h code
- **Unblocks:** AI Concierge multi-turn

#### A3.2 Cold-start "trending" endpoint
- **Fix:** `GET /finder/trending` — top 10 places weighted by recent first-party tag count + scrape freshness + cross-source consensus
- **Effort:** 3h code (orchestrator + endpoint + precomputed daily baseline)
- **Unblocks:** App opens with content visible

### A4. Hardening (Week 2, Days 4-5 — ~7 hours)

#### A4.1 Multi-intent query hardening
- **Fix:** "Family dinner with parents in Andheri with drinks" should fire BOTH `family_with_elders` AND `bar_required`. Verify rules order; harden if needed
- **Effort:** 2h testing + small fixes

#### A4.2 Area spelling expansion
- **Fix:** Expand `_area_spelling_pattern` with 10-15 more Mumbai variants discovered through smoke tests (Khar/Khardanda, Vile Parle/Parle, Goregaon/Goragaon, etc.)
- **Effort:** 1h code

#### A4.3 Distance × area trade-off in relaxation
- **Fix:** Add distance to the relaxation hierarchy (between budget and seating). NEVER relaxes area, but loosens distance penalty.
- **Effort:** 2h code

#### A4.4 Better no_match copy + alternatives
- **Fix:** Make `no_match.subline` actionable: "Try without 'jain' filter — 8 vegetarian options nearby." Return suggested alternative query strings.
- **Effort:** 2h code

### Phase A acceptance bar

- Re-run 50-query smoke test → **≥90% pass rate** (up from 80%)
- Cold-start trending visible on landing
- `context.lat/lng` reorders results
- `must_be_open_now=True` actually filters
- "Best biryani in Mumbai" returns 5 city-wide picks
- Phone coverage ≥95%

---

## PHASE B — 4 v0 User Features (Weeks 3-7)

**Total: ~30 hours · $0 cash**

### B1. Action Sheet (Week 3, Day 1 — 2 hours)

Replace single "i'm going →" with 5-action menu on `RestaurantRoute.jsx`:

| Action | Mechanic |
|---|---|
| 📞 Call | `tel:+91xxx` (uses A1.1 backfilled phone) |
| 🗺 Directions | Google Maps URL `?api=1&destination=<lat>,<lng>` |
| 🍽 Book on Zomato | Deep link (uses A1.2 Zomato URL) |
| 🍽 Book on EazyDiner | Deep link (premium-tier places only) |
| 📲 WhatsApp share | `wa.me/?text=<our-link>` |
| 🏷 I went here · tag it | Existing flow, demoted to secondary CTA |

Smart ordering:
- Phone first if available
- For premium places (`priceBand=premium`): EazyDiner first
- For value/mid: Call first
- For walking-distance (within 1 km): Directions first

### B2. AI Concierge MVP (Week 3, Days 2-5 — 8 hours)

| Component | Detail |
|---|---|
| Route | `/chat` new PWA route |
| Backend | `POST /finder/chat` — multi-turn with session memory (uses A3.1) |
| UI | Chat message list + input, Bombay Late Night styling |
| Model | Claude Haiku with system prompt + tool calls to `recommend` |
| Cost | ~$0.005 per session (5 turns avg) |

Example flow:
```
User: "I want to take parents Saturday, they like South Indian, budget 1500"
Bot:  "Got it — what area works best?"
User: "Andheri or Bandra"
Bot:  [calls recommend] "Here are 3 options: 1. Madras Cafe... 2. Murugan... 3. Anand Bhavan..."
User: "Anything cheaper?"
Bot:  [refines budget × 0.6] "Try Murugan Idli Shop at ₹600/head"
```

### B3. Group Decision Flow (Week 4 — 10 hours)

| Component | Detail |
|---|---|
| Mongo collection | `finder_groups` { groupId, creatorDeviceId, area, baseBudget, occasion, members[], picks[], TTL 24h } |
| Backend endpoints | `POST /finder/group`, `GET /finder/group/:id`, `POST /finder/group/:id/join`, `POST /finder/group/:id/vote` |
| PWA routes | `/group/new`, `/group/:id` |
| Share format | `https://finder.restrobomb.com/g/<6-char>` |
| No login | Members are anonymous deviceIds; first member to join = "owner" |

Flow:
1. Person A creates group → enters area, budget, occasion → shareable WhatsApp link generated
2. Persons B-F tap link → each adds their dietary/budget tolerance/mood
3. App intersects hard constraints → ranks by mood overlap → returns 3 picks
4. Optional voting: each member upvotes 1 → highest wins
5. App auto-drafts WhatsApp message: "Let's go to X! tel:+91xxx"

**Why this is the #1 product unlock:** every use = 4-6 forced installs. Compound weekly → exponential virality.

### B4. Insta-Story Vibe Card (Weeks 5-6 — 10 hours)

| Component | Detail |
|---|---|
| Render | Client-side `<canvas>` |
| Aspect | 9:16 (1080×1920) |
| Templates | 5 vibe-specific gradients: date=magenta, friends=acid, family=cream, solo=cyan, celebration=flame |
| Layers | Hero photo bg + grain → gradient mask → place name (Bricolage display) → area + rating → user's tag pill → QR code → Restobomb wordmark |
| Share | Web Share API for native Story share; fallback download PNG |

Distribution math: 1 user shares → ~50 Story views → ~5 installs/week. Multiply by 100 active sharers → ~25k installs/month.

### Phase B acceptance bar

- Action Sheet: 95%+ of restaurant pages have working Call button
- AI Concierge: multi-turn ("South Indian for parents" → "cheaper" → "in Lower Parel") refines same query
- Group Decisions: 4 friends with conflicting dietary (1 Jain + 2 non-veg + 1 vegan) get 3 picks satisfying ALL hard constraints
- Vibe Card: renders <1 sec; visually distinct from generic auto-generated cards; shareable to Instagram Story

---

## PHASE C — POS-Finder Connection (deferred to v0.5, Month 2-3)

**Total: ~15 hours · $0**

The connection model:

| Verified merchants GET | Verified merchants DON'T GET |
|---|---|
| ✓ Verified badge (data quality signal) | Ranking boost |
| Live menu with current prices | Featured/sponsored slot |
| Real-time table availability | Pay-to-promote tier |
| Accurate open hours (today's special hours) | Higher score because they pay |
| Direct table booking via POS | |
| Direct food ordering via POS | |
| Owner replies to tags | |
| Analytics dashboard in POS | |

The principle: **rank by quality, not by money.** Verified merchants get *better data*, not *higher rank*. Their advantage IS the better UX, which IS why users prefer them, which IS why they rank higher organically.

### Implementation

| Component | What |
|---|---|
| Database link | `FinderRestaurant.posRestaurantId` field; backlink from POS `Restaurant.finderSlug` |
| Matching algorithm | On POS signup, fuzzy-match name + area + lat/lng. 100% confidence on Place ID match; 90%+ on name+area+coords |
| Live data overlay | Fetch from POS Mongo, cache 5 min for menu, 30 sec for availability |
| Verified badge | Small ✓ + "verified" pill on RestaurantRoute.jsx |
| Booking integration | "Book a table" uses POS table-booking API |
| Order integration | "Order from here" opens customer-pwa scan-to-order |
| Auto-enrichment | New merchant signup triggers one Wave 3 call (~$0.008) |
| Owner-curated overrides | `posOverrides` field; takes precedence over `enrichment` when present |

### Strategic flywheel this creates

```
       More Verified Merchants
              ↓
    Better data quality in Finder
              ↓
          Better UX
              ↓
       More Finder users
              ↓
  Restaurants WANT to be on Finder
  (organic Gen Z reach, no ads)
              ↓
   Restaurants buy POS to get
   Verified Merchant status
              ↓
       More POS revenue
              ↺
```

POS sales pitch becomes:
> "Restobomb POS isn't just billing software. Your restaurant gets live verified status on Restobomb Finder — Gen Z Mumbai foodies organically discover you. Your menu shows real prices. Customers see when you have tables free. They book directly through you, no Zomato commission. **You don't pay for ads. You get reach because your data is accurate.**"

---

## PHASE D — Finder Analytics: Events + Superadmin Insights (added 2026-05-30)

**Total: ~24-26 hours · $0**

**Why this exists.** Today the Finder logs only two things to Supabase:
recommendations (`finder_recommendation_log`) and tag/share/return feedback
(`finder_feedback_events`). We have **no general event stream** for what users
actually DO — searches, refinements, restaurant views, action-sheet taps
(call/directions/Zomato/WhatsApp), no-match events, trending taps, feature use.
Without it we can't answer "what's used vs not", can't see demand by area/
cuisine, and — critically — can't prove to a restaurant **"Finder sent you N
visitors"** (the entire sales hook for POS conversion, see Phase C).

> **Sequencing note: D1 (event capture) is the ONE piece to ship at/before
> launch.** You cannot backfill user behaviour — every day without events is
> lost demand data. The dashboard (D4) can follow once data flows. Slot D1 high
> in the build order; D3/D4 after the engine + launch settle.

### D1. Event-capture foundation (~6h) — pre-launch priority ✅ DONE (2026-05-30)

> Shipped: `finder_events` table (migration 00017, applied), `POST /finder/events`
> (closed vocab → 422 on junk), `finder-pwa/src/lib/track.js` (sendBeacon,
> fire-and-forget), and the core funnel wired (search/recommend_shown/no_match +
> restaurant_viewed + action-sheet taps). Verified end-to-end. D2 = wire the rest
> of the taxonomy across the PWA.


- **Client** — `finder-pwa/src/lib/track.js`: a tiny `track(event, props)` that
  buffers events in memory and flushes via `navigator.sendBeacon` on a timer +
  on `pagehide` (survives navigation/close). Auto-attaches `deviceId`,
  `sessionId` (the A3.1 session id), `screen`, client timestamp. Fire-and-forget
  — never blocks UX, never throws.
- **API** — `POST /finder/events` (Node `/finder` proxy → Sling): accepts a
  BATCH array, validates against the taxonomy, bulk-inserts to Supabase. Reuse
  the `finderLimiter` (per-IP) + 32KB body guard already on `/finder`.
- **Storage** — Supabase `finder_events` (append-only):
  `id, device_id, session_id, event_type, restaurant_id NULL, area NULL,
  cuisines TEXT[] NULL, query TEXT NULL, props JSONB, source, created_at`.
  Indexes on `(event_type, created_at)`, `(restaurant_id)`, `(area)`.
  **RLS: service-role only** — REVOKE anon/authenticated (mirror migration
  `00015`). **Privacy:** `query` is PII-ish (audit) — add a retention TTL (e.g.
  90 days) and avoid logging it where not needed; device_id stays anonymous.

### D2. Event taxonomy (~4h) — the "what's used vs not"

Instrument `track()` across the PWA. Closed vocab so the dashboard can pivot:

| Group | Events |
|---|---|
| Lifecycle | `app_open` (new/returning), `session_start` |
| Discovery | `search_submitted` (entry: hero/quickprompt/voice/structured), `quick_prompt_tapped`, `voice_used`, `structured_step` |
| Results | `recommend_shown` (confidence, relaxed, hasPick), `no_match` (query, area), `refine_used` (which), `show_another`, `backup_clicked`, `alternative_clicked`, `near_miss_clicked` |
| Restaurant | `restaurant_viewed` (slug, area, cuisine, source), `action_call`, `action_directions`, `action_zomato`, `action_eazydiner`, `action_whatsapp_share`, `action_website`, `im_going` |
| Engagement | `i_went_here` (tag), `vibe_card_shared`, `score_viewed` |
| Cold-start | `trending_viewed`, `trending_clicked` |
| Edge | `coverage_miss` (out-of-Mumbai), `waitlist_joined`, `login_prompt_shown`, `login_completed` |

Each event → feature-adoption %, funnel conversion, and demand attribution.

### D3. Aggregation layer (~4h) — Supabase views/RPCs

Extend the `00013_finder_kpi_views` pattern (one migration, time-windowed):

- `finder_demand_by_restaurant` — views / im_going / tags / actions per slug.
- `finder_demand_by_area` — searches, no_match rate, actions per area →
  **demand vs coverage gap** (high demand + thin catalog = where to scrape next).
- `finder_demand_by_cuisine` — searches/views by cuisine + dish token.
- `finder_funnel` — search → shown → viewed → action conversion rates.
- `finder_feature_usage` — event counts by type → adoption % (used vs not).
- `finder_kpis` — DAU/MAU, sessions, searches/session, no_match %, D1/D7 retention.

### D4. Superadmin Insights dashboard (~10-12h) — wired into the superadmin panel

- **Where:** new **"Finder"** section in `client/src/pages/superadmin/`
  (same stack/auth as the rest of the panel).
- **Backend:** superadmin-gated API (Node, `requireSuperadmin`) that reads the D3
  views (or proxies Sling `/finder/admin/*`, extending the existing
  `/finder/admin/kpi`). NOT the public admin-token path.
- **Panels:**
  1. **Demand leaderboard** — top restaurants by Finder traffic (views /
     im_going / actions), time-window + area filter.
  2. **Area heatmap/table** — demand per area + no_match rate; flags
     **coverage gaps** (high demand, thin data — feeds the scrape backlog).
  3. **Cuisine/dish demand** — what Mumbai is searching for.
  4. **Funnel** — search → view → action, with drop-off.
  5. **Feature usage** — adoption % per event → what's used vs dead.
  6. **Per-restaurant drill-down** — "this restaurant got N Finder views/visits
     this week" → the seed of the merchant-proof (D5).

### D5. Merchant-proof hook (folds into Phase C)

The per-restaurant traffic view (D4.6) is the data behind the future
merchant-facing **"Finder sent you N visitors"** card that converts demand →
POS. Build it in superadmin first (D4); expose merchant-facing in Phase C.

### Phase D acceptance bar

- Events flow from every key action (search, view, all action-sheet taps,
  no_match, tag, trending) — verifiable in `finder_events`.
- Superadmin shows: top restaurants, demand by area + by cuisine, the funnel,
  feature-usage %, and per-restaurant Finder traffic.
- Coverage gaps (high-demand thin areas) are visible → drives the scrape backlog.
- `finder_events` has RLS (service-role only) + a retention TTL on `query`.

---

## What's intentionally NOT in v0

| Item | Why skip |
|---|---|
| Affiliate revenue (Cuelinks for Zomato/EazyDiner) | Cuelinks campaigns are paused industry-wide |
| Restaurant menus / prices | Zomato has 15-year head start; we'd always be incomplete |
| Reservations system | Use deep links to Zomato/EazyDiner instead |
| Delivery integration | Swiggy/Zomato own this; staying out keeps us focused |
| Payments | Adds compliance + trust requirements |
| Full reviews (UGC) | Dilutes our trust-ranking moat |
| Explicit friends list | High friction, Instagram/WhatsApp already own social graph. Implicit graph from group decisions wins |
| TikTok ingestion | Banned in India since 2020 |
| Reddit ingestion | No strong Indian foodie community there |
| User taste profile / personalization | Needs feedback data we don't have yet (≥50 tags/user) |
| Collaborative filtering | Needs scale |
| Weather-aware boosts | Nice-to-have, not table stakes |
| Negation queries ("not chinese") | Edge case, low frequency |

---

## Master Timeline

```
─────────────────────────────────────────────────
WEEK 1: Data quality + Engine intelligence (A1 + A2)
        14 hours · $6 spend
─────────────────────────────────────────────────

─────────────────────────────────────────────────
WEEK 2: Conversational + Hardening (A3 + A4)
        14 hours · $0
─────────────────────────────────────────────────
        ↓
        Engine at 100% ✓

─────────────────────────────────────────────────
WEEK 3: Action Sheet (B1) + AI Concierge MVP (B2)
        10 hours · $0
─────────────────────────────────────────────────

─────────────────────────────────────────────────
WEEK 4: Group Decision Flow (B3)
        10 hours · $0
─────────────────────────────────────────────────

─────────────────────────────────────────────────
WEEKS 5-6: Insta Vibe Card (B4)
        10 hours · $0
─────────────────────────────────────────────────
        ↓
        v0 ready for soft launch (100 Mumbai testers)

─────────────────────────────────────────────────
WEEK 7+: Soft launch + observe
─────────────────────────────────────────────────

─────────────────────────────────────────────────
MONTH 2-3: POS-Finder connection + verified badge (C)
        15 hours · $0
─────────────────────────────────────────────────
```

---

## Cost & effort total

| Phase | Hours | $ Spend |
|---|---:|---:|
| Phase A — Engine 100% | 28h | ~$6 |
| Phase B — 4 user features | 30h | $0 |
| Phase C — POS connection (deferred) | 15h | $0 |
| Phase D — Analytics: events + superadmin dashboard | 25h | $0 |
| **Total v0** | **83h** | **~$6** |

---

## Strategic positioning (locked)

> **"We help Mumbai decide where to eat. Always free. No ads. Book anywhere you want."**

- Different mental model from Zomato — "ask vs browse"
- Rank by quality + community trust, not by who paid Google/Zomato most
- Discovery layer that sits ON TOP of existing booking infrastructure
- No reservation infra to build; redirect users to their preferred app or tap-to-call
- POS becomes the data quality moat in v0.5+

---

## Decision log

| Date | Decision | Why |
|---|---|---|
| 2026-05-28 | Tier-1/Tier-2 area split, 136 areas total | Coverage gap analysis surfaced thin areas (Borivali=1, BKC=2, Navi Mumbai=0) |
| 2026-05-28 | Drop OSM-only docs from active catalog | 2,024 docs with no review signal = unrecommendable noise |
| 2026-05-28 | Use Anthropic Haiku for all enrichment | Quality > Groq free tier; cost (~$42 total) acceptable |
| 2026-05-28 | Wave 3 schema additions (Indian context) | "Karaoke in Mira Bhayander → Tibs Frankie" failure proved generic vibe insufficient |
| 2026-05-29 | v3.1 parser: bar_required + has_meat_options + group "X friends" + area spelling | First user smoke test exposed 5 gaps |
| 2026-05-29 | v3.2 parser: ~60 dishes, ~20 cuisines, hookah, time windows, festivals, mood expansion, Hinglish-aware area | 50-query stress test on real Indian phrasing |
| 2026-05-29 | No Cuelinks affiliate wrapper | Cuelinks paused all Indian food platforms (Zomato/EazyDiner/Dineout/Swiggy) — structural, not temporary |
| 2026-05-29 | No explicit friends list in v0 | High friction, low ROI; group chat creates implicit social graph emergent from behavior |
| 2026-05-29 | POS-Finder connection deferred to v0.5 | First POS merchants signing up triggers the work; not v0 critical |
| 2026-05-29 | Engine to 100% BEFORE building 4 user features | Building features on a 75% engine = mid-tier product; same total work, dramatically better outcome to do engine first |
| 2026-05-30 | Add Phase D (events + superadmin insights) | Need demand-by-area/cuisine + per-restaurant traffic to answer "what's used", spot coverage gaps, and prove "Finder sent you N visitors" — the POS-conversion hook. Event-capture (D1) is pre-launch because behaviour can't be backfilled. |

---

## Acceptance bar at each phase

| Phase | How we know it's done |
|---|---|
| **A done** | Re-run 50-query test → ≥90% pass rate (up from 80%); cold-start trending visible; near-me reorders; open-now actually filters; phone coverage ≥95% |
| **B1 done** | Restaurant page renders 5-action menu; 95%+ pages have working Call button |
| **B2 done** | Multi-turn chat works: "South Indian for parents" → "cheaper" → "in Lower Parel" refines same query |
| **B3 done** | 4 friends with conflicting dietary (1 Jain + 2 non-veg + 1 vegan, ₹1200) join a group decision and get 3 picks satisfying ALL hard constraints |
| **B4 done** | Vibe card renders <1 sec; shareable via Web Share API; visually distinct from generic cards |
| **v0 launch ready** | All 4 features end-to-end; 100 Mumbai testers signed up; first group decision flow recorded externally |
| **v0.5 ready** | First POS merchant has verified badge + live menu rendering in Finder |

---

## Decisions to revisit when resuming

If picking up cold from a new chat:

1. **First thing:** Read this doc, then `v0-ranking-spec.md`
2. **Check the engine status:** What's the % v3 enrichment? Run `git log --oneline main..HEAD | head -20` to see latest commits
3. **Resume point:** Whatever Phase A item is unstarted — pick the next one
4. **If everything in Phase A is done:** Smoke-test with the 50-query set, then start Phase B
5. **If Phase A + B are done:** Soft launch readiness; Phase C planning starts
6. **Don't start a new agent for any of this work** — the items are inline-doable in a single Claude Code session

Track progress in TaskList (`#60` is reserved for PR; per-item tracking lives there).
