# Marketing Kit — Plan 3: Superadmin Wizard + Weekly Report — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ops can provision a sellable kit end-to-end from superadmin (create → configure → print-ready QR PDF → readiness checklist), and owners get the proof-of-value loop: Monday-morning WhatsApp report + instant low-star Google review alerts.

**Architecture:** `marketingReport.service.js` (report text builder + platform-WhatsApp send with test seam, mirroring `pulseDelivery.js`); low-star detection diffs `recentReviews` inside the Places refresh; `startMarketingWeeklyReportCron` (`'0 8 * * 1'`, Asia/Kolkata) wired in `server.js`; superadmin endpoints under `/superadmin/marketing-kits` reusing `auth.service` (`hashPassword`, `generateSecurePassword`), `slug.js`, `email.service` credentials mail, and the `qr.service` PDFKit buffer pattern; one new superadmin client page + nav entry.

**Spec:** `docs/superpowers/specs/2026-07-15-marketing-kit-design.md` (Onboarding wizard §, Weekly report §). Continues on `feat/marketing-kit`.

## Global Constraints
Same as Plans 1–2. Weekly report goes ONLY to `plan.tier === 'marketing'` restaurants (higher tiers already get Daily Pulse — no double-messaging). All WhatsApp sends are best-effort and respect the existing anti-ban gateway.

### Task 1: `marketingReport.service.js` — weekly text + low-star alerts (+ tests)
- `buildWeeklyReportData(restaurantId)` → same aggregates as owner stats (7d window).
- `formatWeeklyReport(restaurant, data)` → WhatsApp text (name, scans, reviews generated/posted, Google rating/count, new customers + opt-ins, vouchers redeemed, one closing nudge). WhatsApp `*bold*` markdown, no UI-emoji dependence.
- `sendWeeklyMarketingReports(deps = {})` → iterate `plan.tier: 'marketing'` + `plan.isActive` restaurants with `owner.phone`; send via platform instance (`PLATFORM_INSTANCE_KEY`), `deps.send` seam.
- `detectNewLowStarReviews(prevReviews, nextReviews, threshold = 3)` → reviews in next, not in prev (by author+text prefix), rating ≤ threshold.
- `sendLowStarAlert(restaurant, review, deps = {})` → platform WhatsApp to owner.
- Hook: `places.service.refreshGoogleData` captures prev `recentReviews` before overwrite → after save, fire alerts (best-effort, never blocks the refresh).

### Task 2: cron wiring
`startMarketingWeeklyReportCron()` in `cron.service.js` (`cron.schedule('0 8 * * 1', …, { timezone: 'Asia/Kolkata' })`) → calls `sendWeeklyMarketingReports()`. Import + invoke in `server.js` next to `startDigestCron()`.

### Task 3: superadmin endpoints (+ tests)
- `POST /superadmin/marketing-kits` — body `{ owner: {name,email,phone}, restaurant: {name, city, area, googleReviewUrl, googlePlaceId, instagramHandle, followRewardText} }` → creates restaurant `plan: { tier:'marketing', isActive:true, billingInterval:'yearly', currentPeriodEndsAt:+1y }` + `settings.marketing` + credentials email (`emailSent`/`temporaryPassword` response shape like `createRestaurant`). 409 on duplicate owner email.
- `GET /superadmin/marketing-kits/:restaurantId/readiness` → `{ menuSeeded, googleLinked, placeIdSet, instagramSet, whatsappOptInReady: true, ownerPhoneSet }` (+ counts).
- `GET /superadmin/marketing-kits/:restaurantId/qr-pdfs` → one PDF, 2 pages (page 1: review QR → `<pwaBase>/rev/<rid>`, tagline "Scan · Rate us · Get a treat"; page 2: menu QR → `<pwaBase>/menu/<rid>`, tagline "Scan for the menu"), `application/pdf` attachment.
- New `marketingKit.superadmin.controller.js` + routes in `superadmin.routes.js` with `requirePermission('restaurants')`.

### Task 4: superadmin client page
`CreateMarketingKitPage.jsx` (`/superadmin/marketing-kits/new`): form → create → success panel (login email + temp password when email failed, readiness checklist fetch, "Download print QRs" blob button). Nav entry in `SuperadminLayout.jsx` after 'Create restaurant'. Route in `App.jsx`.

### Task 5: build + tests + commit-per-task throughout.

## Deferred (Phase 2 / v2)
Competitor radar in the report; broadcasts/win-back/nudges; GBP API one-click replies; Google Posts sync; points thresholds + referral.
