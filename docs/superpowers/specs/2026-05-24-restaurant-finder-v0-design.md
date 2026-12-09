# Restaurant Finder — v0 Design

**Date:** 2026-05-24
**Author:** Sahil + Claude
**Status:** Approved for implementation planning
**Source PRD:** `~/Downloads/Restrobomb_Restaurant_Finder_PRD.docx` (v1.0, 23 May 2026)
**Branch (to be created):** `feat/restaurant-finder-v0` off clean `main`

---

## 1. Scope

Ship **v0 only** from the source PRD. The full PRD covers F1–F23 across 4 phases; this spec covers exclusively:

- **Phase v0 features**: F1 Finder, F2 dual query, F3 input taxonomy, F4 occasion-conditioned factors (basic), F5 confidence states, F13 vibe cards, F14 vibe-tags, F15 self-interest feedback engine, F16 personal taste profile/score.
- **Languages**: English + Hinglish.
- **Geography**: Mumbai only. All other cities route to a "coming soon — request invite" waitlist.

Out of scope: F6 offers, F7-F8 multilingual core beyond English/Hinglish, F9 voice, F10 transliteration, F11 regional cuisine awareness, F12 cultural/dietary context, F17 food personality, F18 group consensus, F19 friend layer, F20 leaderboard, F21 ranking map, F22 friends' food map, F23 comparer.

These remain documented in the source PRD and will get their own phase-by-phase design docs.

## 2. Strategic context

- The Finder is the demand-side layer of Restrobomb's restaurant operating system. It earns nothing directly; it generates proprietary first-party behavioural data and creates demand-pull into the paid POS.
- "Earn, not buy" is a founding constraint: no pay-to-rank, ever.
- The author has prior survey validation that diners will contribute on good visits (per source PRD §6), so the citywide launch is treated as a real launch, not a 20-restaurant pilot.
- KPI targets (PRD §14) remain the watch metrics post-launch: ≥15% first-party feedback rate within 90 days, ≥20% share rate, majority-positive tag polarity, measurable confirmed returns, restaurants asking to be "on Restrobomb".

## 3. Architecture

### Service map (additions only)

```
finder-pwa/           NEW — Vite + React 18 + Tailwind + react-router + vite-plugin-pwa
                            Mobile-first installable PWA, mirrors customer-pwa stack.

server/               EXISTING — gains thin /finder/* HTTPS proxy to Sling.
                            No business logic added here.

sling-agentic-module/ EXISTING — gains:
  src/routes/finder.py             — REST endpoints
  src/services/finder/
    catalog.py                     — FinderRestaurant queries against Mongo
    scoring.py                     — deterministic ranker (no LLM)
    query_understanding.py         — Claude Haiku: raw query → structured
    explainer.py                   — Claude Haiku: structured → "why this one"
    feedback.py                    — Supabase writes for tags/shares/returns
    confidence.py                  — w-weight calculator (v0: returns 0)
  src/ingest/                      NEW workstream
    osm_fetch.py                   — Overpass POI base layer
    google_scrape.py               — open-source Google Maps scraper wrapper
    zomato_scrape.py               — open-source Zomato scraper
    swiggy_scrape.py               — open-source Swiggy scraper
    dedup.py                       — name+geo fuzzy match across 4 sources
    enrich_vibe.py                 — Gemini Flash vision+text → ambience/vibe/occasion
    refresh_scheduler.py           — cron-style refresh
  scripts/seed_mumbai_catalog.py   — one-shot citywide ingest runner
  src/models/finder.py             — Pydantic models for query, recommendation
  tests/test_finder_*.py           — unit + route tests

MongoDB               EXISTING — new collection: FinderRestaurant (separate from POS Restaurant)
                                  new collection: FinderWaitlist (lead capture)

Supabase              EXISTING — new tables: finder_users, finder_feedback_events,
                                 finder_restaurant_stats, finder_recommendation_log

Redis                 EXISTING — cache: filtered candidate lists, public-data fetches
```

