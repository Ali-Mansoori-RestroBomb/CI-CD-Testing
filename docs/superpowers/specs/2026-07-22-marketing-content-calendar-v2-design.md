# Marketing Content Calendar v2 + Live Weather Layer — Design

**Date:** 2026-07-22
**Status:** Approved (design), pending implementation plan
**Area:** `server/src/services/marketing*` + `server/src/controllers/marketing.controller.js` + `client/src/pages/owner/marketing/*` + `server/src/models/MarketingContentPlan.js`

## What & Why

The Marketing Kit's content calendar today generates 12 generic Instagram posts from only `restaurantName + city + dishNames + persona`. It reads none of the signals the product already owns. This upgrade makes the calendar **grounded in the venue's own data** (menu, most-loved dishes from reviews, active offers, festivals, own-momentum) and adds a lightweight **daily layer that reacts to today's weather** — so the marketing feels *alive* ("it's raining → push pakora + chai") without any dependency on the (currently paused) RestroFinder corpus or any paid API.

Everything here is **Node-side** (no Python brain — per the Marketing Kit architecture rule), **Hinglish** (per the existing caption-language rule in `marketingSocial.service.js`), and **free** (Open-Meteo needs no API key).

## Scope (locked in brainstorm)

**Part A — Smarter monthly generator** (enrich the existing `generateContentCalendar`):
1. **Menu** — dishes + categories + veg/nonveg + Today's Special (richer than today's flat `dishNames`).
2. **Most-loved dishes** — aggregated from `MarketingReview.dishes[]`, weighted by the `food` aspect; plus the venue's **top aspect** (food / ambience / service) to bias post types (ambience-strong → more vibe posts).
3. **Active offers** — from `Offer` (isActive + within `startAt`/`endAt`), turned into dedicated promo posts carrying the offer's label/value/code, **dated to the offer window**.
4. **Festivals / season** — a built-in curated India festival + season date table (no API), slotting festival posts on the right dates.
5. **Own-momentum** — dishes with rising `MarketingReview` + `MarketingScan` velocity over the last ~30 days vs. the prior period → "trending with *your* customers" posts.

**Part B — Weather layer + "Today's move" card**:
6. **Geocode** the restaurant once (reuse `Restaurant.location.coordinates` if present, else Open-Meteo geocoding from `city`/`pincode`), cached on `settings.marketing.geo`.
7. **Weather service** (Open-Meteo daily forecast, cached per restaurant/day) → a deterministic **weather→craving map** matched against the venue's own menu.
8. **"Today's move" card** on Marketing Home: assembles today's signals (weather + festival-today + own-momentum + the plan's due post) into: (a) the post to publish today, (b) a weather-fit Today's Special suggestion, (c) an optional WhatsApp nudge — all one-tap.

## Non-Goals (explicit — separate specs / future)

- **Competitor radar** (Google Places) — Spec 2 (needs a Google Maps API key).
- **Cricket match-day**, **Instagram-hashtag trends**, **RestroFinder area-trends** — later layers; they slot into the same generator inputs with no rework.
- **WiFi captive-portal footfall capture** — separate future feature.
- **Automatic weather-triggered WhatsApp sends** — v1 is on-dashboard **suggestion only**; the WhatsApp nudge is a one-tap prefill, never an auto-broadcast.
- **Festivals via a holidays API** — v1 uses a hand-curated built-in table; an API can replace it later behind the same interface.

## Architecture

All new server logic is Node, calling Claude Haiku through the existing `marketingLlm.js` (same path the current generator uses). No new deployable, no Python brain.

### Part A — monthly generator

