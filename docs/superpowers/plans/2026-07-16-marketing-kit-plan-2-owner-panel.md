# Marketing Kit — Plan 2: Owner Panel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The marketing-tier owner's dashboard: Home (stats + Today's Special + upsell), Reviews (internal feed + Google reviews + assisted AI replies), Redeem screen, Marketing settings — plus the Places→FinderRestaurant refresh and real-review style anchors for the anti-spam layer.

**Architecture:** New owner routes `/:restaurantId/marketing/*` following `customer.routes.js` conventions (`requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature('marketingKit')`); a net-new `places.service.js` (Places API v1, injectable fetch) that upserts into `FinderRestaurant.sources.google` (single canonical Google store per spec); client pages in `client/src/pages/owner/marketing/` with a marketing-tier nav branch in `buildSidebarGroups`.

**Tech Stack:** same as Plan 1. Places API (New) `places.googleapis.com/v1/places/{placeId}` with `X-Goog-FieldMask`; env `GOOGLE_PLACES_API_KEY` (graceful 503 when unset).

**Spec:** `docs/superpowers/specs/2026-07-15-marketing-kit-design.md`. Executes on `feat/marketing-kit` (continues Plan 1).

## Global Constraints

Same as Plan 1 (ES modules, `{ error }` shape, inline SVG icons only, no origin push, `MONGOMS_ARCH=arm64`). Additional: never clobber existing FinderRestaurant fields — Places refresh sets ONLY `sources.google.*`; skip fetch when `sources.google.fetchedAt` < 24h old (freshness guard, spec §Google data strategy).

---

### Task 1: Places service + FinderRestaurant google reviews field + refresh endpoint

**Files:** Create `server/src/services/places.service.js`; Modify `server/src/models/FinderRestaurant.js` (add `sources.google.recentReviews[]` + `sources.google.name`); Test `server/src/services/places.service.test.js`.

**Interfaces:**
- `fetchPlaceDetails(placeId, deps = {})` → `{ rating, reviewCount, name, reviews: [{ author, rating, text, publishedAt }] } | null`. `deps.fetch` injectable; reads `GOOGLE_PLACES_API_KEY`; throws `err.status = 503` when key missing.
- `refreshGoogleData(restaurant, deps = {})` → `{ finderRestaurantId, rating, reviewCount, refreshed: boolean }`. Freshness guard 24h (`deps.now` injectable). Creates a minimal FinderRestaurant when none is linked (name, area default from restaurant address, `priceBand: 'mid'`, geo `[0,0]` placeholder if unknown — status `'hidden'` so the finder product never surfaces placeholder records), links `settings.marketing.finderRestaurantId`.
- `getGoogleSnapshot(restaurant)` → reads the linked FinderRestaurant's `sources.google` (rating, reviewCount, recentReviews, fetchedAt) or null.

Field mask: `displayName,rating,userRatingCount,reviews`. Reviews mapped from `reviews[].{authorAttribution.displayName, rating, text.text ?? originalText.text, publishTime}`.

Steps: failing tests (fake fetch: happy path, 503 no key, freshness-guard skip, create-and-link) → implement → green → commit.

### Task 2: Owner marketing routes + controller

**Files:** Create `server/src/controllers/marketing.controller.js`, `server/src/routes/marketing.routes.js`; Modify `server/src/app.js` (mount at `/api/v1/restaurants`), `server/src/models/Lead.js` (add `'upgrade_request'` to source enum); Test `server/src/controllers/marketing.controller.test.js` (memory-server + direct controller calls with mockReq/mockRes à la `expenses.controller.test.js`).

