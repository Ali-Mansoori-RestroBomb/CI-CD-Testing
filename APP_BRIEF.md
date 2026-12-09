# RestroBomb — Full App Brief

**Product:** RestroBomb (formerly TableOS)  
**Tagline:** *Scan → Order → Cook → Serve → Grow. Powered by AI.*  
**Document:** Single-source brief — features, problems, solutions, architecture, and reference.

---

## 1. Executive Summary

RestroBomb is an all-in-one SaaS platform for restaurants. Customers scan a QR code at the table, get AI-powered menu suggestions, order from their phone, and track orders in real time. The kitchen sees orders on a live display, receipts auto-print, and owners run everything from one dashboard — including delivery with their own riders (no commission), waitlist, reviews, complaints, and AI analytics.

**In short:** One subscription replaces multiple tools, works on any phone (no app download), requires no extra hardware beyond a thermal printer, and saves restaurants ₹25,000+/month vs Zomato commission from day one.

| Dimension | Summary |
|-----------|---------|
| **Apps** | 3: Server (API + Socket.IO), Dashboard (owner/staff/superadmin), Customer PWA (scan-to-order) |
| **Users** | Owners, Managers, Supervisors, Kitchen staff, Customers, Super Admin |
| **Plans** | Starter (₹999/mo), Growth (₹2,499/mo), Pro Chain (₹6,999/mo), Enterprise (custom) |
| **Payments** | No gateway — manual activation by Super Admin after payment |
| **Market** | India-first (GST, GSTIN, INR, phone normalization); globally applicable |

---

## 2. Problem & Solution

### Problems we solve

- **Paper menus and manual orders** — errors, delays, no data. RestroBomb replaces them with table-linked QR ordering and a live kitchen display.
- **High commission from aggregators** — Zomato/Swiggy take 25–30% per order. RestroBomb delivery is zero commission; restaurants use their own riders and keep the margin.
- **No visibility** — owners don’t know what sells, when it’s busy, or who’s a regular. RestroBomb gives analytics, dish intelligence, and customer segments.
- **Fragmented tools** — POS, KDS, reviews, delivery, waitlist are separate. RestroBomb unifies them in one dashboard and one subscription.
- **Friction for customers** — downloading apps, typing table numbers. RestroBomb: scan QR → table is known → order and track on the same page; PWA, no app store.

### Solution in one sentence

**One platform: table QR → customer PWA (with optional AI mood/chat) → live KDS + auto-print receipt → owner dashboard (orders, menu, tables, delivery, riders, waitlist, reviews, complaints, analytics) — with optional COD delivery (own riders) and full GST-compliant receipts and invoices.**

---

## 3. User Roles

| Role | Auth | Scope |
|------|------|--------|
| **Owner** | JWT (email + password) | Full dashboard: menu, tables, orders, KDS, delivery, riders, waitlist, reviews, complaints, analytics, staff, settings, onboarding. |
| **Manager** | JWT (staff login) | Same as owner except billing and owner-only settings. |
| **Supervisor** | JWT (staff login) | Orders, table map, take order, kitchen display — no menu edit, no analytics. |
| **Kitchen** | JWT (kitchen login) | Kitchen display only — see orders, update status (received → preparing → ready → served). |
| **Customer** | None (session/localStorage) | Customer PWA: scan QR, optional name/phone, mood (Growth+), menu chat (Growth+), cart, group order (Growth+), place order, track status, view bill, review, complaint. |
| **Super Admin** | Separate JWT | Platform-wide: restaurants, plan activation, suspend/warning, complaints queue, leads CRM, override reviews. |

---

## 4. Architecture — 3 Apps, 1 Backend

```mermaid
flowchart LR
  subgraph apps [Apps]
    Client[Dashboard Client]
    PWA[Customer PWA]
    Fleet[Fleet PWA]
  end
  subgraph backend [Backend]
    API[Express API]
    Socket[Socket.IO]
  end
  DB[(MongoDB)]
  Client --> API
  Client --> Socket
  PWA --> API
  PWA --> Socket
  Fleet --> API
  API --> DB
  Socket --> DB
```