### Request flow at runtime

```
finder-pwa  ──HTTPS──▶  Node gateway  ──HTTP──▶  Sling :8000
                                                   │
                                                   ├─ Claude Haiku  (query understanding)
                                                   ├─ Mongo         (candidate filter)
                                                   ├─ Redis         (cache check)
                                                   ├─ Supabase      (first-party signals + log)
                                                   └─ Claude Haiku  (explanation)
```

The Node gateway is a thin proxy for `/finder/*` — auth context + rate limit + forward. All scoring lives in Sling so it remains deterministic and auditable (PRD §8.6).

### LLM providers

| Use | Provider | Cost basis |
|---|---|---|
| Vibe enrichment (batch, 20k restaurants) | Google Gemini 2.5 Flash, free tier | $0 (~1M tokens/day quota, 4-5 day enrichment runtime) |
| Vibe enrichment fallback | Groq Llama 3.3 70B, free tier | $0 (if Gemini quota hits) |
| Runtime query understanding + "why this one" | Claude Haiku via existing Anthropic SDK in Sling | ~$15-50/mo at v0 scale |

The runtime experience uses Claude because Hinglish and natural explanations are load-bearing for the front-door feel; batch enrichment uses free tiers because quality margin doesn't justify spend at that volume.

## 4. Identity model

**Default: anonymous device identity.**

- On first visit, `finder-pwa` generates a UUID v4 and stores it in `localStorage` under `finder_device_id`.
- Every request to Sling carries `X-Finder-Device-Id` header.
- Supabase `finder_users` row is created lazily on the first feedback event.

**Optional upgrade: Google or Apple OAuth.**

- Login prompt appears **after the 1st successful tag**, never on first visit. Friction on the front door would compromise the feedback-rate KPI.
- On link: server merges device profile → user account, keyed by `(oauth_provider, oauth_sub)`. Device ID stays bound to the same user row so the score persists.
- Two providers: Google Sign-In (gsi/client) and Sign in with Apple (JS SDK).
- Phone/OTP from customer-pwa is intentionally NOT reused — different audience, different front-door pattern.

**Trade-off accepted:** If a user clears localStorage before linking, the profile is lost. Acceptable for v0; Phase 3 friend layer will encourage early linking.

## 5. Data model

### Mongo: `FinderRestaurant` (catalog)

```js
{
  _id, finderSlug,                    // stable URL/share slug
  name, area, subArea, city,          // "Bandra West", "mumbai"
  geo: { type: "Point", coordinates: [lng, lat] },
  cuisines: ["Asian", "Pan-Asian"],   // canonical
  priceBand: "mid",                   // value | mid | premium
  perHeadInr: 1200,                   // approximate
  dietary: ["veg", "non-veg"],        // facets
  attributes: {                       // for fit score
    ambience: ["cozy", "aesthetic"],
    dj: false, liveMusic: true, bar: true,
    outdoor: true, seatingType: "table",
    noiseLevel: "moderate",           // quiet | moderate | lively
    groupFriendly: true,
    _enrichment: {                    // provenance + confidence
      source: "gemini-flash-2.5-v1",
      confidence: 0.82,
      sampledReviewIds: [...],
      enrichedAt
    }
  },
  openHours: [...],                   // for open_now filter
  sources: {                          // per-source provenance
    osm:     { id, fetchedAt },
    google:  { placeId, fetchedAt, rating, reviewCount },
    zomato:  { url, fetchedAt, rating, reviewCount, facets: {...} },
    swiggy:  { url, fetchedAt, rating, reviewCount }
  },
  offers: [{ source, text, validUntil }],   // empty in v0; Phase 1 surfaces them
  posRestaurantId: null,              // FK if also a Restrobomb POS customer
  status: "active",                   // active | duplicate | flagged | hidden
  createdAt, updatedAt
}
```

