# RestroBomb — Complete Feature Inventory

**Date:** 2026-07-16
**Purpose:** The single list of *everything the platform has* and *everything we are building*. Written to answer "what is this product?" in one read, and to stop features being forgotten between specs.
**Source:** mapped from the live codebase (`server/src/routes|services`, `client/src/pages`) + all specs in `docs/superpowers/specs/`.
**Branch:** `sling-kds-voice` (main + Sling + KDS).

> **How to read the status marks:** ✅ shipped · 🔨 building now · 🔜 spec'd, not built · 💭 roadmap, no spec.

---

# PART 1 — Shipped platform

## POS & order-taking ✅
Order lifecycle (create · status transitions · serve · cafe-done · cancel/void · reconcile · audit) · **Fast POS / Spot Map** (spot grid, order screen, item-grid cart, variant pickers, fast-keys) · three order modes (**Spot / Takeaway / Delivery**) · Counter Mode + **Full-Screen POS** · park/hold multiple carts · running-order sheet · **settle sheet** (offers + loyalty redeem, void items, split-bill) · pending-approval + bogus-punch workflow · Captain Queue · manual Take-Order · **pickup board / token display** + QSR token queue (orders-ahead) · **offline POS** (leases, outbox, replay/sync, offline print).

## Tables, dine-in & rooms ✅
Table CRUD + CSV import · QR PDFs · table map/floor view · per-table bill/invoice (PDF / ESC-POS / email) · close-session · session transfer · **merge/unmerge tables** · group-ordering carts · auto + manual discounts · bill-requests + acknowledge · lucky-bill · **hotel room-service** (rooms, room-order queue, approve/reject) · **smart waitlist** (capacity-aware, seating/merge suggestions, linger alerts).