| App | Repo path | Tech | Purpose |
|-----|-----------|------|---------|
| **Server** | `server/` | Node.js, Express, MongoDB, Socket.IO | REST API (`/api/v1`), auth, real-time events, cron jobs, uploads (DO Spaces), AI (Claude), thermal print, email, push (VAPID). |
| **Client (Dashboard)** | `client/` | React 18, Vite 5, Tailwind, Zustand | Owner/staff dashboard + superadmin panel at `/superadmin`. Menu, tables, table map, take order, KDS, orders, delivery, riders, reviews, complaints, analytics, staff, settings, onboarding. |
| **Customer PWA** | `customer-pwa/` | React 18, Vite 5, Tailwind, PWA | Scan-to-order: who’s dining, mood (Growth+), menu chat (Growth+), menu, cart, group order (Growth+), place order, live status, bill, review, complaint. Installable, no app store. |
| **Fleet PWA** | `fleet-pwa/` | React, Vite, Tailwind | Rider app: login, list delivery orders, update status. Uses same API. |
| **E2E** | `e2e/` | Playwright | Full-flow tests: superadmin → owner → staff → customer PWA → kitchen → session close. |

**Public API:** `/api/v1/public` — all unauthenticated customer flows (resolve table, menu, identify customer, mood, menu chat, group cart, place order, order status, review, complaint, waitlist view).  
**Authenticated:** `/api/v1/restaurants`, `/api/v1/auth`, `/api/v1/orders`, `/api/v1/superadmin`, etc.

---

## 5. Full Feature List (by area)

### 5.1 QR & tables

- Unique encrypted QR token per table; URL: `/r/:restaurantId/t/:tableToken`.
- TableSession: created on scan, closed by owner; all orders tied to table/session.
- Table map: visual floor plan, live status (active/waiting/free), take order from map.
- Bulk table create, AC/non-AC flag (drives price variants on customer menu).
- QR PDF bulk download; regenerate QR per table.
- Tables capped at 15 for Starter; unlimited for Growth+.

### 5.2 Customer PWA — entry & identity

- **Who’s dining:** optional name/phone; returning customer detection; “Welcome back [Name]!” and frequent-dish suggestions.
- **Session awareness:** live session status; when owner closes session → Socket `session:closed` → goodbye screen (“Scan again for your next order”).
- Identity stored per restaurant in localStorage; pre-fill on next visit.

### 5.3 AI (Growth+ only)

**All AI features are available only on Growth, Pro, and Enterprise plans; Starter has no AI.**

- **Mood engine:** 6 mood cards → Claude returns 3–4 personalised dish suggestions; “Skip, show me everything” always available; rate-limited per session.
- **Menu chat:** floating chat on menu; natural-language questions about the menu; Claude suggests dishes; optional auto-open first suggested item; rate-limited; language-aware.
- **AI weekly digest:** Monday 8AM cron; Claude reads last 7 days; plain-English summary + one actionable recommendation; pushed to owner and stored on restaurant.

### 5.4 Menu

- Categories with sort order; items: name, description, category, price, image (DO Spaces), isVeg, spiceLevel, prepTime, isAvailable, price variants (AC/non-AC, Half/Full, etc.), avgRating, reviewCount.
- Table zone: if table is AC, AC price shown automatically.
- Sold-out toggle hides item on customer menu instantly.
- Owner: full CRUD, image upload, drag-and-drop category order, CSV import (Growth+), Zomato sync (coming soon).
- Customer: category chips, search, item cards, item detail sheet, quantity, special instructions, dish summary (rating + review count).

### 5.5 Group ordering (Growth+)

- Start group order → server creates group with joinCode (6-digit) and joinLink.
- Join by link (?group=groupId) or by code; shared cart in real time via Socket (`group:cart_updated`).
- One member places order; cart cleared, all see confirmation; per-item instructions supported.

### 5.6 Ordering & cart

