# Phase-wise plan: PRD v5 gaps

Plan to close gaps between the current TableOS build and **TableOS PRD v5** (Partially implemented + Not implemented items). Each phase is shippable and testable.

---

## Phase 5 — Quick wins (no new infra)

**Goal:** Align with PRD where no new services or API keys are needed.

| # | Item | Scope |
|---|------|--------|
| 5.1 | **Complaint categories** | Expand to 10 PRD categories: wrong_item_delivered, food_cold_stale, foreign_object, damaged_packaging, order_took_too_long, rider_late, rider_rude, wrong_charge, never_arrived, other. Update customer-pwa complaint dropdown and server auto-flag list (foreign_object, wrong_charge, never_arrived). |
| 5.2 | **Menu UX (customer-pwa)** | Categories as horizontal scrollable tabs. Show spice level on items (already in MenuItem schema). Optional: placeholder or single image per category until photo storage exists. |
| 5.3 | **Owner dashboard home** | Dashboard shows today’s order count, today’s revenue (from analytics API), and a “Quick stats” block. Link to Orders and Analytics. |
| 5.4 | **Billing / plan activation (super admin)** | Super admin: list all restaurants (GET /superadmin/restaurants). Each row: name, owner email, plan tier, isActive, city. Actions: Activate plan (set plan.tier, plan.isActive, plan.activatedAt), Suspend (set isSuspended). New page or tab “Restaurants” in super admin. |

**Deliverables:** Complaint categories updated; menu tabs + spice; dashboard stats; super admin restaurant list + activate/suspend.

---

## Phase 6 — Public reviews & dish ratings on menu

**Goal:** Show approved reviews and aggregate ratings on the customer menu (PRD 9e).

| # | Item | Scope |
|---|------|--------|
| 6.1 | **Public review API** | GET /api/v1/public/restaurants/:restaurantId/reviews/dish-summary — returns per menu item: menuItemId, avgStars, reviewCount, last 3 approved review snippets (with “Verified Order” flag). Owner-only controls already exist (approve/hide); only approved reviews are included. |
| 6.2 | **Dish ratings on menu (customer-pwa)** | For each menu item, call or embed dish summary; show “⭐ 4.6 · 38 reviews” under the item. Tap opens a bottom sheet or modal with approved reviews + owner reply. |
| 6.3 | **Restaurant-level rating** | In dish-summary response (or separate), return overall restaurant rating (from approved reviews). Show in customer menu header. |

**Deliverables:** Public dish-summary endpoint; customer menu shows star + count per dish and restaurant rating; tap to see reviews + owner reply.

---

## Phase 7 — Analytics (Growth): dish intelligence & charts

**Goal:** Rich analytics and dish intelligence as in PRD 7, without AI digest first.

| # | Item | Scope |
|---|------|--------|
| 7.1 | **Analytics APIs** | Extend analytics: AOV (average order value), order volume by day (for charts), revenue by time-slot (breakfast/lunch/dinner/late night), revenue by table (for table revenue). GET .../analytics/overview?from=&to= with these metrics. |
| 7.2 | **Dish intelligence** | Compute labels from order data: **Star** (top by quantity last 7/30 days), **Rising** (week-over-week increase), **Slow** (&lt;3 orders in 30 days), **Dead** (0 orders in 30 days), **High Value** (high revenue per order), **Quick Win** (low prep time + high orders). GET .../analytics/dishes?from=&to= returns dishes with these labels. |
| 7.3 | **Analytics UI** | Owner Analytics page: date range, AOV, order volume bar chart, revenue by time-slot, table revenue list. Dish table with intelligence labels (badges). Optional: hour heatmap (24h), day-of-week chart. Use a small chart library (e.g. recharts). |
| 7.4 | **Export PDF** | Button “Export report” — generate a simple PDF (revenue summary, top dishes, date range) and download. Server route or client-side PDF lib. |

**Deliverables:** Overview + dish intelligence APIs; analytics page with charts and labels; PDF export.

---

## Phase 8 — Table map & printer (owner dashboard)

**Goal:** Table map and printer settings as in PRD.

| # | Item | Scope |
|---|------|--------|
| 8.1 | **Table map API** | GET .../restaurants/:id/orders/active-by-table — returns which tables have orders and their status (e.g. received, preparing, ready, served). Front-end can derive “active / waiting / free”. |
| 8.2 | **Table map UI** | Owner dashboard: “Table map” section or page. Grid or list of tables; each table shows status (free / has order + status). Colour or badge by status. |
| 8.3 | **Printer settings** | Owner settings: “Receipt printer” — optional URL or “local” and test print. Store in restaurant.settings. If already using a print service, expose its config (e.g. printer ID / endpoint) in onboarding or Settings. |

**Deliverables:** Active-orders-by-table endpoint; table map view; printer settings stored and test print (or stub).

---

## Phase 9 — AI mood engine (Claude)

**Goal:** Full-screen mood screen and Claude-based dish suggestions (PRD 2).

