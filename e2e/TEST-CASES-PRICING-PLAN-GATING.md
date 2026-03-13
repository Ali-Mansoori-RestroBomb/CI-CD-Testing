# Pricing & Plan-Gating — End-to-End Test Cases

Manual test cases for verifying plan tiers, feature gates, custom plans, and upgrade prompts. Use this document with server, client (dashboard), customer-pwa, and (optionally) website running.

---

## Prerequisites

- Server running (default port 5000)
- Client dashboard running (default port 5173)
- Customer PWA running (default port 5174)
- Marketing website (for pricing page tests)
- MongoDB with superadmin seeded (`cd server && npm run seed`)
- Superadmin credentials: `SUPERADMIN_USERNAME` / `SUPERADMIN_PASSWORD` from `.env`
- E2E env: copy `e2e/.env.e2e.example` to `e2e/.env.e2e` and set `E2E_API_BASE_URL`, `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA` if different

---  

## TC-1: Superadmin — Create Restaurant with Starter Plan

**Objective:** Create a restaurant with Starter plan and verify plan activation flow.

**Steps:**
1. Log in as Superadmin at `/superadmin/login`.
2. Go to Restaurants (`/superadmin/restaurants`).
3. Create a new restaurant:
   - Owner: name, email (e.g. `starter-test@example.com`), phone, password
   - Restaurant: name, city, address
   - Plan tier: **Starter**
4. Click **Activate plan** on the new restaurant row.
5. In the modal, verify **Plan tier** = Starter, **Billing** = Monthly.
6. Click **Activate**.

**Expected:**
- Row shows "Edit plan" instead of "Activate plan".
- Plan label shows "Starter Plan" or "Starter".
- `plan.isActive` = true in database (optional API check).

---

## TC-2: Starter Plan — Blocked Features (API 403)

**Objective:** Verify that Starter plan returns 403 for Growth-only API endpoints.

**Setup:** Restaurant with **Starter** plan, active. Owner logged in.

**Steps (use browser DevTools Network tab or API client):**

| # | Endpoint | Method | Expected |
|---|----------|--------|----------|
| 1 | `/api/v1/restaurants/:id/analytics/overview` | GET | 403 "Upgrade to Growth plan..." |
| 2 | `/api/v1/restaurants/:id/waitlist` | GET | 403 |
| 3 | `/api/v1/restaurants/:id/menu/import-csv` | POST | 403 |
| 4 | `/api/v1/restaurants/:id/menu/intelligence` | GET | 403 |
| 5 | `/api/v1/restaurants/:id/menu/upsell-intelligence` | GET | 403 |
| 6 | `PATCH /api/v1/restaurants/:id/me` (body: payment-config update) | PATCH | 403 |
| 7 | `GET /api/v1/restaurants/:id/inventory/dashboard` | GET | 403 |
| 8 | `GET /api/v1/restaurants/:id/shifts` or `POST .../shifts/close` | GET/POST | 403 |

**Note:** Replace `:id` with actual restaurant ID. Ensure `Authorization: Bearer <owner_token>` header.

---

## TC-3: Starter Plan — Hidden Nav Items (UI)

**Objective:** Verify sidebar hides Growth-only links for Starter plan.

**Setup:** Restaurant with **Starter** plan, active. Owner logged in at dashboard.

**Steps:**
1. Go to Dashboard (`/dashboard`).
2. Inspect sidebar navigation.

**Expected — These links must NOT appear:**
- Analytics
- Inventory
- Shift Reports
- Payments (online payments)
- Riders (delivery)
- Waiter upsell / Counter upsell
- Upsell settings
- Menu Intelligence

**Expected — These links must appear:**
- Dashboard, Kitchen, Table map, Take order, Orders
- Menu (basic), Service slots, Offers, Tables
- Team, Reviews, Complaints
- Marketing (push — Starter includes push)
- Settings, Setup, Kitchen settings

---

## TC-4: Starter Plan — Dashboard Upgrade Prompt (Restaurant)

**Objective:** Verify upgrade banner and "What you get" descriptions for Restaurant Starter.

**Setup:** Restaurant with **Starter** plan, segment = restro (or not cafe).

**Steps:**
1. Log in as Owner.
2. Go to Dashboard (`/dashboard`).

**Expected:**
- Blue banner: "Upgrade to Growth for Analytics, AI Mood, Delivery and weekly digest."
- "What you get:" section with bullet points for:
  - Analytics ( Revenue, order volume, dish performance... )
  - Mood ( AI suggests dishes based on customer mood... )
  - Digest ( Weekly AI briefing... )
  - Delivery ( COD delivery orders... )
  - Waitlist ( Queue management... )
  - Group Order ( Shared cart... )
  - Invoice ( GST-compliant PDF... )