- **Types:** dine-in (table from session), delivery (address, landmark, phone, COD).
- Cart: quantity, per-item instructions; review screen with table/delivery, COD badge; ETA on confirmation.
- **ETA:** max(prepTime of items) + 3 min per active order in kitchen.
- **Manual order:** staff takes order from table map / take-order page; same API, same print, same KDS.
- Order number: ORD-XXXX per restaurant.

### 5.7 Kitchen display (KDS)

- Dedicated kitchen view; kitchen login only.
- Real-time order cards via Socket (`order:new`); table number or delivery badge; items, qty, instructions; elapsed timer (red after 15 min).
- Status: Received → Preparing → Ready → Served (or Delivered); status update → Socket → customer phone updates.
- Completed orders auto-archived from active board.

### 5.8 Receipts & invoices

- **Thermal receipt:** auto-print on every order (80mm ESC/POS); restaurant name, order number, table/delivery, items, instructions, GST, total, ETA. Config: none / local USB / network.
- **Invoice PDF (Growth+):** GST-compliant invoice per table session/order; GSTIN, legal name, address, itemised bill, GST breakup; email invoice, print to network printer, download.

### 5.9 Real-time & push

- **Socket events:** `order:new` (kitchen), `order:updated` (customer), `session:closed` (customer goodbye), `group:cart_updated` (group members).
- **Web push (Growth+):** VAPID; subscribe after order; push when “Ready” or “Out for delivery”.

### 5.10 Delivery (Growth+)

- Delivery toggle on PWA; address, landmark, phone; COD only.
- Rider registry (name, phone); assign rider to order; status: Preparing → Out for delivery → Delivered.
- Delivery tab in dashboard; delivery charge, radius, minimum order, on/off in settings.
- Fleet PWA for riders to see and update delivery orders.

### 5.11 Waitlist (Growth+)

- Add party: name, phone, party size, notes.
- List: waiting / seated / cancelled; mark seated when table free; count badge on table map and sidebar.

### 5.12 Reviews & complaints

- **Review trigger:** after order Served/Delivered; in-app prompt; WhatsApp nudge 30 min later if phone given; one review per order.
- **Review form:** dish-level 1–5 stars + comment; delivery rating (speed, packaging, rider); complaint section (category, description, up to 3 photos).
- **Complaints:** 10 categories; 3 critical (foreign object, wrong charge, order never arrived) → auto-flag to Super Admin; 48-hour response timer; cron every 15 min → unresponded → escalated; 3 escalations in 30 days → account flagged.
- **Owner:** approve/hide review, reply; complaints tab with countdown, resolve/investigate/respond; approved reviews + aggregate rating on public menu.

### 5.13 Analytics (Growth+)

- Revenue today/week/month vs last period; order volume; AOV trend.
- Peak hour heatmap (24×7).
- **Dish intelligence:** Star / Rising / Slow / Dead / High Value / Quick Win (from order and revenue data).
- **Customer segments:** new vs returning; frequency (1x / 2–3x / 4+); revenue by segment.

### 5.14 Staff management

- Roles: Manager, Supervisor, Kitchen. CRUD by owner; each staff has own login (name, phone, role, password); email optional; all scoped to one restaurant.
- Starter: 2 roles (Kitchen, Manager); Growth+: all 3.

### 5.15 Owner dashboard (sections)

- Dashboard, Menu, Tables, Table map, Take order, Orders, Kitchen (KDS), Delivery, Riders, Waitlist, Reviews, Complaints, Analytics, Staff, Settings, Onboarding.
- Plan expiry banner; basic stats (orders, revenue) for Starter; full analytics for Growth+.

### 5.16 India-specific

- GSTIN, legal name, state, pincode on restaurant; GST % in settings; GST on receipt and invoice; phone +91, 10-digit validation; INR everywhere.

### 5.17 Super Admin panel

- Login at `/superadmin` (separate JWT).
- Restaurants list (city, plan, status, complaint score, order volume); create restaurant (credentials emailed); plan activation (tier + activate after payment); suspend/deactivate; issue warning (3 in 90 days → auto-suspend).
- Complaints queue (auto-flagged + escalated); override review approval.
- Leads CRM: demo form submissions; status pipeline; notes; platform analytics.