**Indexes:** `{ geo: '2dsphere' }`, `{ city: 1, area: 1, priceBand: 1 }`, `{ cuisines: 1 }`, `{ finderSlug: 1 }`, `{ status: 1, updatedAt: -1 }`.

### Mongo: `FinderWaitlist`

```js
{
  _id, city, requestedAt,
  phone?, email?,
  deviceId, sourceQuery   // what they typed before discovering we don't cover their city
}
```

### Supabase tables (first-party only)

```sql
finder_users (
  id uuid primary key,
  device_id text unique,                -- anonymous identity
  oauth_provider text,                  -- 'google' | 'apple' | null
  oauth_sub text,                       -- provider's stable id
  language_pref text default 'en',
  taste_vector jsonb,                   -- v0: null; populated as tags accrue
  score int default 0,
  age_band text,                        -- null in v0; reserved for Phase 4 safety
  created_at timestamptz, updated_at timestamptz,
  unique(oauth_provider, oauth_sub)
);

finder_feedback_events (
  id bigserial primary key,
  user_id uuid references finder_users(id),
  restaurant_id text,                   -- finderSlug from Mongo
  occasion text,                        -- date | friends | family | solo | drinks | celebration
  type text,                            -- tag | share | return
  vibe_tag text,                        -- canonical: 'date_night_win', 'solo_sad_noodles', ...
  was_recommended boolean,              -- anti-gaming guard
  source_rec_id bigint,                 -- FK to recommendation_log
  weight numeric default 1,
  created_at timestamptz
);

finder_restaurant_stats (
  restaurant_id text,
  occasion text,
  first_party_quality numeric,
  confidence_w numeric default 0,       -- v0: 0 everywhere; rises as data accrues
  tag_distribution jsonb,
  return_rate numeric,
  share_rate numeric,
  updated_at timestamptz,
  primary key (restaurant_id, occasion)
);

finder_recommendation_log (
  id bigserial primary key,
  user_id uuid,
  query_struct jsonb,                   -- structured query from Claude
  language text,
  raw_query text,
  candidate_ids text[],
  chosen_id text, backup_ids text[],
  scores jsonb,
  confidence text,                      -- verified | community-light | public-only
  created_at timestamptz
);
```

**RLS:** row-level access by `device_id` header OR authenticated `oauth_sub`. Aggregates in `finder_restaurant_stats` are read-only public.

## 6. API surface (v0)

| Method | Path | Body / params | Returns |
|---|---|---|---|
| POST | `/finder/coverage/check` | `{ lat, lng }` or `{ cityHint }` | `{ city, isLive, message }` |
| POST | `/finder/waitlist` | `{ city, phone?, email?, sourceQuery? }` | `{ ok, position }` |
| POST | `/finder/recommend` | `{ rawQuery, context: { lat, lng, area?, groupSize? } }` + `X-Finder-Device-Id` | `{ pick, backups[2], why, confidence, query_struct, recId }` |
| POST | `/finder/feedback` | `{ recId?, restaurantId, occasion, type, vibeTag? }` | `{ ok, newScore }` |
| GET | `/finder/score` | (device or auth header) | `{ score, tagCount, shareCount, returnCount }` |
| POST | `/finder/auth/link` | `{ provider, idToken }` | `{ userId, score, linkedAt }` |
| GET | `/finder/restaurant/:slug` | — | full FinderRestaurant doc + aggregate stats |
| GET | `/finder/healthz` | — | service status |
| GET | `/finder/admin/ingest/status` | (admin only) | pipeline health, last refresh, doc counts |
| GET | `/finder/admin/kpi` | (admin only) | the 5 KPIs from PRD §14 |

Deferred to later phases: `/finder/leaderboard`, `/finder/compare`, `/finder/groups/*`, `/finder/map/*`.

## 7. Ranking algorithm (v0)

Deterministic Python in Sling. The LLM never computes a rank.

