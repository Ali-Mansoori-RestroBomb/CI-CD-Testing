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

**Total to v0 launch:** ~58h work + ~$6 Anthropic/Apify spend.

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
| **Total v0** | **58h** | **~$6** |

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