---

## TC-5: Starter Plan — Dashboard Upgrade Prompt (Cafe)

**Objective:** Verify upgrade banner for Cafe Starter plan.

**Setup:** Restaurant with **Starter** plan (or Cafe Starter template), segment = **cafe**.

**Steps:**
1. Log in as Owner.
2. Go to Dashboard.

**Expected:**
- Blue banner: "Upgrade to Cafe Growth for Analytics, Upsell, Online payments and more."
- "What you get:" section with bullets for:
  - Analytics, Upsell, Online payments, CSV import, Inventory, Shift reports

---

## TC-6: Growth Plan — All Growth Features Accessible

**Objective:** Verify Growth plan can access all Growth features.

**Setup:** Superadmin changes plan to **Growth** and activates. Owner logged in.

**Steps:**
1. (Superadmin) Edit plan → select **Growth** → Activate.
2. (Owner) Refresh dashboard. Log in if needed.
3. Verify sidebar shows: Analytics, Inventory, Shift Reports, Payments, Riders, Marketing, Waiter upsell, Upsell settings, Menu Intelligence.
4. Visit each:
   - `/analytics` — overview loads
   - `/inventory` — inventory dashboard loads
   - `/shift-reports` — shift reports page loads
   - `/payments` — payment settings load
   - `/riders` — riders page loads
   - `/marketing` — marketing / push page loads
   - `/menu/upsell` — upsell page loads
   - `/upsell-settings` — upsell settings load
   - `/menu/intelligence` — menu intelligence loads
5. No upgrade banner on Dashboard (or minimal).

**Expected:** All pages load without 403. No blocking upgrade messages for these features.

---

## TC-7: Custom Plan — Feature Overrides

**Objective:** Verify custom tier with featureOverrides correctly gates features.

**Setup:** Superadmin creates or edits a restaurant with **Custom** plan.

**Steps:**
1. (Superadmin) Restaurants → Edit plan on a restaurant.
2. Select **Plan tier** = Custom.
3. In Features checkboxes, enable only:
   - Analytics
   - Upsell
   - Inventory
4. Optionally set Custom plan label (e.g. "Cafe-style custom") and Monthly price.
5. Activate.
6. (Owner) Log in and check:
   - Sidebar shows: Analytics, Upsell settings, Waiter upsell, Inventory.
   - Sidebar does NOT show: Riders (delivery), Marketing (push), Shift Reports, Payments.
7. Try API:
   - `GET /analytics/overview` — 200
   - `GET /inventory/dashboard` — 200
   - `GET /waitlist` — 403
   - `GET /shift/report` — 403

**Expected:** Only enabled features work. Disabled features return 403 and are hidden in nav.

---

## TC-8: Cafe Growth Template — Correct Feature Set

**Objective:** Verify Cafe Growth template does NOT include AI, Delivery, Waitlist, Invoice.

**Setup:** Superadmin uses **Cafe Growth** template (planTemplateKey = cafe_growth).

**Steps:**
1. (Superadmin) Edit plan → select template **Cafe Growth** (or segment Cafe + template).
2. Activate plan.
3. (Owner) Log in. Segment = cafe.
4. Verify:
   - Sidebar shows: Analytics, Inventory, Shift Reports, Upsell, Menu Intelligence, Payments.
   - Sidebar does NOT show: Riders, Marketing (push), Room service, Captain, Rooms.
5. Customer PWA: Open menu. Mood step and Menu Chat should NOT appear (no moodEnabled).
6. API: `POST /restaurants/:id/mood-suggestions` — 403 or mood disabled in menu response.

**Expected:** Cafe Growth has analytics, upsell, inventory, etc., but NOT mood, digest, delivery, waitlist, group order, invoice.

---

## TC-9: Superadmin Plan Modal — Feature Tooltips

**Objective:** Verify feature checkboxes show descriptions on hover.

**Setup:** Superadmin on Edit plan modal, tier = Custom.

**Steps:**
1. Restaurants → Edit plan → Plan tier = Custom.
2. Hover over feature labels (e.g. "Mood engine", "Analytics dashboard", "Delivery orders").
3. Check for tooltip (browser `title` attribute).

**Expected:** Each feature shows a short description on hover (e.g. "AI suggests dishes based on customer mood picked at start of order.").

---

## TC-10: Website Pricing — Restaurant Plans

