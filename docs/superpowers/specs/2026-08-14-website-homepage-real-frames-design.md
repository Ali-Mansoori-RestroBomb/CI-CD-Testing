# Website Homepage — Ten Sections, Real Frames

**Date:** 2026-08-14
**Status:** Approved design
**Supersedes:** the homepage section layout in `2026-08-12-website-spatial-glass-redesign-design.md` (Wave 1). The visual system — tokens, glass, mesh, escalator, nav, footer — carries over unchanged.

## What & Why

The homepage argues the wrong case with the wrong evidence.

It argues **billing software with an AI layer**, using hand-built CSS mock panels. Meanwhile `main` ships a Marketing Kit, a self-order kiosk, a delivery stack with its own rider app, and twelve brain skills — none of which appear on the site. The branch the site is built from (`feat/website-revamp`) is **568 commits behind `main`**, which is why: the product moved and the marketing did not.

This redesign replaces the homepage's section structure and evidence:

1. **Ten sections** re-sequenced so the claims most likely to be disbelieved sit in the screenfuls that actually get read.
2. **Real captured product frames** — every product visual on the page becomes a screenshot of the running app, animated with CSS rather than recorded as video.

Non-goal: changing the hero. The headline, the advisor escalator and the nav stay exactly as shipped in Wave 1.

## Research Basis

From Nielsen Norman Group's eyetracking studies ([Scrolling and Attention](https://www.nngroup.com/articles/scrolling-and-attention/), [original research](https://www.nngroup.com/articles/scrolling-and-attention-original-research/), [The Fold Manifesto](https://www.nngroup.com/articles/page-fold-manifesto/)):

- **57%** of page-viewing time is spent above the fold.
- **74%** falls within the first two screenfuls (~2,160px); the second screenful alone takes ~17%.
- The remaining **26%** is spread across everything below in a long tail.
- The 100px immediately above the fold receives **102% more fixations** than the 100px immediately below it.

Applied to the current ~4,960px homepage, the top 2,160px — 74% of all attention — currently holds the hero, a logo marquee, and the top edge of a six-tab feature slider. The second-most-valuable screenful on the page is spent on a name list and a tab bar.

**Explicitly not used as evidence:** the "social proof placement gives +68% lift" genre of vendor-blog content that dominates search results for this topic. No published methodology, no verifiable sample. Citing it would repeat the invented-number problem this spec exists partly to fix.

**The honest limitation:** ten sections puts the page near 7,000px, and the research says everything past 2,160px shares 26% of attention. This design does not pretend otherwise. It mitigates in two ways — deep sections are *dense* (one screenful each, not one per feature), and a sticky section rail lets a deep-scrolling visitor jump. Readers who get that far are self-selected high intent; the job is to not make them swim.

## Current State Audit

What `main` ships that the website never mentions:

| Surface | Evidence on `main` |
|---|---|
| Marketing Kit | `server/src/routes/marketing.routes.js` — 30 endpoints |
| Google Business Profile | OAuth + My Business v4 — connect, link location, read reviews, post replies |
| Marketing owner UI | `client/src/pages/owner/marketing/` — Home, Campaigns, Content, Reviews, Settings, Redeem, `CompetitorRadarCard`, `TodaysMoveCard` |
| Marketing guest UI | `MarketingReviewPage`, `MarketingMenuPage` (4 themes), `EventRsvpPage`, `CateringSheet` |
| Kiosk | `customer-pwa/src/kiosk/KioskApp.jsx` — attract screen, idle reset, PIN exit lock, cart upsell, cart loyalty; `KioskSettingsSection` owner-side |
| Delivery | `fleet-pwa` rider app (Login / Deliveries / OrderDetail), `RidersPage`, `DeliveryAreaSection`, PWA `/delivery` route tree |
| Brain | Twelve panels — `PulsePanelFull`, `MenuDoctorPanel`, `ChurnReportPanel`, `PrepPredictorPanel`, `PricingSuggestionsPanel`, `RevenueForecastPanel`, `StaffInsightsPanel`, `BottlenecksPanel`, `InventoryAlertsPanel`, `OfferEnginePanel`, `ComplaintPatternsPanel`, `BrainAskInline` |
| Fast POS | `QsrPosPage.jsx`, `spotmap/FullScreenPos.jsx` |
| Marketing tier | `plans.js` — `marketing: { monthly: null, yearly: 1500 }` |

### Defects this spec also fixes

**Wrong price, publicly.** `website/data/site.js` says *"Plans from ₹649/month"* and lists Starter at *"from ₹649/mo"*, Growth at *"from ₹1,999/mo"*. The server's `config/plans.js` says the POS floor is **₹999/mo** (Cafe Starter, QSR Starter) and the entry tier is the **₹1,500/year** marketing tier. `website/data/pricing.js` and `/vs/petpooja` both already say ₹999. One file undercuts the real price by 35% while three other sources disagree with it.