**Endpoints** (all `requireOwnerOrManager, requireActivePlan, requirePlanFeature('marketingKit')`):
- `GET /:restaurantId/marketing/stats` → `{ today: { scans, reviews, googleClicks }, week: {...same}, totals: { customers, optIns, vouchersIssued, vouchersRedeemed, followsClaimed }, google: { rating, reviewCount, fetchedAt } | null, todaySpecial }`
- `GET /:restaurantId/marketing/reviews?page=` → `{ reviews: [MarketingReview…], total, googleReviews: [...] }` (googleReviews from snapshot)
- `POST /:restaurantId/marketing/reviews/reply-draft` body `{ reviewText, rating?, authorName? }` → `{ replies: [hinglish, english] }` — Haiku via a `generateReplyDrafts` addition in `marketingReview.service.js` (same injectable-deps shape; owner-voice prompt: thank genuinely, address specifics, no offers/discount promises, 1-3 sentences). Budget-checked (`checkAndIncrementBudget`).
- `GET /:restaurantId/marketing/vouchers/:code` → voucher lookup (normalized via `normalizeShortCode`); `POST /:restaurantId/marketing/vouchers/:code/redeem` → atomic `findOneAndUpdate({ restaurantId, code, status:'active', expiresAt: { $gt: now } }, { status:'used', redeemedAt, redeemedBy })`; 404 unknown / 409 already-used-or-expired.
- `PATCH /:restaurantId/marketing/settings` — whitelisted keys of `settings.marketing` (googleReviewUrl, googlePlaceId, instagramHandle, followRewardEnabled, followRewardText, dailyGoogleTarget, reviewDailyCap).
- `PUT /:restaurantId/marketing/special` body `{ text }` (empty clears) → sets `todaySpecial { text, updatedAt }`.
- `POST /:restaurantId/marketing/google/refresh` → `refreshGoogleData` (503 when no key; 400 when no placeId).
- `POST /:restaurantId/marketing/upgrade-request` body `{ interest?, note? }` → `Lead.create({ restaurantName, phone, email, source: 'upgrade_request', referredBy: restaurantId, notes })` → `{ ok: true }`.

Customers page needs NO new endpoint — existing `/:restaurantId/customers` (+ `/export`) already serves the captured DB.

### Task 3: Style anchors in public review generation

**Files:** Modify `server/src/services/marketingReview.service.js` (optional `styleAnchors` in input → prompt gains "Here are examples of real reviews for places like this — match their natural style variety, do NOT copy phrases:"), `server/src/controllers/marketingPublic.controller.js` (generateReview pulls up to 6 `recentReviews` texts from the linked FinderRestaurant snapshot, passes as `styleAnchors`); extend service test.

### Task 4: Client — marketing API module, tier-slimmed nav, Home page

**Files:** Create `client/src/api/marketingKit.js`, `client/src/pages/owner/marketing/MarketingHomePage.jsx`; Modify `client/src/layouts/OwnerLayout.jsx` (MARKETING_NAV_GROUPS + branch in `buildSidebarGroups` when `restaurant?.plan?.tier === 'marketing'`), `client/src/App.jsx` (routes), `client/src/pages/owner/DashboardPage.jsx` (marketing tier → `<Navigate to="/marketing-kit" replace />`).

Marketing-tier nav (roles owner/manager unless noted): Home `/marketing-kit` · Reviews `/marketing-kit/reviews` · Customers `/customers` (existing page) · Redeem `/marketing-kit/redeem` (+cashier/supervisor) · Menu `/menu` (existing) · Settings `/marketing-kit/settings`.

Home = stat cards (today/week scans, reviews, Google rating), Today's Special inline editor (PUT special), Google connect status, and the **upsell surface**: "More from RestroBomb" card — QR ordering, POS + billing, KDS, inventory, AI insights, each one-line benefit; "Request upgrade" button → POST upgrade-request → success Alert. Inline SVG icons only.

### Task 5: Client — Reviews, Redeem, Settings pages

**Files:** Create `client/src/pages/owner/marketing/MarketingReviewsPage.jsx`, `RedeemPage.jsx`, `MarketingSettingsPage.jsx`; Modify `client/src/App.jsx`.

- Reviews: Google reviews section (from snapshot; Refresh button → google/refresh) + internal feed (aspects chips, dishes, variants/selected text, googleClicked badge). Each Google review row: "AI reply" → drafts modal (Hinglish/English) → "Copy & open Google" (clipboard + open googleReviewUrl-derived maps link or plain google.com/maps place link).
- Redeem: big code input (auto-uppercase, accepts `XXX-YYY`), lookup → shows rewardText/source/expiry → "Mark used" → success state. Phone-first layout.
- Settings: form for the whitelisted marketing settings + Save via PATCH; shows follow-reward toggle.

### Task 6: Build, verify live, sweep

Client build (`nvm use 22` if rollup arch issue), server marketing tests all green, dev-server walkthrough: marketing-tier login sees slimmed nav; stats reflect Plan 1 demo data; redeem QPQPH4/ERBB33 works; reply-draft generates; special edit shows on public menu page. Commit per task throughout.

## Deferred to Plan 3 / Phase 2
Superadmin wizard + QR PDFs + readiness (Plan 3); weekly WhatsApp report + low-star alerts (Plan 3); broadcasts/win-back/nudges/radar/points-thresholds/referral (Phase 2); GBP API one-click (v2).