### 5.18 Landing & leads

- Landing: hero, pain, product walkthrough, delivery, pricing, FAQ; demo form (restaurant name, owner name, phone, city, tables, email); lead saved to DB → Super Admin leads panel; no payment button; WhatsApp CTA.

---

## 6. Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Node.js, Express, MongoDB (Mongoose), Socket.IO |
| Frontend (dashboard) | React 18, Vite 5, Tailwind, Zustand, Recharts |
| Customer app | React 18, Vite 5, Tailwind, PWA (Workbox/manifest) |
| AI | Claude API (Anthropic) — mood, menu chat, weekly digest |
| Storage | Digital Ocean Spaces (S3-compatible, CDN) |
| Auth | JWT, bcrypt; separate JWTs per role |
| QR | `qrcode` (npm); encrypted token in URL |
| PDF | pdfkit — QR bulk PDF, GST invoice PDF |
| Printer | node-thermal-printer (ESC/POS) |
| Scheduler | node-cron — complaint escalation (15 min), review nudge (15 min), weekly digest (Monday 8AM) |
| Push | Web Push API (VAPID) |
| Email | Nodemailer (SMTP) — credentials, invoice, OTP |
| Payments | None — manual activation by Super Admin |

### 6.1 Features by subscription plan

**Rule:** All AI features (Mood Engine, Menu Chat, Weekly Digest) are **Growth+ only** (Growth, Pro, Enterprise). Starter has no AI.

| Feature | Starter (₹999/mo) | Growth (₹2,499/mo) | Pro (₹6,999/mo) | Enterprise |
|---------|-------------------|--------------------|-----------------|------------|
| **QR & tables** | | | | |
| QR per table, table session, close session | ✓ | ✓ | ✓ | ✓ |
| Table map, live status | ✓ | ✓ | ✓ | ✓ |
| Table limit | Up to 15 | Unlimited | Unlimited | Unlimited |
| Trial (limited tables) | ✓ | ✓ | ✓ | ✓ |
| AC/non-AC, price variants | ✓ | ✓ | ✓ | ✓ |
| QR PDF download, regenerate QR | ✓ | ✓ | ✓ | ✓ |
| **Customer PWA — core** | | | | |
| Who's dining, optional name/phone | ✓ | ✓ | ✓ | ✓ |
| Returning customer, frequent-dish suggestions | ✓ | ✓ | ✓ | ✓ |
| Session awareness, goodbye on session close | ✓ | ✓ | ✓ | ✓ |
| Menu browse, search, cart, special instructions | ✓ | ✓ | ✓ | ✓ |
| Place order (dine-in), ETA, live status | ✓ | ✓ | ✓ | ✓ |
| View bill (session orders) | ✓ | ✓ | ✓ | ✓ |
| Review prompt, dish ratings, complaint form | ✓ | ✓ | ✓ | ✓ |
| **AI (Growth+ only)** | | | | |
| AI Mood Engine — 6 moods, personalised suggestions | — | ✓ | ✓ | ✓ |
| AI Menu Chat — natural-language menu assistant | — | ✓ | ✓ | ✓ |
| AI Weekly Digest — Monday 8AM, Claude summary + action | — | ✓ | ✓ | ✓ |
| **Menu** | | | | |
| Menu CRUD, categories, image upload (DO Spaces) | ✓ | ✓ | ✓ | ✓ |
| Sold-out toggle, drag reorder categories | ✓ | ✓ | ✓ | ✓ |
| CSV menu import | — | ✓ | ✓ | ✓ |
| Zomato menu sync | — | 🔜 Soon | 🔜 Soon | 🔜 Soon |
| **Orders & kitchen** | | | | |
| Kitchen Display (KDS), real-time orders | ✓ | ✓ | ✓ | ✓ |
| Thermal receipt (ESC/POS) auto-print | ✓ | ✓ | ✓ | ✓ |
| Manual take order (staff from table map) | ✓ | ✓ | ✓ | ✓ |
| **Delivery** | | | | |
| COD delivery, delivery toggle on PWA | — | ✓ | ✓ | ✓ |
| Riders CRUD, assign rider, delivery status | — | ✓ | ✓ | ✓ |
| Fleet PWA for riders | — | ✓ | ✓ | ✓ |
| **Group & waitlist** | | | | |
| Group ordering — shared cart, join code, link | — | ✓ | ✓ | ✓ |
| Waitlist — add party, mark seated, count badge | — | ✓ | ✓ | ✓ |
| Merged tables (combine tables for large parties) | — | ✓ | ✓ | ✓ |
| **Invoices & push** | | | | |
| Invoice PDF (GST-compliant), email/print invoice | — | ✓ | ✓ | ✓ |
| Web Push — order ready, out for delivery | — | ✓ | ✓ | ✓ |
| **Reviews & complaints** | | | | |
| Reviews, approve/hide/reply, dish aggregates | ✓ | ✓ | ✓ | ✓ |
| Complaints, 10 categories, photo upload, 48hr escalation | ✓ | ✓ | ✓ | ✓ |
| **Analytics** | | | | |
| Basic stats (orders + revenue today/week/month) | ✓ | ✓ | ✓ | ✓ |
| Full analytics — revenue trends, AOV, heatmap | — | ✓ | ✓ | ✓ |
| Dish intelligence (Star/Rising/Slow/Dead/High Value/Quick Win) | — | ✓ | ✓ | ✓ |
| Customer segments (new vs returning, frequency) | — | ✓ | ✓ | ✓ |
| **Dashboard & staff** | | | | |
| Owner dashboard, settings, onboarding | ✓ | ✓ | ✓ | ✓ |
| Staff roles | Kitchen, Manager, Cashier | + Supervisor | + Supervisor | + Supervisor |
| Banners (promo banners on PWA) | ✓ | ✓ | ✓ | ✓ |
| OTP-based forgot password | ✓ | ✓ | ✓ | ✓ |
| **India** | | | | |
| GST, GSTIN, compliant receipts & invoices | ✓ | ✓ | ✓ | ✓ |
| **Multi-location (Pro+)** | | | | |
| Branches | 1 | 1 | Up to 5 | Unlimited |
| White-label, custom domain | — | — | ✓ | ✓ |
| Cross-branch analytics, bulk QR | — | — | ✓ | ✓ |