```python
# sling/services/finder/scoring.py — v0 thin slice

def score_candidates(query, candidates, user):
    for r in candidates:
        # 1. Fit score: occasion-conditioned attribute weights,
        #    discounted by LLM-enrichment confidence so noisy attrs don't dominate.
        fit = occasion_fit(r.attributes, query.occasion) * r.attributes._enrichment.confidence

        # 2. Quality score: w = 0 in v0, so public quality dominates.
        #    blended_public_quality = weighted mean across available sources,
        #    weights ∝ review_count of each source. If only one source has data,
        #    that source's score wins. Formula per source: rating_normalised × log(1 + review_count).
        public_q = blended_public_quality(r.sources)
        w = confidence_weight(r.stats, query.occasion)  # returns 0 in v0
        quality = w * r.stats.first_party_quality + (1 - w) * public_q

        # 3. Personalization: 0 in v0 (no taste vector yet)
        personal = 0

        # 4. Social: 0 in v0 (no friend graph yet)
        social = 0

        r.score = fit * quality * (1 + personal + social)
        r.confidence = "public-only"   # every restaurant in v0 carries this badge
    return sorted(candidates, key=lambda r: r.score, reverse=True)
```

### Occasion-conditioned fit weights (v0 hardcoded)

| Occasion | ambience | dj/music | bar | outdoor | quiet | group |
|---|---|---|---|---|---|---|
| date | 0.50 | 0.05 | 0.10 | 0.15 | 0.20 | 0.00 |
| drinks | 0.15 | 0.20 | 0.40 | 0.10 | 0.00 | 0.15 |
| friends | 0.25 | 0.20 | 0.15 | 0.10 | 0.00 | 0.30 |
| family | 0.30 | 0.00 | 0.00 | 0.10 | 0.20 | 0.40 |
| solo | 0.40 | 0.00 | 0.05 | 0.15 | 0.30 | 0.10 |
| celebration | 0.35 | 0.15 | 0.15 | 0.10 | 0.00 | 0.25 |

Weights are learnable in Phase 1+; v0 hardcoded reflects the survey signals from PRD §6.

### Filter precedence (hard, pass/fail)

`city == "mumbai"` → `dietary satisfies q.dietary` → `priceBand in q.budget` → `cuisine matches q.cuisine (if specified)` → `area within q.area OR geo within q.radius` → `open_now`.

`open_now` is computed server-side from `restaurant.openHours` + Sling's wall clock (Asia/Kolkata); it's not a field the client passes. If `openHours` is missing for a restaurant, default to "open" so we don't suppress a real candidate due to missing public data.

If a filter step zeros the candidate list, loosen one constraint at a time in this order: price band → cuisine → area radius. Stamp the resulting confidence as "low-match" in the response.

### Anti-gaming, v0

- Reject `was_recommended=false` feedback weight (set weight to 0.1× of real).
- Rate-limit per device: 5 tags/hour, 20 tags/day.
- Dedup tags per `(user_id, restaurant_id, occasion)` — only first counts at full weight.
- Defer heavier reputation weighting + coordinated-tagging detection to Phase 1.

## 8. PWA structure

Stack: Vite + React 18 + Tailwind + react-router + vite-plugin-pwa. Brand color `primary-600 = #ea580c` (consistent with customer-pwa per project memory).