| # | Item | Scope |
|---|------|--------|
| 9.1 | **Claude API integration** | Server: secure server-side call to Claude API. Endpoint POST /api/v1/public/restaurants/:restaurantId/mood-suggestions — body: { mood }. Request to Claude: mood + restaurant menu (names, descriptions, categories) → return 3–4 dish IDs with one-line reason each. Rate-limit and cache short-lived to avoid cost. |
| 9.2 | **Mood screen (customer-pwa)** | Full-screen welcome (restaurant name/logo). “What’s your vibe today?” — 6 PRD moods: Celebratory, Light & Easy, Adventurous, Comfort Food, Healthy, Quick Bite. “Skip, show me everything” always visible. On mood select: call mood-suggestions, show 3–4 suggestions (photo if available, name, price, reason); “Add to cart” and “See full menu”. |
| 9.3 | **Store mood on order** | Already have moodSelected; ensure it’s one of the 6 PRD values when coming from mood screen. |

**Dependencies:** Claude API key (env); optional menu item images for suggestions (Phase 10 or placeholders).

**Deliverables:** Mood-suggestions API; full-screen mood flow; Claude-powered suggestions; “See full menu” path.

---

## Phase 10 — Photo storage (DO Spaces)

**Goal:** Move uploads to DigitalOcean Spaces (S3-compatible) per PRD.

| # | Item | Scope |
|---|------|--------|
| 10.1 | **DO Spaces setup** | Configure bucket, key/secret in env. Use @aws-sdk/client-s3 (S3-compatible) to upload. Generate public or signed URLs for read. |
| 10.2 | **Upload service** | Replace or mirror current upload controller: upload photo → stream to Spaces → return CDN/public URL. Same API contract (POST body or multipart) so customer-pwa and complaint flow keep working. |
| 10.3 | **Complaint photos** | Complaint form already sends photo URLs; ensure upload endpoint writes to Spaces and returns URL. Owner/superadmin already display photos by URL. |
| 10.4 | **Menu item photos (optional)** | MenuItem schema: add imageUrl or use existing. Owner menu manager: upload image per item → Spaces → save URL. Customer menu and mood suggestions show image when present. |

**Dependencies:** DO Spaces bucket and credentials.

**Deliverables:** All complaint and optional menu photos stored in DO Spaces; URLs in DB; no server-disk dependency for uploads.

---

## Phase 11 — Super admin: complaints & warnings

**Goal:** Complaint score, warnings, and pattern detection (PRD 9f).

| # | Item | Scope |
|---|------|--------|
| 11.1 | **Complaint score** | Per restaurant: complaintsCount / ordersCount (served+delivered) × 100. Store or compute in GET .../superadmin/restaurants. Show in restaurant list. Flag if &gt; 5%. |
| 11.2 | **Warning system** | Restaurant schema: warningCount, lastWarningAt. Super admin: “Issue warning” on restaurant; increment warningCount. Logic: 3 warnings in 90 days → set isSuspended (cron or on next login). Owner dashboard: show “You have N warning(s)” if any. |
| 11.3 | **Pattern detection** | For super admin complaint view: same restaurant + same category, 3+ in 7 days → show “Pattern” badge. Optional: dedicated “Patterns” filter or section. |
| 11.4 | **Leads CSV export** | Super admin Leads page: “Export CSV” button; GET .../superadmin/leads/export or generate client-side from list; columns: name, restaurantName, city, phone, email, tableCount, status, notes, createdAt. |

**Deliverables:** Complaint score on restaurant; warning issue + auto-suspend after 3 in 90 days; pattern badge; leads CSV export.

---

## Phase 12 — Notifications: Web Push & WhatsApp (optional)

**Goal:** PRD-style notifications; both are optional and can be split.

| # | Item | Scope |
|---|------|--------|
| 12.1 | **Web Push** | Customer-pwa: request notification permission after order placed. Store subscription (e.g. in backend per order/session or anonymous). Server: when order status → Ready or Out for delivery, send web push (e.g. via web-push lib with VAPID). |
| 12.2 | **WhatsApp nudge** | 30 min after order Served/Delivered, if customer phone present: send WhatsApp message with review link (e.g. via Twilio WhatsApp API or official WhatsApp Business API). Cron job: find orders where served/delivered at &lt; 30 min ago, reviewPromptSentAt null, send message and set reviewPromptSentAt. |

**Dependencies:** Web Push: VAPID keys, optional backend storage for subscriptions. WhatsApp: Business API or provider, phone number, templates.

**Deliverables:** Web push on Ready / Out for delivery; WhatsApp review nudge 30 min after close (or stub if API not ready).

---

## Phase 13 — AI weekly digest (Claude)

**Goal:** PRD 7c — AI-generated weekly insight for owner.

| # | Item | Scope |
|---|------|--------|
| 13.1 | **Digest job** | Cron (e.g. Monday 8 AM): for each restaurant (or active only), last 7 days orders + reviews. Call Claude with summary (revenue, top dishes, low performers, review highlights) → 3–5 sentence summary + one recommendation. Store in Restaurant.digestLastText and digestLastAt or new Digest collection. |
| 13.2 | **Owner UI** | Dashboard or Analytics: “This week’s insight” card showing last digest. Optional: push to Web Push for owner when digest is ready. |