**New:** `server/src/services/marketingContentInputs.js`
```
gatherContentInputs(restaurant) => Promise<{
  restaurantName, city, persona,
  menu: { dishes:[{name,category,veg}], categories:[string], todaysSpecial?:string },
  lovedDishes: [{ name, mentions }],          // from MarketingReview.dishes[], food-weighted, top ~10
  topAspect: 'food'|'ambience'|'service'|null, // most-selected aspect
  offers: [{ label, kind, valueText, code?, startAt?, endAt? }], // active Offers
  festivals: [{ name, date }],                 // upcoming festivals within the plan month
  momentum: [{ name, deltaPct }],              // rising dishes (30d vs prior 30d)
}>
```
- `lovedDishes`: aggregate `MarketingReview` where `aspects` includes `food`, count `dishes[].name` frequency, sort desc, take top ~10.
- `momentum`: compare `MarketingReview.dishes[].name` + `MarketingScan` counts for the last 30d vs the prior 30d; surface dishes with the largest positive delta (min sample guard so 1→2 isn't "trending").
- `offers`: `Offer.find({ restaurantId, isActive:true, startAt<=monthEnd, endAt>=monthStart })`.
- `festivals`: filter the built-in table (below) to the plan month.

**New:** `server/src/services/marketingFestivals.js` — a curated table of major India festivals with dates (multi-year, or month-day rules where fixed), plus a coarse season helper (`monthToSeason(month) => 'summer'|'monsoon'|'winter'|'pleasant'`). Pure data + functions, no API. Exposes `festivalsInMonth(yyyyMm)` and `seasonFor(date)`.

**Modified:** `server/src/services/marketingSocial.service.js`
- `buildCalendarPrompt` accepts the richer inputs and instructs a **target composition** (≈ 3 proven-winner · 2 offer · 2 momentum · 1–2 festival · rest vibe) and asks the model to tag each post with `kind ∈ {dish, offer, festival, momentum, vibe}` and, for offer/festival posts, a target `date` (YYYY-MM-DD) inside the plan month.
- `parseCalendar` reads the new `kind` + optional `date` fields (defaulting `kind:'dish'`, `date:null`), keeps the existing clamps, and preserves the strict Hinglish rule already added.
- `generateContentCalendar(restaurant)` now calls `gatherContentInputs(restaurant)` internally rather than taking a flat `dishNames` list (controller passes the restaurant).

**Modified:** `server/src/models/MarketingContentPlan.js` — `PostSchema` gains (all additive, optional): `kind` (enum `dish|offer|festival|momentum|vibe`, default `dish`), `date` (String 'YYYY-MM-DD', optional), `offerId` (ObjectId ref Offer, optional), `menuItemId` (ObjectId ref MenuItem, optional). Existing `week`/`dishName`/`caption`/`shotInstruction`/`hashtags`/`bestTime`/`posted` unchanged.

**Client:** `ContentPage.jsx` already renders a real month grid (built this session). It places posts by their `date` when present (offer/festival land on the exact day), else by `week` band as today. Post chips get a small `kind` tag (e.g. an amber dot for offers). No structural rewrite.

### Part B — weather layer + "Today's move"

**New:** `server/src/services/marketingWeather.service.js`
```
resolveGeo(restaurant) => { lat, lng } | null
  // uses Restaurant.location.coordinates ([lng,lat]) if present,
  // else Open-Meteo geocoding (https://geocoding-api.open-meteo.com) from city/pincode,
  // caches { lat, lng, resolvedAt } on Restaurant.settings.marketing.geo.

getTodayWeather(restaurant) => Promise<{ tempMax, tempMin, precipProb, code, band } | null>
  // Open-Meteo forecast (https://api.open-meteo.com/v1/forecast), cached per restaurant/day.
  // band ∈ 'hot' | 'rain' | 'cold' | 'pleasant' (derived from temp/precip/code).
  // Never throws — returns null on any failure (weather is a nice-to-have, not a blocker).

cravingCategoriesFor(band) => string[]   // deterministic band → craving/category hints
```
Weather→craving map (default, deterministic): `hot` (tempMax>32) → cold coffee / shakes / lassi / ice cream / cold; `rain` (precipProb high or rainy code) → pakora / chai / Maggi / soup / hot snacks; `cold` (tempMax<15) → soup / gravy / hot beverages; `pleasant` → bestsellers / today's special. Matched against the venue's own menu categories/dishes when building suggestions.

**New controller endpoint:** `GET /restaurants/:rid/marketing/today` (owner, `marketingKit` feature) → assembles today's signals and returns:
```
{
  weather: { band, tempMax, precipProb } | null,
  festivalToday: { name } | null,
  post: <the plan post due/best-fit today, re-ranked by weather/festival fit>,
  todaysSpecialSuggestion: { menuItemId, name, reason } | null,   // weather-fit menu dish
  whatsappNudge: { audience, draft } | null,                      // one-tap prefill, NOT auto-sent
}
```
Assembly is **deterministic** (pick + rank from existing data); a separate existing/opt-in "Regenerate for today" action may call the LLM on demand — no automatic per-day AI spend.

**Weather cache:** a tiny `MarketingWeatherCache` collection `{ restaurantId, date:'YYYY-MM-DD', payload, fetchedAt }` (unique on `restaurantId+date`) — or an equivalent short-TTL cache. One Open-Meteo call per restaurant per day.

**Client:** a `TodaysMoveCard` on `MarketingHomePage.jsx` (and/or top of `ContentPage.jsx`) that renders the `/marketing/today` payload: today's post with copy/posted controls, the Today's-Special suggestion (one-tap → sets the banner via the existing menu/special endpoint), and the optional WhatsApp nudge (one-tap → opens the existing broadcast composer prefilled). No emoji — inline SVG, per repo rule.

## Data flow

```
Monthly:  ContentPage "Regenerate" → generateContentCalendar(restaurant)
            → gatherContentInputs (menu+reviews+offers+festivals+momentum)
            → Claude Haiku → parseCalendar → MarketingContentPlan (kind+date tagged)

Daily:    MarketingHome → GET /marketing/today
            → getTodayWeather (Open-Meteo, cached) + festivalToday + momentum + plan-post
            → deterministic assembly → Today's move card
```

## Error handling

- Weather / geocode failures → `null`; the card degrades gracefully (no weather line, plan post still shown). Never blocks a page.
- No reviews / no offers / no coords → those inputs are simply empty; generator still produces a valid 12-post plan from menu + festivals.
- Open-Meteo is called server-side with a short timeout + per-day cache; a slow/expired response falls back to `null`, not an error.
- Momentum needs a minimum sample (e.g. ≥3 mentions in the recent window) before a dish is called "rising".

## Testing

**Server (node:test + mongodb-memory-server):**
- `marketingContentInputs` — loved-dishes aggregation (food-weighted, ordering), active-offer filter (in-window only), momentum delta (with the min-sample guard), festivals-in-month.
- `marketingFestivals` — a known date resolves in the right month; `seasonFor` mapping.
- `marketingWeather.service` — band derivation from mocked Open-Meteo payloads (hot/rain/cold/pleasant); geo fallback (coords present vs geocoded); never-throws on fetch failure (injected `fetch`).
- `marketingSocial` — `parseCalendar` reads `kind`/`date` and defaults them; generator prompt includes the new inputs (mocked LLM); Hinglish rule intact.
- `GET /marketing/today` controller — 403 for non-owner / wrong restaurant; happy path returns the assembled shape; degrades when weather is null.

**Client (vitest):**
- `TodaysMoveCard` renders weather line + today's post + special suggestion; hides weather gracefully when null.
- `ContentPage` places a dated (offer/festival) post on its exact day and tags its `kind`.

## Rollout / cost

- **No paid API, no key.** Open-Meteo (forecast + geocoding) is free and keyless; one cached call per restaurant per day.
- **AI cost unchanged** — monthly generation is the same single Haiku call it is today (just a richer prompt); the daily card is deterministic (LLM only on explicit "Regenerate for today").
- Additive schema only — no migration. Existing plans keep working (`kind` defaults to `dish`, `date` null → placed by `week` as today).
- Gated behind the existing `marketingKit` feature (marketing tier and every higher tier), so it lights up for exactly the audience the kit already serves.

## Future layers (slot into the same inputs, no rework)

- **Competitor radar** (Places) — Spec 2, a Home/Reviews card + Google Maps key.
- **Cricket match-day**, **IG-hashtag trends**, **RestroFinder area-trends** — each becomes one more field in `gatherContentInputs` / one more signal in `/marketing/today`.
- **Auto weather/festival WhatsApp sends** — promote the v1 one-tap nudge to an opt-in automation.