```
finder-pwa/
  src/
    main.jsx, App.jsx, index.css
    routes/
      WelcomeRoute.jsx        — first-touch city detection + cinematic intro
      ComingSoonRoute.jsx     — non-Mumbai waitlist capture
      FinderRoute.jsx         — conversational intake → recommendation
      RestaurantRoute.jsx     — /r/:slug detail
      MeRoute.jsx             — score, badges, optional auth link
    components/
      finder/
        CinematicWelcome.jsx     — reuses pattern from customer-pwa CinematicWhoDiningView
        MoodGrid.jsx             — 2×3 emoji grid (cozy/lively/aesthetic/chill/romantic/classy)
        OccasionPicker.jsx       — chips: date/friends/family/solo/drinks/celebration
        BudgetSlider.jsx         — 3-band value/mid/premium
        AreaInput.jsx            — typeahead area + "use my location"
        IntakeChat.jsx           — orchestrates the agentic dialogue against /finder/recommend
        RecommendationCard.jsx   — pick + "why this one" + confidence pill
        BackupChips.jsx          — two backup picks with one-line reason each
        ConfidenceBadge.jsx      — verified | community-light | public-only
        VibeTagPrompt.jsx        — post-visit "tag this place"
        VibeCard.jsx             — shareable card (html2canvas → Web Share API)
      auth/
        LoginPrompt.jsx          — surfaces after first tag; Google + Apple buttons
        useFinderAuth.js         — device ID + optional OAuth link
      common/
        Header.jsx, Toast.jsx, OfflineNotice.jsx
    context/
      FinderSessionContext.jsx — query state, recommendation, score
    hooks/
      useDeviceId.js            — localStorage UUID
      useGeoCity.js             — geolocation → city name
      useFinderAPI.js           — fetch wrapper, adds X-Finder-Device-Id
      useScore.js               — fetches /finder/score, updates on feedback
    storage/
      finderStorage.js          — localStorage helpers
    pwa/
      manifest.json, sw.js (via vite-plugin-pwa)
  tailwind.config.js, vite.config.js, package.json
```

### User flow (the vertical slice)

```
First visit:
  / → WelcomeRoute
    → geolocation prompt → city = "mumbai"?
      yes → MoodGrid → OccasionPicker → BudgetSlider → AreaInput
            → POST /finder/recommend
            → RecommendationCard (pick + why) + BackupChips
            → user visits restaurant (out of app)
      no  → ComingSoonRoute → waitlist capture

Returning:
  / → MeRoute or FinderRoute (skip welcome if device_id exists)
  After visit: VibeTagPrompt (via share link or notification)
            → POST /finder/feedback
            → score +1, LoginPrompt surfaces on 1st successful tag
```

## 9. Ingestion pipeline

### Sources

- **OpenStreetMap via Overpass API** — free, no rate concerns, no ToS issue. Base POI layer for Mumbai restaurants (cuisine, address, sometimes hours). Patchy coverage (~5-8k Mumbai restaurants).
- **Google Maps** — open-source scraper (gosom/google-maps-scraper or Playwright DIY). Overlays rating + review_count + photo URLs.
- **Zomato** — open-source scraper (multiple GitHub options). Overlays rating + facets + per-restaurant review text.
- **Swiggy** — open-source scraper (Pranavkhade/Swiggy-scraper or similar). Overlays rating + cuisine refinement.

### Pipeline

```
OSM Overpass query (Mumbai bbox, amenity=restaurant)
  → ~5-8k base POIs into FinderRestaurant.sources.osm
Google scrape (per POI, by name+geo)
  → enrich with sources.google + photo URLs
Zomato scrape (per POI, by name+area)
  → enrich with sources.zomato + review text + facets
Swiggy scrape (per POI, by name+area)
  → enrich with sources.swiggy + cuisine refinement
dedup.py (name fuzzy-match + geo proximity)
  → merge duplicates, mark status='duplicate'
enrich_vibe.py (per active doc)
  → Gemini Flash: read reviews + photos
  → output attributes.ambience / noiseLevel / dj / bar / outdoor / groupFriendly
  → store confidence + sampled review ids in attributes._enrichment
```

### Cost + cadence

- Initial citywide ingest: $0 (self-hosted scrapers + free LLM tiers).
- Gemini Flash free tier ≈ 1M tokens/day ≈ ~5k restaurants/day enrichment → ~4-5 days to enrich 20k Mumbai restaurants.
- Refresh: weekly delta on top-volume restaurants (queried in last 7 days), monthly full refresh.
- If scrapers get IP-blocked: rotate user agents, throttle, fall back to residential proxies (paid; documented as a v0+ risk, not a v0 cost).