**Dependencies:** Claude API key; same as Phase 9.

**Deliverables:** Weekly cron that generates and stores digest; owner sees it in dashboard.

---

## Phase 14 — Landing page (full PRD)

**Goal:** Landing page as in PRD 11: Hero, Pain, Demo, Delivery, Analytics, Pricing, FAQ, Social proof, Footer, WhatsApp opt-in.

| # | Item | Scope |
|---|------|--------|
| 14.1 | **Sections** | Add sections: Pain (3 problems), Product demo (step-by-step or video/GIF), Delivery (“Zero commission”), Analytics (screenshot or short copy), Pricing (Starter / Growth / Pro cards, no payment — CTA opens demo form), FAQ (8 items), Social proof (placeholder testimonials), Footer (contact, WhatsApp, email). |
| 14.2 | **Demo form** | Add fields if missing: Restaurant name, Owner name, Phone, City, Number of tables, Email. Add “Send me updates on WhatsApp” checkbox; store in Lead. Success: “We’ll call you within 24 hours.” |
| 14.3 | **WhatsApp CTA** | Header/footer: WhatsApp link (e.g. wa.me/…) for contact. |

**Deliverables:** Full landing layout; demo form with WhatsApp opt-in; pricing and FAQ; WhatsApp CTA.

---

## Phase 15 — PWA & offline (optional)

**Goal:** Closer to PRD PWA behaviour.

| # | Item | Scope |
|---|------|--------|
| 15.1 | **Workbox / service worker** | Customer-pwa: precache menu and static assets; cache-first for menu when offline. Optional: background sync for “Place order” when back online. |
| 15.2 | **Install prompt** | Already have install prompt; ensure it’s shown when appropriate (e.g. after first order or after mood screen). |

**Deliverables:** Offline menu where possible; install prompt behaviour aligned with PRD.

---

## Phase 16 — Multi-branch / Pro Chain (later)

**Goal:** PRD Pro Chain — multiple branches, white-label. Defer until core platform is stable.

| # | Item | Scope |
|---|------|--------|
| 16.1 | **Restaurant branches** | Schema: Restaurant has optional parentRestaurantId or organizationId; or Branch collection linked to Restaurant. Owner can switch context between branches. |
| 16.2 | **White-label** | Per restaurant/branch: custom logo, colours, domain (e.g. menu.restaurantname.com). Config stored; customer menu and QR use it. |

**Deliverables:** Deferred; only high-level scope here.

---

## Suggested implementation order

| Order | Phase | Rationale |
|-------|--------|------------|
| 1 | **Phase 5** | Quick wins; no new infra; immediate PRD alignment. |
| 2 | **Phase 6** | Public reviews drive trust and conversion; APIs are small. |
| 3 | **Phase 7** | Analytics is a Growth differentiator; dish intelligence is unique. |
| 4 | **Phase 8** | Table map and printer improve daily ops. |
| 5 | **Phase 5.4 + 11** | Super admin restaurant list + activate/suspend (5.4); then warnings and complaint score (11). |
| 6 | **Phase 9** | AI mood is the main differentiator; needs Claude key. |
| 7 | **Phase 10** | DO Spaces for scale and PRD compliance; unblocks menu photos. |
| 8 | **Phase 12** | Notifications improve retention; can ship Web Push first, WhatsApp when API ready. |
| 9 | **Phase 13** | AI digest builds on analytics and Claude. |
| 10 | **Phase 14** | Full landing improves lead quality and volume. |
| 11 | **Phase 15** | PWA/offline polish. |
| 12 | **Phase 16** | Multi-branch when targeting Pro Chain. |

---

## File summary (by phase)

| Phase | Server | Client | Customer-pwa |
|-------|--------|--------|--------------|
| 5 | Complaint categories; superadmin restaurants API | Dashboard stats; Super admin Restaurants page | Complaint dropdown; Menu tabs + spice |
| 6 | Public dish-summary API | — | Menu: stars + count; review sheet/modal |
| 7 | Analytics overview + dish intelligence APIs | Analytics charts + labels + PDF export | — |
| 8 | Active-orders-by-table; printer config | Table map page; Printer settings | — |
| 9 | Mood-suggestions endpoint (Claude) | — | Mood screen; suggestions UI |
| 10 | Upload service → DO Spaces | Menu item image upload | Use same upload URL |
| 11 | Complaint score; warnings; pattern; leads export | Super admin warnings + CSV | — |
| 12 | Web push send; WhatsApp cron (or stub) | — | Push permission + subscription |
| 13 | Digest cron (Claude) | Digest card on dashboard | — |
| 14 | Lead WhatsApp opt-in field | Landing sections + form | — |
| 15 | — | — | Workbox; offline menu cache |
| 16 | Branch/org schema | Branch switcher; white-label config | — |

---

*Document version: 1.0 — aligned to TableOS PRD v5 and current codebase.*