---

## 7. Data Model (main collections)

| Collection | Key fields |
|------------|------------|
| Restaurant | name, slug, owner, logo, city, address, GSTIN, legalName, plan (tier, isActive, activatedAt), settings (delivery, printer, GST%, timezone), complaintScore, warningCount, isSuspended, digestLastText |
| Table | restaurantId, tableNumber, label, qrToken, qrUrl, qrImageUrl, isActive, isAc |
| TableSession | restaurantId, tableId, tableNumber, status (open/closed), openedAt, closedAt |
| MenuItem | restaurantId, category, name, description, price, priceVariants[], imageUrl, isVeg, spiceLevel, prepTime, isAvailable, sortOrder, avgRating, reviewCount |
| Order | restaurantId, orderNumber, orderType, tableId, sessionId, customer*, delivery*, items[], subtotal, deliveryCharge, GST, total, status, estimatedTime, moodSelected, isReviewed, reviewPromptSentAt |
| Group | restaurantId, tableId, groupId, joinCode, joinLink, items[], status, createdBy, members[] |
| Customer | restaurantId, phone, name, orderCount, lastOrderAt, frequentItems[] |
| Rider | restaurantId, name, phone, isActive |
| WaitlistEntry | restaurantId, name, phone, partySize, notes, status (waiting/seated/cancelled) |
| Review | orderId, restaurantId, dishRatings[], deliveryRating, status (pending/approved/hidden), ownerReply |
| Complaint | orderId, restaurantId, category, description, photos[], status, autoFlagged, ownerResponse, escalatedAt, warningIssued |
| Staff | restaurantId, name, phone, role, passwordHash, isActive |
| Lead | restaurantName, ownerName, phone, email, city, tableCount, status, notes[] |
| Admin | username, passwordHash, role (superadmin) |

