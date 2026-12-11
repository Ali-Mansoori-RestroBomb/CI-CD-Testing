# Review Loyalty Points + AI-Drafted Reviews + Google Funnel — Design Spec

**Date:** 2026-06-26 · `[global]` owner feature (gated on `loyaltyProgram`, Growth+). Builds on the **existing loyalty program** (`loyalty.service.js`, `LoyaltyTransaction`, `Customer.loyaltyPoints`, `settings.loyalty.*`).

## Summary

Reward customers with **loyalty points for leaving a review**, let the **Brain draft the review text** for them (stars + chips + a few rough/Hinglish words → a polished review), and offer a **one-tap "post to Google too"** funnel. Reviews come from two entry points — a new **standalone review QR** (not tied to an order) and the **existing after-order review** — and both earn points, draft via AI, and offer the Google funnel.

This is a **new earn source plugged into the loyalty program that already exists.** Redemption is unchanged — points earned from reviews spend exactly like points earned from orders (staff-applied discount at settle). We are not building loyalty, balances, or redemption here.

### Locked decisions

1. **Reviews live internally**; the Google post is a **deep-link funnel** layered on top. Points attach to the **internal** review only — **never conditioned on the Google post** (sidesteps Google's no-incentivized-reviews policy).
2. **No Google API.** There is no API to post a review to Google (by design). The funnel = the Brain drafts text → customer taps **copy** → we deep-link them to Google's review form → they paste & post themselves. No Google key, OAuth, or billing in this MVP.
3. **AI input = stars + quick chips + a few words** (any of them optional) → Brain expands into a natural review, **Hinglish-aware** (reuse the Finder concierge's Hinglish detection/register).
4. **Standalone review QR** (open to any walk-in, like Google) **plus** the existing after-order review flow.
5. **Identity = phone, no OTP.** Points sit **pending until the owner approves the review** (reviews already have `pending → approved`), then credit. **Cap: one rewarded review per phone per restaurant per 7 days.**
6. **Flat points per review**, owner-configured (`settings.loyalty.reviewPoints`).
7. **Google link** = owner pastes their Google review URL once in settings.

### Phase 2 (noted, NOT built here)

- **Google Business Profile review inbox + AI replies** — pull the restaurant's Google reviews *into* RestroBomb (owner sees Google + internal reviews in one place) and let the Brain draft owner replies (the existing `review_responder` already drafts replies). Requires per-restaurant Google OAuth + Google's allowlisting (the Business Profile API is gated/quota-limited). Meaningful build; deferred.
- Customer-PWA self-redeem of points (already Phase 2 in the loyalty spec).
- Voice-note → transcription input for drafting.
- Verifying the Google post actually happened (not possible programmatically — best is self-attestation, which is why points ride the internal review).

---

## A. Data model

### A1. `Review` (extend `server/src/models/Review.js`)

Today every review **requires** a unique `orderId` and is **dish-centric**. Standalone QR reviews have neither an order nor dishes. Changes:

- `orderId` → **optional** (`required: false`, drop the inline `unique: true`). Replace with a **partial-unique index** so order-tied reviews stay one-per-order, but standalone reviews (no `orderId`) don't collide:
  ```js
  ReviewSchema.index(
    { orderId: 1 },
    { unique: true, partialFilterExpression: { orderId: { $exists: true } } }
  );
  ```
- `source: { type: String, enum: ['order', 'qr'], default: 'order' }`.
- `overallRating: { type: Number, min: 1, max: 5 }` — the headline rating for standalone reviews (dish-less). Order reviews keep `dishRatings[]`; `overallRating` is optional there (may be derived from the dish average for display).
- `tags: [String]` — the quick chips the customer tapped (e.g. `['tasty','fast-service','great-ambience']`).
- `comment: { type: String, maxlength: 500 }` — the review body (the AI draft or the customer's own text). (Dish-level `comment` fields are unchanged.)
- `draftedByAI: { type: Boolean, default: false }` — analytics: was the body AI-drafted.
- `loyalty: { eligible: Boolean, awarded: Boolean, points: Number, customerId: ObjectId, awardedAt: Date }` — points bookkeeping for this review (see §C). `eligible` is computed at submit (passes the 7-day cap), `awarded` flips true when credited on approval.
- `googleShareClickedAt: { type: Date }` — analytics: did they tap "post to Google".

### A2. `Restaurant.settings.loyalty` (extend the existing block, `Restaurant.js:209`)

Add one field to the existing `loyalty` sub-doc:
```js
loyalty: {
  enabled, earnPointsPer100, redeemValuePerPoint, minRedeemPoints,  // existing
  reviewPoints: { type: Number, default: 0 },   // flat points per approved review (0 = off)
}
```

### A3. `Restaurant.settings.reviews` (NEW small block)

```js
reviews: {
  qrEnabled:       { type: Boolean, default: false },  // standalone review QR live
  googleReviewUrl: { type: String, default: '' },      // owner-pasted Google review link
}
```
The standalone review URL itself encodes only the public `restaurantId` (like other `/public` flows) — no token. Abuse is handled by the phone cap + owner approval (§C), not by URL secrecy.

### A4. `LoyaltyTransaction` (extend `server/src/models/LoyaltyTransaction.js`)

Add a `reviewId` ref so a review-earn is idempotent and the 7-day cap is queryable:
```js
reviewId: { type: Schema.Types.ObjectId, ref: 'Review' },
```
Add a **partial-unique** index (mirrors the orderId/sessionId pattern — never double-credit one review):
```js
LoyaltyTransactionSchema.index(
  { restaurantId: 1, reviewId: 1, type: 1 },
  { unique: true, partialFilterExpression: { reviewId: { $exists: true }, type: 'earn' } }
);
```
The `type` enum stays `earn | redeem | adjust` — a review credit is an `earn` with a `reviewId` (and no `orderId`/`sessionId`).

---

## B. AI review drafting (Brain + Node proxy, customer-facing)

A new **public, unauthenticated, rate-limited** draft endpoint — distinct from the existing owner-gated `/brain/*` routes and from `review_responder` (which drafts *owner replies*).

### B1. Brain orchestrator — `sling-agentic-module/src/orchestrator/review_drafter.py`

`draft_review(restaurant_id, overall_rating, tags=[], words='', dish_names=[], lang='auto') -> { draft, lang }`:
- Builds a prompt: write a short (~35–55 word), natural, first-person customer review reflecting `overall_rating`, weaving in `tags` and the customer's rough `words`; optionally name a dish from `dish_names`. Honest to the rating (a 2★ draft is mild-negative, not glowing).
- **Hinglish-aware:** reuse `_looks_hinglish` / the Finder concierge register (`services/finder/concierge_llm.py`). If `words` looks Hinglish (or `lang='hinglish'`), reply in natural Mumbai Hinglish; else clean English. Echo the chosen `lang` back so the PWA can label it.
- Anti-abuse / quality: never fabricate specifics the customer didn't imply; keep it human and short. Falls back to a simple template assembled from rating + tags if the LLM is unavailable.
- Routes through the LLM provider abstraction + cost tracker (do **not** call `AsyncAnthropic` directly — see memory `project_brain_llm_bypass_cost`).

### B2. Brain route — `sling-agentic-module/src/routes/review.py`

Add `POST /brain/review-draft` taking `{ restaurant_id, overall_rating, tags, words, dish_names, lang }` → `review_drafter.draft_review(...)`.

### B3. Node public proxy — `POST /api/v1/public/reviews/draft`

In `public.controller.js` (new `draftReview` handler) + the public router:
- Body: `{ restaurantId, overallRating, tags, words, lang }`. Optionally fetch a few `dish_names` if an `orderId` is supplied (order-tied flow).
- **Verify the restaurant has `loyaltyProgram`** (so we don't draft for non-customers/abuse) and that `settings.reviews.qrEnabled` or an order context exists.
- **Rate-limit** per IP (reuse the existing public rate-limiter; tighter bucket, e.g. 10/min/IP).
- Proxy via `brainClient.post('/brain/review-draft', ...)`. On brain failure (`null`), return `503` and the PWA falls back to plain typing.

---

## C. Earn — credit points for an approved review

### C1. Service — extend `server/src/services/loyalty.service.js`

New `creditReviewPoints({ restaurant, review, customer, performedBy })`:
- No-op unless `enabled(restaurant)` (existing helper: `settings.loyalty.enabled` + `loyaltyProgram` feature) **and** `reviewPoints > 0` **and** a `customer` resolved.
- **Idempotent:** bail if an `earn` txn already exists for `review._id` (pre-check + the partial-unique index backstop, same rollback-on-11000 pattern as `creditLoyaltyPoints`).
- **7-day cap:** bail (credit 0) if this `customer` already has an `earn` txn with a `reviewId` and `createdAt >= now − 7d` for this restaurant. (The review is still saved/approved — only the points are skipped.)
- `points = Math.floor(settings.loyalty.reviewPoints)`; `$inc` `Customer.loyaltyPoints` and write an `earn` `LoyaltyTransaction` `{ reviewId, points, balanceAfter, note: 'Review reward', performedBy }`.
- Best-effort (try/catch) — a loyalty failure never blocks review approval.

### C2. Eligibility at submit time

On review submit (§E/§F server side), after resolving/creating the `Customer` by phone (`resolveCustomer`), set `review.loyalty.eligible = true` **iff** loyalty is enabled, `reviewPoints > 0`, and the customer has no review-earn in the last 7 days. Store `review.loyalty.customerId`. This drives the "you'll earn X points once approved" message in the PWA without committing points yet.

### C3. Award trigger — on approval

In the owner review-update path (`PATCH /restaurants/:rid/reviews/:reviewId`, `review.controller.js`): when `status` transitions to `'approved'` and `review.loyalty.eligible && !review.loyalty.awarded`, call `creditReviewPoints(...)` with `performedBy` = the approving user, then set `review.loyalty.awarded = true` + `awardedAt`. If a restaurant auto-approves reviews, this fires at submit instead (wherever the review first becomes `approved`).

> Redemption is untouched: those points now sit in `Customer.loyaltyPoints` and are redeemed by staff at settle via the existing `previewRedeem`/`commitRedeem` flow.

---

## D. Owner config UI

### D1. Loyalty settings (`client/src/components/owner/LoyaltySettings.jsx`)

Add a **Review reward** field: `reviewPoints` ("Points awarded per approved review"), with help text and a worked example. Saved via the existing `PATCH /settings`. Gated on `loyaltyProgram` (upgrade hint when off). NO emoji — inline SVG icons only (memory `feedback_no_emoji_real_icons`).

### D2. Reviews settings + QR (Reviews page / Settings)

- **Google review URL** paste field (`settings.reviews.googleReviewUrl`) with a "how to find your link" hint.
- **Enable review QR** toggle (`settings.reviews.qrEnabled`).
- **Download / print review QR** — reuse `qr.service.js` to render a QR encoding `${PWA_URL}/r/:restaurantId/review`. Owner prints it for a tent card / bill / poster.

### D3. Review moderation (existing reviews list)

Already exists. Surface the new fields: a row badge for `source: 'qr'`, an "AI-drafted" tag (`draftedByAI`), and a "+N pts on approve" hint when `loyalty.eligible`. Approving credits points (§C3).

---

## E. Standalone review flow — customer PWA

New route in `customer-pwa`: **`/r/:restaurantId/review`** (public, no order). Component, e.g. `StandaloneReview.jsx`. Steps:

1. **Rate** — overall star picker (1–5).
2. **Chips** — tap quick tags (a small default set: tasty / value-for-money / fast-service / great-ambience / will-return, plus a couple negative ones for low ratings).
3. **Words (optional)** — a small text box: "say it however you like (Hinglish is fine)".
4. **"Write it for me"** — calls `POST /public/reviews/draft` → shows the editable draft (labelled with the detected language). Customer can edit or rewrite freely. (If the brain is down, they just type — graceful fallback.)
5. **Phone** — required to earn points; shows "Earn N points once the restaurant approves your review." (No OTP.)
6. **Submit** → `POST /public/reviews` (extended, see §G) → success screen.
7. **Success screen** — "Review submitted! N points pending approval." + **"Post on Google too"** button (only if `settings.reviews.googleReviewUrl` set): **copies the review text to clipboard** and **opens the Google review URL** in a new tab; records `googleShareClickedAt` (fire-and-forget analytics ping). Copy-then-deep-link is the whole funnel — no Google API.

---

## F. After-order review flow — customer PWA (existing)

`OrderConfirmation.jsx` (the existing dish-rating form): add the same three capabilities without removing dish ratings:
- A **"Write it for me"** button that drafts an overall `comment` from the dish stars + any tags/words (passes `orderId` so the brain can name dishes).
- The **points messaging** (eligible → "earn N points once approved") + **phone capture** (already collected).
- The **"Post on Google too"** funnel on the confirmation/success state.

Both flows therefore share: AI draft → optional Google funnel → points-on-approval.

---

## G. Server — public submit (`public.controller.js:submitReview`)

Extend (and allow a no-order variant):
- Accept `source`, `overallRating`, `tags`, `comment`, `draftedByAI`, plus the existing dish payload. For `source: 'qr'` there's **no `orderId`** and **no served/delivered gate** — require `overallRating` (1–5) instead of a dish.
- Keep the existing order-tied path intact (one review per order via the partial index; the served/delivered gate stays for `source: 'order'`).
- Resolve/find-or-create the `Customer` by phone (`resolveCustomer`); set `review.loyalty.{eligible, customerId}` per §C2.
- If the restaurant auto-approves, run §C3 immediately; otherwise leave `pending`.
- Reuse the existing phone normalization + length caps; rate-limit the public route.

---

## H. Plan gating & defaults (default-preserving)

- The whole feature is gated on the **`loyaltyProgram`** plan feature (Growth+) **and** `settings.loyalty.enabled`. With `reviewPoints` defaulting `0` and `reviews.qrEnabled` defaulting `false`, **every existing restaurant is byte-unchanged**: no QR, no draft endpoint use, no points, existing review flow identical.
- AI draft + Google funnel only appear when their settings are populated. Loyalty errors are best-effort and never block review submit/approval or taking payment.

---

## I. Testing

**Server (`node --test` + mongo-memory):**
- `creditReviewPoints`: flat `reviewPoints` credited + `earn` txn with `reviewId`; **idempotent** (second call for same review = no-op); **7-day cap** (second review by same phone within 7d credits 0, review still saved); no-op when disabled / no customer / `reviewPoints=0`.
- Approval path: `pending → approved` on an eligible review credits once, flips `loyalty.awarded`; re-approval doesn't double-credit.
- Standalone submit: `source:'qr'` with `overallRating`, no `orderId`, creates a review + sets eligibility; order-tied submit still enforces one-per-order + served/delivered.
- Partial indexes: two standalone reviews (no orderId) coexist; two earns for one reviewId collide.
- Draft proxy: returns brain draft; `503` on brain `null`; rate-limited; refuses when `loyaltyProgram` off.
- Schema round-trip (new Review fields default sanely; `settings.loyalty.reviewPoints`, `settings.reviews.*` defaults).

**Brain (`pytest`):** `draft_review` — rating-honest output, Hinglish in → Hinglish out, English in → English out, template fallback when LLM unavailable, no fabricated specifics.

**Client (vitest):** LoyaltySettings renders/saves `reviewPoints`; Reviews settings save `googleReviewUrl` + `qrEnabled` + QR download; StandaloneReview flow (rate → chips → draft → phone → submit → success with Google funnel); OrderConfirmation "Write it for me" + funnel; moderation list shows source/AI/points badges. NO emoji.

**No-regression:** existing review, settle, customers, and loyalty suites unchanged; `reviews.qrEnabled:false` + `reviewPoints:0` defaults keep every existing restaurant identical.

---

## J. Global constraints

- Build on the repairtree worktree / `origin/main` (the loyalty code is NOT on the stale local `main`).
- **Reuse, don't duplicate:** `loyalty.service.js` (earn/redeem/ledger), `resolveCustomer`, `Customer` (phone-keyed), `qr.service.js`, the public review endpoint, the Finder Hinglish detection. Don't re-implement balances or bill math.
- Ledger append-only; balance `$inc`-mutated alongside each txn (existing pattern).
- Points **never** conditioned on the Google post (policy compliance). The Google step is always optional and unverified.
- NO emoji anywhere (inline SVG icons). Owner/manager for config + approval.

## K. Open decisions (resolve in planning)

- Default chip set per rating band (positive vs negative chips) — finalize the list.
- Whether `overallRating` on order-tied reviews is stored or derived from the dish-star average for display.
- Exact placement of the Reviews settings block (Settings page vs a tab on the Reviews page) — match the existing settings pattern.
- Draft endpoint rate-limit bucket size + whether to add a lightweight per-restaurant daily draft cap (brainBudget-style) to bound LLM cost.