### Risks (acknowledged, accepted)

- Scrapers violate target sites' ToS. Public data, but unauthorized access. Low risk for quiet ingest, real risk if we become visibly competitive.
- Site layout changes break scrapers periodically; maintenance burden falls on us.
- LLM-derived vibe attributes will be noisier than hand-curation; some early recommendations will feel slightly off until first-party tags accumulate. Mitigated by confidence-weighting the fit score.
- Free LLM tier terms can change; provider-swap is one config change in `enrich_vibe.py`.

## 10. Error handling

Only at system boundaries; internal Sling↔Mongo↔Supabase calls trust the network.

| Boundary | Failure mode | Behavior |
|---|---|---|
| `/finder/recommend` Claude call fails | LLM timeout/quota | Rule-based query parser fallback (keyword regex); log `llm_fallback=true` |
| Mongo filter returns 0 candidates | over-narrow query | Loosen one constraint at a time (price → cuisine → area); confidence = "low-match" |
| All scrapers fail for a restaurant | site layout change | Skip that restaurant for current refresh; alert via `admin/ingest/status` |
| Supabase write fails on feedback | network blip | Queue in IndexedDB, retry on next session; user sees optimistic +1 score |
| Geolocation denied | privacy choice | Fall back to area typeahead; never block flow |
| Non-Mumbai user lands on `/finder` | out-of-area | Auto-redirect to ComingSoonRoute, city auto-filled |

## 11. Observability

- **Structured logs** from Sling via existing pipeline. One log line per `/recommend` call: `query_struct`, `candidate_count`, `pick_id`, `score`, `confidence`, `llm_provider`, `total_ms`.
- **KPI counters** (PRD §14) tracked in Supabase materialized views, refreshed nightly:
  - `feedback_rate_90d = tagged_visits / recommended_visits`
  - `share_rate_90d = shared_picks / total_picks`
  - `tag_polarity_ratio = positive_or_neutral_tags / all_tags`
  - `confirmed_returns_90d` — a "return" is a `feedback_event` with `type='return'`, self-reported by the user via a "been here again?" prompt in MeRoute or via a deep-link from a share. v0 does NOT auto-detect returns from geolocation (privacy + accuracy concerns); Phase 3+ may add opt-in geo confirmation.
  - `restaurant_demand_pull` (manual log from ops; count of restaurants asking about Restrobomb)
- **Admin route** `GET /finder/admin/kpi` returns these on demand, login-gated to root+admin roles.
- No new external observability tools — reuse Sling's existing log pipeline.

## 12. Testing

| Layer | Tool | Coverage |
|---|---|---|
| Sling unit | pytest | scoring math, occasion weights, confidence-label boundaries, anti-gaming (`was_recommended`), query parser fallback |
| Sling route | pytest + httpx | each `/finder/*` endpoint: happy path, missing device id, malformed query, 0-candidate loosen path |
| Ingest | pytest with fixtures | OSM parser, dedup, Gemini enrichment schema validation (API mocked) |
| PWA unit | vitest | hooks (useDeviceId, useGeoCity), FinderSessionContext reducers, vibe-tag canonicalization |
| PWA component | testing-library | RecommendationCard render, MoodGrid selection, LoginPrompt visibility |
| e2e | existing playwright in `e2e/` | full flow: welcome → intake → recommend → tag → score increment → returning-user warm path |

## 13. Build sequence (vertical slice → horizontal expansion)

### Week 1 — close the loop on 50 restaurants

