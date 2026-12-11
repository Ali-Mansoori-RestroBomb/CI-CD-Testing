# Marketing Kit — Design

**Date:** 2026-07-15
**Status:** Approved design, pending implementation plan

## What & Why

A ₹1200–1500/year entry-tier pack for restaurants that don't need (or won't yet buy) the POS. It puts RestroBomb QRs on every table of a restaurant we otherwise couldn't enter — every table tent is a future upsell surface. Positioning: "your restaurant's marketing engine" — Google reviews, Instagram growth, customer database, and WhatsApp re-engagement, plus physical goodies.

**Physical kit (offline ops):** acrylic T-stand with the review QR + 350 GSM triangle table-tent with the menu QR. The system's job ends at generating print-ready QR PDFs; production/shipping is manual.

**Pricing/tiering:** new lowest plan tier `marketing` (₹1200–1500/yr). All Marketing Kit features are also bundled into starter (₹6500/yr) and growth+ (₹20k/yr) via the plan-feature matrix.

## Scope (locked in brainstorm)

Customer side:
1. **AI Google-review engine** — scan T-stand QR → pick what they loved (Ambience/Food/Service, multi) → if Food, pick dishes → AI generates Hinglish/English review → copy & post to Google (customer posts from their own account — the only compliant mechanism).
2. **QR menu** — browse-only menu page (triangle QR), with Today's Special banner.
3. **Instagram follow → instant one-time reward voucher.**
4. **Loyalty points** — earn per scan-visit, threshold → voucher codes; staff redeem screen.
5. **Referral rewards** — share link; friend's first scan credits both.
6. **Customer capture** — name + phone + WhatsApp opt-in on every flow.

Owner side:
7. **AI Google-review replies** — v1 assisted (draft → copy & open Google), v2 true one-click via Google Business Profile API.
8. **Weekly WhatsApp report** — scans, reviews generated vs posted, rating trend, competitor radar, new customers, vouchers; instant low-star alert.
9. **Customer database** — list + visits + opt-in + CSV export.
10. **Today's Special banner** — one-liner shown on the menu page.
11. **WhatsApp offer broadcasts** — AI-written, audience filters (all / regulars = 3+ scan-visits / lapsed = no scan in 30 days), opt-in only, capped + throttled.
12. **Auto win-back** — 30-day-lapsed customer → automatic "we miss you" WhatsApp + voucher.
13. **AI campaign nudges** — weekly suggestion from scan/review patterns + festival calendar → one tap pre-fills a broadcast.
14. **Competitor rating radar** — "You: 4.2★, top 3 near you: 4.5★, ~35 more 5★ reviews to overtake X."

Explicitly rejected during brainstorm: standalone micro-product, single hub page (two separate QR landing pages chosen), "post later via WhatsApp", mini-website/link-in-bio, festival poster pack, birthday automation, milestone certificates, private feedback channel.

## Architecture (Approach A — ride the existing apps)

- **Customer flows** = new lazy-loaded route trees in `customer-pwa`: `/rev/:restaurantId` (review engine + rewards) and `/menu/:restaurantId` (browse-only menu). Reuse PWA menu components minus cart, `orderStorage`-style localStorage identity, `api.js` → `/api/v1/public/marketing/*`.
- **Owner side** = existing `client` dashboard with tier-aware navigation. A `marketing`-tier owner sees only: Home · Reviews · Customers · Campaigns · Menu · Redeem · Settings.
- **Server** = new route files: `marketingPublic.routes.js` (unauthenticated) + `marketing.routes.js` (owner, `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature('marketingKit')`).
- **AI** = Node → Claude Haiku directly (existing `CLAUDE_API_KEY` pattern used by mood/digest). The Python brain is NOT involved — no new dependency on the cheapest, highest-volume tier.
- **WhatsApp** = existing in-process Baileys service (report, alerts, broadcasts, win-back).
- **Loyalty** = existing `LoyaltyTransaction` ledger + `Customer` model; new `Voucher` model for redemption.
- **No new deployables.** Upgrade to any higher tier is a plan-tier flip; nothing migrates.

## Plan tier & gating