**PII in the repo, one `<img>` away from public.** `public/screens/*.jpg` and `public/screenshots/*.png` are real Sip & Kush captures containing an owner email (`kadamshubham499@gmail.com`), a customer's full name, a red "All 2 agents offline" warning, and order timers reading `73h 18m` / `179h 13m`. Nothing renders them today, which is the only reason this isn't already a leak. `kds.jpg` is also mislabeled — it is the Pickup Board.

**Sitemap ghosts.** `sitemap-videos.xml` and `sitemap-images.xml` advertise eight scene MP4s and WebPs to Google. No page renders any of them.

## The Ten Sections

| # | Section | Form | Job |
|---|---|---|---|
| 1 | Hero | unchanged | 57% of attention — claim + escalator |
| 2 | The brain acts — alert → one tap → done | sequence | cashes the headline's cheque in the highest-value remaining slot |
| 3 | One order, end to end — Counter / Dine-in toggle | sequence | proves ecosystem; absorbs the cafe-vs-dine-in fork via self-segmentation |
| 4 | Your own delivery — guest PWA → dispatch → rider app | sequence | zero commission, own riders |
| 5 | Kiosk — attract screen → self-order → bill | dense + short sequence | a channel no billing-software competitor has |
| 6 | Twelve skills, always on — brain grid | dense captures | depth without twelve sections |
| 7 | It doesn't stop at the bill — Marketing Kit | dense + short sequence | the claim Petpooja cannot match |
| 8 | Why we're not Petpooja | table + sourced quotes | doorway to `/vs/petpooja`, already written |
| 9 | Switching is the easy part | text | top objection, immediately before the ask |
| 10 | Price + demo form | form + adjacent proof | one decision point |

Sections 3–5 read as one run: the four ways an order arrives — counter, table QR, delivery, kiosk.

Section 8 leads with Petpooja because that is the named competitor, but `/vs/dotpe` and `/vs/posist` also exist and get secondary links from the same section — three live comparison pages currently reachable only by search.

### Cuts that buy the room

- **The duplicate stats band.** The same three numbers as the hero, currently landing in the attention trough.
- **The logo marquee's own band.** Demoted to a line under the hero CTAs — proof adjacent to the claim, not a full section.
- **The six-tab feature slider.** Its content is absorbed by sections 3–7, which show the same features as real product instead of tabs.
- **The fork section.** Section 3's Counter / Dine-in toggle does the same segmentation inline, without sending the visitor off the page mid-argument.

Removing the fork closes the homepage's only doorway to `/for/cafes` and `/for/restaurants`, which are live, converted, and would become orphaned. Wave 1 shipped exactly this class of bug (dead nav anchors) and it took a whole-branch review to catch. So: **the Counter and Dine-in toggle labels link to `/for/cafes` and `/for/restaurants` respectively**, and the footer keeps its segment links. `SegmentCard.jsx` becomes unused on the homepage but stays — `SegmentPage.jsx` still consumes it.

### Section rail

A sticky right-edge rail of ten dots, current section highlighted, click to jump. Hidden below `lg`. Built on `IntersectionObserver`; `aria-label` per dot; hidden entirely under `prefers-reduced-motion` only for its scroll animation, not its function.

## Capture Pipeline

**Everything on the page is a real screenshot of the running app. No mockups, no illustrations, no retouched marketing shots.**

### Capture environment

Captures come from `main`, never from the website branch — this worktree's `server/` and `client/` are 568 commits stale and would photograph an old product.

- A dedicated worktree at `main` (`/Users/dashdub/Documents/SaaS/rb-capture`), created via `git worktree add`.
- Local `.env` files written for `server/`, `client/`, `customer-pwa/`, `fleet-pwa` — local Mongo, generated `JWT_SECRET` and `PAYMENT_ENCRYPTION_KEY`. **No production secrets.** These files are gitignored and never committed.
- Data comes from `server/src/scripts/seed-marketing-demo-prod.js` ("The Corner Café", purpose-built as a sales demo account) plus `seedDemoData.js` / `seedCafeMenu.js`.

Clean by construction: a seeded tenant has no real customer or owner data, so no frame can leak PII. This is a property of the pipeline, not a review step that can be forgotten.

### Capture script

`website/scripts/capture/capture.mjs` — Playwright, committed, re-runnable in one command.

- A manifest (`website/scripts/capture/shots.js`) declares each shot: id, app, route, viewport, device scale factor, pre-actions (login, navigate, click), optional clip region, and the wait condition.
- Viewport 1440×900 at DPR 2 for desktop surfaces; 390×844 at DPR 3 for PWA/kiosk/rider surfaces.
- Deterministic waits on real selectors. No fixed sleeps.
- Output: PNG into `website/scripts/capture/raw/` (gitignored).

### Frame processing

`website/scripts/capture/process.mjs` — `sharp` (already a devDependency).

- Crop to the declared region, resize to the delivered width, encode WebP quality 82.
- Emit to `website/public/frames/<sequence>/<step>.webp`, committed.
- **Hard budget: 60 KB per frame.** The script fails the build if a frame exceeds it, rather than warning.

### Staleness

Frames go stale when the app UI changes. Accepted, with two mitigations: the pipeline is one command, and `website/public/frames/manifest.json` records the `main` commit SHA each frame was captured at, so the drift is visible rather than silent.

