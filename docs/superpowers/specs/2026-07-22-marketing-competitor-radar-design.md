# Marketing Competitor Radar (Google Places) — Design

**Date:** 2026-07-22
**Status:** Approved (design), pending build
**Area:** `server/src/services/places.service.js` + `server/src/controllers/marketing.controller.js` + `server/src/models/` + `client/src/pages/owner/marketing/`

## What & Why

Show a marketing-tier owner how they stack up against nearby restaurants on Google:
*"You 4.2★ (128) · nearby: Cafe X 4.6★, Y 4.5★ · ~22 more 5★ reviews to overtake Cafe X."*
A concrete, competitive "wow" that needs **no new API key** and **no RestroFinder** (which is paused) — it calls Google Places directly on the key the marketing kit already uses.

## Key & dependencies (already present)

- **`GOOGLE_PLACES_API_KEY`** — already used by `places.service.js` (Places API New) for the venue's own Google rating. Competitor radar reuses it. Degrades to `null` if unset (like weather).
- **`resolveGeo(restaurant)`** — from `marketingWeather.service.js` (this branch): venue lat/lng from stored coords → cache → Open-Meteo geocoder.
- **`getGoogleSnapshot(restaurant)`** — existing, for the venue's own rating/count.

## Scope

- Nearby competitor ratings/counts via Google Places **Nearby Search (New)**, field-masked to Basic data (cheap), **cached weekly**.
- A radar payload (you vs top-3 nearby + a "reviews-to-overtake" heuristic) behind a new endpoint.
- A `CompetitorRadarCard` on Marketing Home.

## Non-Goals

- No new API key. No per-request Places spend (weekly cache only). No writing into the (paused) finder record. No competitor *review-text* mining (Basic fields only). No auto-alerts on competitor changes (later).

## Architecture

### Server

**`places.service.js` — add:**
```
searchNearbyCompetitors(lat, lng, deps?) => Promise<Array<{ name, rating, count, priceLevel }> | null>
  // Places API (New): POST https://places.googleapis.com/v1/places:searchNearby
  // body: { includedTypes:['restaurant'], maxResultCount:20,
  //         locationRestriction:{ circle:{ center:{latitude,longitude}, radius:1500 } } }
  // headers: X-Goog-Api-Key, X-Goog-FieldMask:
  //   'places.displayName,places.rating,places.userRatingCount,places.priceLevel'
  // Returns [] on empty, null on missing key / any failure. Never throws.
  // deps.fetch injectable for tests.
```

**New model `MarketingCompetitorCache`** `{ restaurantId (unique), payload, fetchedAt }` — a 7-day freshness guard so Places is hit at most weekly per venue.

**New controller `competitorRadar`** (`GET /restaurants/:rid/marketing/competitors`, owner + `marketingKit` gate):
1. If a cache row < 7 days old exists → return it.
2. Else: `resolveGeo(restaurant)`; if no geo → return `{ available:false }`.
3. `searchNearbyCompetitors(lat,lng)`; own `{ rating, count }` from `getGoogleSnapshot`.
4. Build payload:
   - `you: { rating, count } | null`
   - `topNearby`: competitors with `count >= 20`, excluding the venue itself (name match), sorted by rating desc, top 3 → `[{ name, rating, count }]`.
   - `reviewsToOvertake`: for the lowest-rated competitor *above* `you.rating`, the extra 5★ reviews needed for your weighted average to exceed theirs — `ceil((theirRating*count - 5*... ) ...)` honest estimate, labelled "~"; `null` if you already lead or data is missing.
5. Upsert the cache; return `{ available:true, ...payload, fetchedAt }`.
- Self-contained; never touches the finder record. Budget-guarded (the weekly Places call).

**Route:** `router.get('/:restaurantId/marketing/competitors', ...gate, marketingController.competitorRadar);`

### Client

`CompetitorRadarCard.jsx` on `MarketingHomePage` (below Today's move): renders you vs top-3 nearby + the "~N more 5★ to overtake X" line. Hidden when `available:false` or no data. No emoji (inline SVG).

## Error handling

- No key / geo / Places failure → `available:false` (or `you`/`topNearby` empty) → card hidden. Never blocks the page.
- Venue self-match excluded by normalized name compare (best-effort).
- `reviewsToOvertake` guards divide-by-zero and negative results → `null`.

## Testing

- `places.service` — `searchNearbyCompetitors` parses a mocked `places:searchNearby` response; returns `null` on missing key and on fetch failure.
- `competitorRadar` controller — 403 non-owner; weekly-cache hit path (no Places call); happy path builds `topNearby` (self excluded, count filter) + `reviewsToOvertake` sign/guard; degrades to `available:false` when geo missing.
- Client `CompetitorRadarCard` — renders you/top-3/overtake line; hidden when `available:false`.

## Cost / ToS

- Field-masked Basic Nearby Search + a **weekly** cache ≈ ~52 calls/venue/year — pennies. Weekly refresh respects Places content-freshness expectations. Budget guard prevents runaway.