- Add `'marketing'` to `Restaurant.plan.tier` enum (below `starter`).
- New plan-feature key `marketingKit` in `config/plans.js`: `true` for `marketing` and every higher tier. The `marketing` tier gets ONLY this key — no POS, tables, KDS, orders, inventory, aggregators, brain, delivery.
- Client: nav + route guards keyed off the feature matrix (`getPlanFeatures`) so a marketing owner never sees POS surfaces. `featureOverrides` continues to work for exceptions.

## Onboarding — superadmin "Create Marketing Kit" wizard

A dedicated flow in the superadmin dashboard (`pages/superadmin/`), so a kit can be provisioned end-to-end from the UI with no scripts:

1. **Create** — restaurant name, segment, area/address, owner name + email + phone → creates the restaurant on `marketing` tier with `plan.isActive` + `currentPeriodEndsAt` (+1 year), generates owner credentials, sends the existing credentials email.
2. **Google link** — search/paste the Place ID or Google Maps URL → resolves + stores `googleReviewUrl`/`googlePlaceId` in `settings.marketing`, links/creates the `FinderRestaurant` record (first Places upsert happens here).
3. **Instagram** — handle stored in `settings.marketing`.
4. **Menu seeding** — existing menu editor / photo-onboarding flow (can be completed later; review flow's dish picker and menu page need it before the physical kit ships).
5. **WhatsApp pairing** — existing Baileys QR pairing for the owner's number (skippable, needed before weekly report/alerts).
6. **Print assets** — one click downloads the two print-ready QR PDFs (review QR → T-stand, menu QR → triangle tent) → sent to the print vendor.

The wizard shows a per-restaurant **readiness checklist** (menu seeded · Google linked · Instagram set · WhatsApp paired · QRs generated) so ops can see what's blocking a kit from shipping. Superadmin restaurant list gets a `marketing` tier filter. Renewal = existing plan-extension flow.

Superadmin endpoints: `POST /superadmin/marketing-kits` (create), `GET /superadmin/marketing-kits/:rid/readiness`, `GET /superadmin/marketing-kits/:rid/qr-pdfs`, plus reuse of existing restaurant/plan/menu endpoints.

## Customer flow detail

### Review engine — `/rev/:restaurantId`
1. Name + phone (pre-filled from localStorage) + WhatsApp opt-in checkbox.
2. Chips: Ambience / Food / Service (multi-select). Food → searchable dish picker from the seeded menu.
3. Optional one-line "anything else?" free text.
4. AI generates **2 variants** (Hinglish-heavy + English-leaning); customer can edit ("add one line of your own" nudge).
5. **Copy & Post on Google** — clipboard copy + deep link to the Google review URL.
6. Thank-you screen → Instagram follow card + rewards.

Every submission stored as `MarketingReview` regardless of Google posting. If the restaurant's **daily Google target** is already met, step 5 is skipped for the rest of the day: review stored internally, customer flows straight to Instagram follow + rewards (velocity smoothing).

### Menu page — `/menu/:restaurantId`
Read-only menu (PWA components, no cart), Today's Special banner on top, footer links to Rate Us and Follow (separate pages, but no dead ends).

### Follow / points / vouchers / referral
- **Follow**: deep link to the Instagram profile → return → "I followed" claim → one instant reward voucher per phone per restaurant (reward text owner-configurable). Honor-based claim (Instagram provides no follow-verification API).
- **Points**: each scan-visit earns points, max 1 earn/day/phone/restaurant, written to `LoyaltyTransaction`. Threshold reached → auto-issue `points` voucher.
- **Vouchers**: 6-char human-typable code (Crockford-style alphabet, matching the pairing-code pattern), `source ∈ {follow, points, winback, referral}`, expiry, `status ∈ {active, used, expired}`. Redeemed via owner dashboard Redeem screen (enter/scan → show reward → mark used; atomic conditional update).
- **Referral**: rewards page share link `/rev/:rid?ref=<code>`; a friend's first-ever scan at that restaurant credits points to both.

**Compliance rule (non-negotiable):** the Google option is offered to every reviewer (no gating), and rewards attach to the visit/scan/follow — never to posting a Google review.

## Anti-spam layer (Google review survival)

The #1 operational threat is Google's review filter. Defenses:

1. **Variance engine** — every generation gets randomized seeds: tone, length (bias short — most real reviews are 1–2 lines), structure, Hinglish ratio, emoji-or-none. Prompt receives openings of the last ~30 generated reviews for that restaurant as negative examples.
2. **Real-style anchors from RestroFinder** — feed 5–10 real reviews (same cuisine/area) from the RestroFinder corpus as few-shot style examples so output matches the natural local review distribution.
3. **Similarity gate** — trigram-similarity check against the restaurant's recent generations before variants are shown; too similar → regenerate server-side.
4. **No SEO stuffing** — dish names woven naturally; "best X in <area>" phrasing avoided (it is precisely the reviewer-spam pattern Google hunts).
5. **Velocity smoothing** — owner-configurable `dailyGoogleTarget` (default 5–8/day, scaled to venue size). Past target → Google step skipped, Instagram pushed instead.
6. **Human-edit nudge** — encourage a personal line before copy.
7. **Filter-detection loop** — track public Google review count (RestroFinder pipeline / Places API) vs our generation count; count flatlining while generations continue → superadmin alert to retune.

Known limitation: reviews from brand-new/no-history Google accounts get filtered by reviewer-trust weighting regardless; measures above keep filtering at background-noise level and protect the listing itself.

Same philosophy on WhatsApp: broadcasts opt-in only, monthly cap per restaurant, daily send ceiling, randomized 20–60s inter-message delays — protects the owner's number (and ours).

## Google data strategy (three layers)

1. **RestroFinder corpus (canonical store)** — the single source Marketing Kit reads from: real-review style anchors, competitor radar (nearby ratings/counts), historical review-count tracking for filter detection.
2. **Places API (freshness writer)** — when the dashboard/weekly report needs current data (or coverage is missing), fetch rating, review count, and 5 most recent reviews from Places and **upsert them into the restaurant's RestroFinder record** (field-level, no-clobber — same surgical pattern as the finder backfills). Marketing Kit then reads from RestroFinder as usual; no separate Google cache. Freshness guard: skip the fetch if the finder record was updated within 24h. Side benefit: every Marketing Kit customer keeps their RestroFinder data fresh.
3. **GBP API (v2, post-approval)** — per-owner Google OAuth; full own-review feed, true one-click reply posting, and later Google Posts (e.g., auto-publishing Today's Special). Requires one-time Google API access application (days–weeks) — never a launch dependency.

## Owner dashboard detail

- **Home**: scans (today/week), reviews generated, Google rating + count trend, follows claimed, customers captured, vouchers issued/redeemed, competitor radar card.
- **Reviews**: internal `MarketingReview` feed + recent Google reviews (Places/RestroFinder v1; GBP API v2). AI Reply button: v1 draft → "Copy & open Google"; v2 same button posts via connected Google account.
- **Customers**: captured DB — name, phone, visits, last seen, points, opt-in — CSV export.
- **Campaigns**: broadcast composer (audience filter → AI Hinglish draft → preview → send), campaign-nudge card (weekly), win-back toggle + offer text.
- **Menu**: existing menu editor + Today's Special one-liner.
- **Redeem**: voucher code entry/scan → mark used. Phone-first UI.
- **Settings**: Google review link/Place ID, Instagram handle, reward configs, WhatsApp connection, daily Google target, broadcast caps.

**Upsell surface (gradual upgrade path):** the marketing owner uses the SAME dashboard app as full customers — locked capabilities aren't invisible, they're teased. A compact "More from RestroBomb" section (and/or a few locked nav entries with a lock icon — inline SVG, no emoji) shows QR ordering, POS + billing, KDS, inventory, AI insights, each with a one-line benefit and a "Request upgrade" action that creates a lead for the sales/superadmin side (reuses the `Lead` model). Contextual nudges where they're natural (e.g., Customers page: "These 340 customers could be ordering from your QR menu — see Growth"). No hard-sell modals; the panel itself is the demo.

**Weekly WhatsApp report** (Mon morning cron, rides digest pattern): scans, reviews generated vs posted, rating trend, competitor radar line, new customers, vouchers redeemed, one nudge. **Instant alert** on new low-star Google review (detected on refresh polls).

## Data model

- **`MarketingReview`** (new): restaurantId, customerId?, name, phone, aspects[] (`ambience|food|service`), dishes[] ({menuItemId, name}), freeText, variants[], selectedText, googleOffered (bool), googleClicked (bool), createdAt. (Existing `Review` requires unique orderId — not reusable here.)
- **`MarketingScan`** (new): restaurantId, phone/customerId, surface (`review|menu`), ref?, createdAt. Drives stats, points-earn (1/day), win-back timing.
- **`Voucher`** (new): restaurantId, code (unique per restaurant), phone, customerId?, source, rewardText, status, expiresAt, redeemedAt, redeemedBy.
- **`Customer`** (extend): whatsappOptIn + optInAt, marketing counters (scanCount, lastScanAt, referralCode, referredBy).
- **`Restaurant.settings.marketing`** (new subdoc): googleReviewUrl, googlePlaceId, instagramHandle, followRewardText, pointsPerVisit, voucherThreshold, voucherRewardText, dailyGoogleTarget, winback {enabled, days, offerText}, broadcastMonthlyCap, todaySpecial {text, updatedAt}.
- Points ride **`LoyaltyTransaction`** unchanged (manual-earn shape, note tagging source).
- Google data lives in the **`FinderRestaurant`** record (rating, reviewCount, recent reviews, fetchedAt) — Places API refreshes upsert there; no separate snapshot/cache model. `Restaurant.settings.marketing.finderRestaurantId` links the two.

## API surface

Public (`/api/v1/public/marketing/:restaurantId/…`, rate-limited):
- `GET /menu` — menu + special banner
- `POST /scan` — record scan, earn points, resolve referral
- `POST /review/generate` — AI variants (per-IP ~5/hr, per-restaurant ~200 generations/day)
- `POST /review/submit` — store MarketingReview, mark googleClicked
- `POST /follow/claim` — instant reward voucher (once per phone)
- `GET /rewards` — points balance + vouchers for a phone

Owner (`/api/v1/restaurants/:rid/marketing/…`, `requirePlanFeature('marketingKit')`):
- `GET /stats` · `GET /reviews` (internal + Google) · `POST /reviews/reply-draft` (AI)
- `GET /customers` (+ `?export=csv`)
- `POST /broadcasts` · `GET /broadcasts` · `GET /nudge`
- `POST /vouchers/:code/redeem` · `GET /vouchers`
- `PATCH /settings` (marketing subdoc) · `PUT /special`
- `POST /google/refresh` (on-demand Places fetch → upsert into the linked FinderRestaurant record)

Superadmin: see the "Create Marketing Kit" wizard section (create / readiness / qr-pdfs endpoints).

## Cost & abuse envelope

- Haiku generation: worst case ~200 reviews/day/restaurant ≈ under ₹1/day — unit economics hold at ₹1200/yr.
- Public endpoints: per-IP rate limits + per-restaurant daily caps; generation cap independent of Google target (internal reviews keep working after target met).
- Places API: cached 24h, on-demand refresh owner-triggered + weekly cron only.
- WhatsApp: opt-in only, caps + jittered throttling (number-ban protection).

## Phasing

**Phase 1 — sellable kit at launch:**
tier + gating + superadmin Create-Marketing-Kit wizard (incl. print QR PDFs + readiness checklist) · review engine with full anti-spam layer · menu page + Today's Special · Instagram follow instant reward · customer capture + Customers page · assisted AI replies (copy & open) · weekly WhatsApp report + low-star alerts · voucher model + Redeem screen · Places refresh + RestroFinder style anchors.

**Phase 2 — fast follow:**
points thresholds + referral rewards · broadcasts + auto win-back + AI campaign nudges (needs an accumulated opt-in DB anyway) · competitor radar card · GBP API application → owner Google OAuth → one-click replies · filter-detection loop automation · (later) Google Posts auto-sync of Today's Special.

## Risks / open items

- **GBP API approval** is on Google's timeline — v1 never depends on it.
- **Instagram follow is honor-based** — no API to verify; acceptable at this price point (one voucher per phone caps abuse).
- **RestroFinder coverage** is Mumbai-belt today — outside it, the Places refresh creates/fills the FinderRestaurant record on first fetch (growing finder coverage as a side effect).
- **WhatsApp number bans** (Baileys, unofficial) — throttling + caps mitigate; the weekly report and broadcasts share this risk with the already-shipped e-bill/Pulse features.
- **Google filter behavior shifts** — filter-detection loop exists precisely to catch this early.
- **Exact price (₹1200 vs ₹1500)** — business decision, does not affect design.