## FrameSequence Component

`website/components/site/FrameSequence.jsx` — the one component every sequence section uses.

```
<FrameSequence
  id="brain-acts"
  frames={[{ src, alt, caption, hotspot? }, ...]}
  interval={3200}
/>
```

Behaviour:

- Cross-fades between frames on a timer; optional `hotspot` draws a highlight ring on a declared region of the frame to direct the eye to what changed.
- **Only animates while in view** (`IntersectionObserver`) — an off-screen sequence must not burn CPU.
- Pauses on hover and on focus. Step dots are real `<button>`s, keyboard operable, `aria-current` on the active step.
- Captions are the narrative ("Stock hits zero" → "Dish auto-86s" → "Guest sees it gone"), not decoration.

**Reduced motion:** under `prefers-reduced-motion: reduce`, no auto-advance. The first frame renders statically and every step's caption renders as a visible ordered list, so the whole narrative is readable without motion. This is the accessible path, not a degraded one.

**No-JS:** the first frame and the full caption list render server-side. The sequence is meaningful before hydration.

Images use `next/image` with explicit `width`/`height` (no CLS), `loading="lazy"` for everything below section 2, and `sizes` set per breakpoint.

### Light frames on a dark page

The app is light-themed; the site is dark glass. Frames render inside the existing `DeviceFrame` treatment — rounded clip, `border-glassline`, soft shadow — so they read as a screen on the page rather than a pasted rectangle. **Frames are never recoloured, inverted, or tinted.** A darkened screenshot is no longer a screenshot of the product.

## Performance Budget

The page grows from ~4,960px to ~7,000px and gains real imagery, so the budget is explicit:

- **≤ 60 KB** per frame (enforced by the processing script).
- **≤ 900 KB** total image weight for the page.
- Only sections 1–2 load eagerly. Everything below lazy-loads.
- Zero CLS from frames — every image has intrinsic dimensions.
- LCP must be re-measured on an idle machine before this ships. Wave 1's LCP was never measured cleanly (2.1 / 3.2 / 5.5s across identical builds under CPU contention); this change makes measuring it non-optional.

## Truthfulness Rules

Carried forward from the Wave 1 plan and extended:

1. **No invented numbers.** Every figure traces to `stats.json`, `config/plans.js`, or a cited external source.
2. **No invented UI.** Every product visual is a capture. If a capability can't be captured, it doesn't get a visual.
3. **Sample data is labelled.** Frames from the seeded demo tenant carry a visible "Demo data" marker in the section, as the escalator already does with "Sample day · Sip & Kush".
4. **No competitor claim without a source.** The Petpooja section uses only the already-sourced quotes in `data/competitors.js` (Capterra / SoftwareSuggest / TrustRadius, 2024–2025).
5. **Coming-soon is labelled.** Voice ordering (Chotu) remains explicitly marked; nothing else on the page may be aspirational.

## Corrections Included

- `data/site.js` pricing reconciled to `config/plans.js`: entry tier ₹1,500/year, POS from ₹999/mo. `pricingAnchor` and `plans[]` both corrected.
- `public/screens/` and `public/screenshots/` **deleted** — PII-bearing, orphaned, superseded by `public/frames/`.
- `sitemap-videos.xml` and `sitemap-images.xml` reconciled with what the site actually renders.

## Out of Scope

- The hero, nav, footer and visual token system (shipped in Wave 1, unchanged).
- `/pricing`, `/features/*`, blog, faq, glossary, roi-calculator, `/vs/*`, privacy, terms — still on the legacy theme, still Waves 2–4. Legacy tokens stay in `globals.css`; deleting them breaks 18 files.
- Merging `main` into the website branch. The capture worktree reads `main`; the website branch is not rebased as part of this work.
- Building anything in the product. This is a marketing-site change that photographs what already exists.

## Implementation Shape

This is larger than one plan should carry, so it splits in two — and the split is forced by a real dependency, not neatness. Nothing in the page can be built until frames exist to put in it.

- **Plan A — the pipeline.** Capture worktree, local env, seeded tenant, `capture.mjs`, `process.mjs`, budget enforcement, `FrameSequence`, and section 2 as the first consumer that proves the whole chain end to end.
- **Plan B — the page.** Sections 3–10, the section rail, the cuts, and the corrections.

Plan B is written only after Plan A has produced real frames on disk. Writing it earlier would mean guessing at what the captures actually look like — which is how the Wave 1 plan shipped eleven defects of its own.

## Testing

- **Frame budget** — processing script fails if any frame exceeds 60 KB.
- **Manifest integrity** — a node:test asserting every `src` referenced by a sequence resolves to a real file in `public/frames/`, mirroring the existing `advisorCards.test.js` href check.
- **No-PII guard** — a test asserting no frame filename or manifest caption contains an `@` or a known real-customer string.
- **Reduced motion** — a test asserting `FrameSequence` renders all captions when motion is reduced.
- **Accessibility** — axe on the homepage, as Wave 1 did, targeting the same 1.0.
- **LCP / CLS** — measured on an idle machine before ship.