## Menu & catalog ✅
Menu categories/items CRUD (addons, variants, **zone pricing**, today's-special) · CSV import + templates · **combo/meal-deal builder** · menu templates · **Menu Intelligence** (attach-rates, "bought alone" detection) · Menu Doctor · upsell config · service slots (time-based availability) · decision-tree ordering builder · storefront banners · mood-preset suggestions.

## Inventory ✅
Ingredients · suppliers · **recipes/BOM** · preparations · packaging rules · purchase orders (+receive) · quick-purchase · produce items · **waste logging** · stock-take · daily-stock reset · stock reports · inventory dashboard + alerts · recipe-based **auto-deduction** on order / restore on cancel · units (kg/g/ml/piece) · auto stock-link.

## Payments, billing & finance ✅
Payment gateway (create-order/verify) · invoices incl. **B2B** · **expenses** ledger (categories, approvals, void, summaries) · **cash register / shift** open-close, drawer reconciliation, online drawer · **GST report** · **P&L report** (with manual adjustments) · sales reports.

## KDS / kitchen ✅
Lane boards (KdsBoard, CafeView, RailView) · tickets · urgency/SLA colours · wave/course firing (auto-fire) · cook-next sequencing · KDS plan/lanes · **predictive ETA** · prep-math/stats · peak-prep alerts · serve-ready notice · KOT generation · **three-mode ladder** (Direct KOT / Simple board / Smart KDS) · **KDS Voice v1** (done/next callouts, VAD loop) · optimistic locking (409 on conflict).

## Printing ✅
Printer/ESC-POS receipts · receipt designer · print-agent token/status/test · multi-device pairing (Windows EXE + Android) · self-order QR PDFs.

## Offers, discounts & upsell ✅
Offer CRUD + evaluation · timed pricing · redemption tracking · **zone reprice** · upsell pairings · checkout upsells · combo progress · co-occurrence maps · food graph · heuristic recommendations · loyalty points (earn/adjust/redeem).

## Reporting & analytics ✅
Analytics (revenue · dishes · customer segments · size-breakdown · profitability · menu-matrix · purchase suggestions) + PDF export · sales reports · **QSR AI insights** (combo suggestions, peak-hour, pricing hints, reorder intelligence) · daily digest · restaurant health score · feature-usage analytics.

## Staff, auth & RBAC ✅
Staff CRUD · admin management · kitchen login · superadmin login · auth (register/login/forgot/reset) · JWT/tokens/cookie auth · device sessions · audit log · **kiosk mode** (settings + PIN).
*(Custom role-builder = designed but aborted as too invasive; accountant Team-page UI shipped instead.)*

## Multi-branch / chain (groups) ✅
Chain owner console · branch-enter · cross-branch summary · consolidated reports (sales/expenses/discounts/offers/leaderboard/payments/export) · group-wide offers · finance (P&L, GST, cash, approvals) · master console.

## Aggregators (Zomato/Swiggy via "Dyno") ✅
Connect/test/pause/resume per vendor · catalog fetch · menu+order sync · auto-sync · inbound webhooks (orders, status, backfill) · rate-limit ring · alerts · superadmin token issuance/rotation/health.
*(Known gap: `enqueueAggregatorAvailabilitySync` is a no-op stub — stock-driven availability does not sync.)*

## Connect (onboarding / data-import agent) ✅
Consent/DPA · CSV/data imports (detect→parse→normalize→ingest) · agent imports · first-pulse · grievance · telemetry · device pairing · fuzzy item matcher · onboarding wizard (menu-first / quick-add / template / import) · Launchpad.

## WhatsApp (Baileys) ✅
Per-restaurant link (QR) · status · unlink · consent · customers · **e-bill delivery** · order invoices · **daily Pulse** · advisor briefs · review nudges · anti-ban policy · session lifecycle · superadmin platform-number + stats.

## Notifications, CRM & support ✅
In-app notifications + settings · **web-push** (marketing push) · transactional email · customer directory (export/search/by-phone, profile, notes, loyalty) · reviews + moderation · complaints · support tickets + SLA timers · dish-review summaries.

## Delivery / riders ✅
Rider CRUD + rider-facing app (login, my-orders, status) · serviceability · distance (geoNear/haversine/Google) · pincode geocoding.

## Public storefront (customer-facing) ✅
Slug/QR resolve · session start/ping · public menu/manifest/bestsellers/search · waitlist join · customer identify/history · mood suggestions · **AI menu-chat** · bill-request · call-staff · session recover · group ordering · self-order QR.

## Superadmin (platform ops) ✅
Dashboard · restaurants (list/detail/warn/test-store) · groups CRUD · CRM leads (funnel/stages/notes/follow-ups) · complaints & support queues · alerts · platform payments · revenue · MRR snapshot · system health · Dyno health · **Finder Insights** (Overview, Funnel, Marketing, Receipts, Demand Gap, Search Intel, Concierge Group).

## Platform / infra ✅
PWA + offline-first · service models / business segments (cafe · QSR · cloud-kitchen · restaurant · hotel · bar) · ~30 cron jobs · settings hub (categorized, searchable rail) · Sentry observability.

---

# PART 2 — Sling AI: the hat system

**The principle:** Sling is **one brain, one orb, identical on every page**. What changes is the **hat**, decided by **running user's role × surface × time**. Every capability is tagged `(hat, role, surface)` — *a cook never sees a CFO nudge; the owner never sees floor minutiae.*

| Surface | Running user | Hats | Status |
|---|---|---|---|
| Owner dashboard + WhatsApp | owner/manager | **consultant · auditor · CFO · marketing** | ✅ built (Advisor) |
| Floor bubble (Fast POS) | counter/waiter | **waiter · sales-coach · manager** | ✅ built |
| Kitchen (KDS) | cook/expediter | **expediter · pacer** | ✅ Stage 1 |
| Inventory / back-office | owner/manager/kitchen | **store-keeper · auditor** | write-tools ✅, voice 🔨 |
| Brain page | owner | **memory** ("what Sling learned") | 💭 roadmap |

## Consultant core ✅
- **Persona system** — warm plain-spoken expert mentor; auto-detects and replies in **Hindi/Hinglish/English**; ₹ + India F&B idiom; never fabricates numbers, always grounded in tool results.
- **Configurable identity** — owner **names their agent** (default "Sling", e.g. "Chotu") + **male/female** voice+persona → `Restaurant.settings.assistant = { name, gender }`; TTS voice matches.
- **Cross-session memory** — long-term Postgres store; preferences/decisions/action-outcomes → *"last week you raised cold coffee ₹10 — it worked, +₹1,900/wk"*.
- **Write-safety** — propose confirm card → approve → execute → **audit** → **undo**; risk-tiered (stock-in = verbal confirm; price/settle/delete = explicit tap).
- **Advisor** — composes ~20 orchestrators into one ranked action list by **materiality (₹) × urgency × confidence**. Sources: menu doctor, pricing gaps, aggregator profit bleed, food-cost/pilferage, churn→win-back, complaint patterns, dead hours, inventory depletion, forecast shortfalls. Each item = grounded one-line "why" + **one-tap action**.
- **Triggers** — login greeting · daily brief · **real-time anomaly** ("orders down 45% this hour — Swiggy live?").
- **Proactive WhatsApp** — scheduled brief + anomaly alert; **reply-to-approve**; **Advice Ledger follow-through** (each brief references the last one's actions + measured outcome).
- **Predictive** — churn radar → drafted win-back; forecast → auto-prepare.
- **Product-help RAG** — "how do I add a combo?".
- **Awareness engine** — operating profile (nightly) + live state (Redis); loop = sense → remember → interpret → act → **learn-from-outcome**; each restaurant's Sling **drifts to fit them**.
- **External-context service** — weather + **curated Indian festival calendar** (national + regional, lunar dates); feeds floor upsell, `rush_prep_ahead`, predictive, marketing.
- **Floor signals** — `forgotten_tab` · `pace` · `rush_prep_ahead` · `slow_hour_fill` · `discount_guardrail` · `out_of_stock_catch`. **Restraint: top-3 cap, urgency-ranked, role-gated. Never noise.**
- **Sales-coach hat** — coaches staff to sell in the moment → **turns every counter person into a trained upseller without the owner training them**.
- **Upsell relearning loop** — reconcile suggestions vs punched orders → hit/miss → per-pairing success rate → **stops nagging what doesn't convert at this venue**.

## Marketing / growth hat 💭 *(own spec, not written)*
- Offers · combos · win-backs · **reels** · reviews · loyalty; reads awareness + `offer_engine`/`churn`/`review_responder`.
- **Trend feed** — its one new external dependency (our own data can't know what's viral): v1 = weekly search-grounded LLM digest + **Google Trends** (rising food queries by geo), audio/formats curated weekly.
- **The durable moat** — our own **network category-velocity**: what's spiking in orders *across all our restaurants*. Start capturing early.
- **Loyalty** — half product-feature (points ledger) + half Sling brain (**who/when to reward**).
- **Festival campaigns** — off the curated calendar.
- **Brain page** — browsable view of everything Sling knows, **editable for trust**: *"here's what I've learned — correct me"*.
- **Conversation-assist** — AI in the waiter's ear; consent-gated, off by default.

## Marketing Kit 🔜 *(spec committed 2026-07-15, plan not written)*
**₹1,200–1,500/yr entry tier** — the land-and-expand product: AI **Google-review engine** + anti-spam layer · **QR menu** · **Instagram loyalty** · **WhatsApp re-engagement** · superadmin "Create Marketing Kit" wizard · three-layer Google data strategy · cost & abuse envelope.

---

# PART 3 — Unified voice (the current build) 🔨

Full design: `specs/2026-07-14-sling-unified-voice-floor-kitchen-design.md`.

- **Phase 0 — Integration** ✅ branch = main + Sling + KDS.
- **Phase A — Shared voice engine** — surface-tagged grammar; **per-device single-listener arbitration**; kitchen regression-gated.
- **Phase B — Floor voice ordering** — `set_mode` · `take_order` · `add_item` · `set_qty`/`correct` · `capture_delivery` · `query_total` · `query_order` · `punch` · `settle` (**mandatory spoken confirm**) · `print` · `ask`. B1 = Spot+Takeaway, B2 = Delivery.
- **Phase C — Floor↔kitchen** — voice punch → KDS board; serve-ready → **captain's earpiece**.
- **Phase D — KDS stages 2/3** — per-station live state; conversational expediter.
- **Phase F — Inventory voice** — `stock_in` · `log_waste` · `stock_count` · `query_stock` · `create_po` · `produce_prep` · `low_stock_check`; units first-class, every write read-back confirmed.
- **Phase E — Native + wake-word** — Tier-3 hands-free ("Chotu"), on-device Porcupine, physical-tap fallback.

**Cross-cutting invariants:** board/POS correctness **never** depends on LLM/STT/voice · every voice intent maps to an existing button · fixed commands cost **zero LLM** · TTS cached · 409 → spoken "already done" · real punch/settle testing on **Sip & Kush only**.

---

# Known gaps / debt (carry-forward)

- Aggregator availability sync is a **no-op stub**.
- ~15 Python orchestrators call AsyncAnthropic directly, **bypassing the cost tracker** → `brain_stats` under-reports.
- 3 print-agent server controllers still reject `printerType !== 'lan'` (legacy gates).
- Custom RBAC role-builder deferred (16 gates / 260 usages / 41 route files).
- `CLAUDE.md` documents some features as shipped that aren't — verify against code.