- D1-2: branch + scaffold `finder-pwa/` shell (Vite, Tailwind, routes, PWA manifest)
- D1-2 (parallel): Sling `src/routes/finder.py` + `src/services/finder/` skeleton; `FinderRestaurant` Mongo model; Supabase tables created
- D3: ingestion against OSM Overpass for Bandra (~300 POIs) + open-source Google/Zomato scrapers wired; manual run produces 50 enriched docs in Mongo
- D4: Gemini Flash enrichment for those 50 (vibe attrs + confidence)
- D5: end-to-end vertical slice — welcome → intake → `/recommend` → real pick + 2 backups → vibe-tag → score updates. Demo over WiFi from the phone.

### Week 2 — citywide ingest + UX polish

- D6-8: scale ingestion across Mumbai (~20k), Gemini enrichment job runs in background
- D6-8 (parallel): "why this one" Claude explanations live; confidence badge; vibe card share via Web Share API; offline shell via service worker
- D9-10: Google + Apple OAuth link flow; coming-soon route + waitlist endpoint for non-Mumbai

### Week 3 — hardening

- D11-12: anti-gaming guards, dedup, rate limits; admin ingest status dashboard
- D13: load test, error budget review, KPI logging hooks for the 5 metrics
- D14-15: e2e tests, regression sweep, beta-flag toggle, soft launch to Bandra circle

## 14. Branch + PR strategy

1. Commit the 4 unrelated WIP files on `main` first as a single `chore(owner)` commit (uncommitted: `client/src/components/owner/BillManagementModal.jsx`, `client/src/pages/owner/OrdersPage.jsx`, `client/src/pages/owner/TablesPage.jsx`, untracked: `server/src/scripts/onboard-tea-heaven.js`). Diff + draft message reviewed with author before running.
2. Create `feat/restaurant-finder-v0` off the clean `main`.
3. This spec doc lives on `main` directly (matches existing `docs/superpowers/specs/` convention).
4. All Finder code lands on `feat/restaurant-finder-v0` in incremental commits matching the build plan.
5. One PR back to `main` at end of Week 3, gated by:
   - All tests passing
   - At least 50 real recommendations through the system internally
   - Spec section-by-section check
   - PRD §11 "earn not buy" commitment posted publicly somewhere

## 15. Open items (deferred, not blockers)

- Exact mood-tag wording in Gen Z voice for English and Hinglish (Phase 2 when more languages join).
- Final brand naming of the Finder (working title in PRD).
- Precise KPI threshold numbers locked in writing before public launch (PRD §16).
- Which third-party residential proxy provider to use if scrapers get blocked (not needed unless triggered).
- POS Restaurant ↔ FinderRestaurant linking strategy (best-effort name+geo match script; manual reconcile later).

## 16. Decisions log (this brainstorm)

| # | Decision | Why |
|---|---|---|
| 1 | Scope v0 only, not full PRD | PRD itself stages; v0 is the make-or-break per §15 |
| 2 | New `finder-pwa/` top-level | Matches `customer-pwa/`, `fleet-pwa/` convention; isolates from in-restaurant table session |
| 3 | Anonymous device ID + optional Google/Apple OAuth | Lowest front-door friction (KPI-critical) + cross-device persistence path |
| 4 | New `FinderRestaurant` Mongo collection, separate from POS Restaurant | Different schema needs, 99% of catalog ≠ POS customers |
| 5 | Citywide Mumbai catalog (20k+), not 20-restaurant pocket | Author's survey already validates demand-side; treating launch as real |
| 6 | Other cities → "coming soon, request invite" | Lead capture for Phase 1 expansion |
| 7 | $0 ingestion stack: OSM + open-source scrapers + Gemini Flash | Public data, free tools, acceptable ToS risk |
| 8 | Claude Haiku for runtime query understanding + explanation | Hinglish + natural feel matters at the front door; cost is small |
| 9 | Vertical slice build approach | Closes the feedback loop fastest; KPI measurable in Week 1 |
| 10 | Branch name `feat/restaurant-finder-v0` off clean `main` | Matches `feat/*` convention; isolates owner-side WIP first |