**Objective:** Verify marketing website pricing page shows correct Restaurant plan features.

**Steps:**
1. Open marketing website (e.g. `/pricing` or pricing section).
2. Ensure segment is Restaurant (not Cafe/QSR) if there's a toggle.
3. Check Growth plan card.

**Expected:**
- Growth features include: AI Mood + Menu Chat + Digest, COD Delivery, Group ordering, Full analytics, Waitlist, Invoice PDF + Web Push, CSV import, Unlimited tables.
- No incorrect claims.
4. Hover over feature names in comparison table.

**Expected:** Tooltips with short descriptions appear.

---

## TC-11: Website Pricing — Cafe Plans

**Objective:** Verify Cafe plans do NOT show AI Mood for Cafe Growth.

**Steps:**
1. Open marketing website pricing (Cafe / QSR segment if available).
2. Check Cafe Growth plan card.

**Expected:**
- Features: Full analytics + upsell ROI, CSV import + online payments, Inventory + repeat customer, Web Push + shift reports, Unlimited tables/spots.
- **Not included** (excluded list): AI features (Mood, Menu Chat, Digest), Delivery, Waitlist, Invoice PDF, Group orders.
- Tagline: "Unlimited · Analytics + upsell" (not "AI + combos").
3. If there's a comparison table for Cafe, verify disclaimer: "Cafe Growth does not include AI (Mood, Menu Chat, Digest)..."

---

## TC-12: Table Limit — Starter vs Growth

**Objective:** Verify table limit enforcement.

**Setup:** Two restaurants — one Starter (15 tables), one Growth (unlimited).

**Steps:**
1. (Starter) Add tables up to 15. Try adding 16th table.
2. (Growth) Add tables. Verify no hard limit at 15.

**Expected:**
- Starter: Blocked at 15 tables (UI or API error).
- Growth: Can add more than 15 tables.

---

## TC-13: PWA — Mood & Menu Chat (Growth Only)

**Objective:** Verify Customer PWA shows Mood and Menu Chat only when restaurant has Growth+ and mood enabled.

**Setup:**
- Restaurant A: Starter. Restaurant B: Growth.
- Create table + menu item for each.

**Steps:**
1. Open PWA for Restaurant A. Scan/enter table. Go through "Who's dining?"
2. Check if Mood step appears before menu.
3. Open menu. Check for Menu Chat floating button.
4. Repeat for Restaurant B (Growth).

**Expected:**
- Restaurant A: No Mood step. No Menu Chat button (or disabled).
- Restaurant B: Mood step and Menu Chat visible and functional.

---

## TC-14: Invoice PDF (Growth Only)

**Objective:** Verify Invoice PDF requires Growth plan.

**Setup:** Starter plan restaurant with active table session and order.

**Steps:**
1. (Owner) Go to Tables. Select a table with closed/served order.
2. Try to generate Invoice PDF (or email invoice, print invoice).

**Expected:** 403 or UI blocks with upgrade message. (Starter has split bill but not invoice PDF.)

---

## TC-15: Plan Expired Banner

**Objective:** Verify plan expiry blocks access appropriately.

**Setup:** Superadmin sets `plan.currentPeriodEndsAt` to a past date for a restaurant. `plan.isActive` can stay true or false per implementation.

**Steps:**
1. Owner logs in.
2. Try accessing dashboard, analytics, or other protected routes.

**Expected:**
- Plan expiry banner visible.
- API returns 403 with code `PLAN_EXPIRED` for protected routes (if implemented).
- Owner cannot use Growth features.

---

## Test Matrix Summary

| Plan      | Analytics | Inventory | Waitlist | Delivery | Mood/Chat | Invoice | Upsell | Menu Intelligence |
|-----------|-----------|-----------|----------|----------|-----------|---------|--------|-------------------|
| Starter   | No        | No        | No       | No       | No        | No      | No     | No                |
| Growth    | Yes       | Yes       | Yes      | Yes      | Yes       | Yes     | Yes    | Yes               |
| Cafe Growth | Yes     | Yes       | No       | No       | No        | No      | Yes    | Yes               |
| Custom    | Per override | Per override | Per override | Per override | Per override | Per override | Per override | Per override |

---

## Notes for Tester

- Use a fresh restaurant per scenario when possible to avoid state conflicts.
- For API tests, obtain JWT via login or use browser DevTools → copy from localStorage `tableos-auth` → `token`.
- If tests run against staging/production, ensure test restaurants are created in a dedicated org or flagged for cleanup.
- Document any failures with: plan tier, segment, user role, endpoint or page, actual vs expected result.