---

## 8. Pricing Plans (feature summary)

Aligned with [§6.1](#61-features-by-subscription-plan). **All AI is Growth+ only.**

| Feature | Starter (₹999/mo) | Growth (₹2,499/mo) | Pro (₹6,999/mo) |
|---------|-------------------|--------------------|------------------|
| QR ordering, KDS, receipt, table map | ✓ | ✓ | ✓ |
| Who's dining, returning customer, session awareness | ✓ | ✓ | ✓ |
| Reviews, complaints, GST, basic stats | ✓ | ✓ | ✓ |
| Staff | Kitchen, Manager, Cashier | + Supervisor | + Supervisor |
| Tables | Up to 15 | Unlimited | Unlimited |
| Manual take order, banners, OTP forgot password | ✓ | ✓ | ✓ |
| **AI Mood, Menu Chat, Weekly Digest** | **—** | **✓** | **✓** |
| COD delivery, riders, Fleet PWA | — | ✓ | ✓ |
| Group ordering | — | ✓ | ✓ |
| Waitlist, merged tables | — | ✓ | ✓ |
| Full analytics, dish intelligence, customer segments | — | ✓ | ✓ |
| Invoice PDF, email/print invoice | — | ✓ | ✓ |
| Web Push (order ready, out for delivery) | — | ✓ | ✓ |
| CSV menu import | — | ✓ | ✓ |
| Zomato sync | — | 🔜 Soon | 🔜 Soon |
| Branches | 1 | 1 | Up to 5 |
| White-label, custom domain | — | — | ✓ |

---

## 9. Security & Operations

- **No RSC:** React 18, Vite, client-side only — not affected by React2Shell (RSC CVE).
- **No dangerous HTML:** no `dangerouslySetInnerHTML` / eval in client or PWA.
- **Server:** Helmet, CORS (CLIENT_URL + optional PWA origin), rate limiting, JWT; strong JWT_SECRET, no secrets in repo.
- **Audit:** run `npm audit` / `npm audit fix` in server, client, customer-pwa; see [SECURITY.md](SECURITY.md) for advisories (e.g. fast-xml-parser via AWS SDK).

---

## 10. Deployment & Config

- **Deploy:** Ubuntu + Nginx + PM2 (see [DEPLOYMENT.md](DEPLOYMENT.md)); or Railway (API) + Vercel (frontends).
- **Env:** `server/.env` — MONGODB_URI, JWT_SECRET, CLIENT_URL, LOGIN_URL, PWA_URL (optional), SUPERADMIN_*, SMTP, DO Spaces, VAPID, Twilio (optional).  
- **Build-time (client, customer-pwa):** VITE_API_BASE_URL, VITE_SOCKET_URL.
- **Domain (product):** restrobomb.com; app and admin subdomains and PWA subdomains per plan (see DEPLOYMENT.md when updated).

---

## 11. Competitive Position (vs Petpooja-style)

- Public pricing (₹999 / ₹2,499 / ₹6,999); monthly, no annual lock-in.
- AI Mood + Menu Chat (no direct competitor equivalent).
- Group ordering, own delivery (zero commission), waitlist.
- Full analytics + dish intelligence + AI digest.
- Customer identity and returning-customer suggestions.
- No hardware required; PWA, no app download.
- Complaint escalation (48 hr, auto-escalation to Super Admin).
- Transparent pricing and feature matrix.

---

## 12. Immediate Next Steps (from PRD)

1. Complete build vs PRD — confirm all 40+ customer PWA and dashboard features implemented and tested.
2. WhatsApp Business API for review nudges (apply early; approval can take 3–7 days).
3. Digital Ocean Spaces — bucket, CORS, CDN endpoint.
4. Thermal printer QA on real 80mm ESC/POS device.
5. Pilot restaurants — live demo: QR → mood → group order → KDS.
6. Demo reel (e.g. 60 s) for marketing.
7. Finalise product domain (restrobomb.com / .app / .in).

---

**RestroBomb — Drop it on every restaurant.**  
*Scan. Order. Cook. Serve. Grow.*
