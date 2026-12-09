# RestroBomb — Full Project End-to-End Test Cases

Manual test cases for the entire RestroBomb platform. Covers Superadmin, Owner Dashboard, Staff (Manager, Kitchen, Cashier, Captain), Customer PWA, Fleet PWA, and all feature modules.

---

## Prerequisites

| Component | Default URL | Port |
|-----------|-------------|------|
| Server (API + Socket.IO) | http://localhost:5000 | 5000 |
| Client (Dashboard) | http://localhost:5173 | 5173 |
| Customer PWA | http://localhost:5174 | 5174 |
| Fleet PWA | http://localhost:5175 | 5175 |
| Marketing Website | (if applicable) | — |

- MongoDB running, superadmin seeded: `cd server && npm run seed`
- Create `e2e/.env.e2e` from `.env.e2e.example` — set `E2E_API_BASE_URL`, `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA`, `E2E_BASE_URL_FLEET` (optional)
- Superadmin credentials from `server/.env`: `SUPERADMIN_USERNAME`, `SUPERADMIN_PASSWORD`

---

# SECTION A: Authentication & Access

## TC-A1: Owner Login
**Steps:** Go to `/login` → Select Owner → Enter email + password → Log in.  
**Expected:** Redirect to `/dashboard` or `/onboarding` (if not onboarded).

## TC-A2: Manager Login
**Steps:** Select Manager role → Enter manager email + password → Log in.  
**Expected:** Redirect to `/dashboard`. Sidebar shows manager-appropriate links.

## TC-A3: Kitchen Login
**Steps:** Select Kitchen role → Enter kitchen email + password → Log in.  
**Expected:** Redirect to `/kitchen` only. No access to other dashboard pages.

## TC-A4: Cashier Login
**Steps:** Select Cashier role → Enter cashier email + password → Log in.  
**Expected:** Redirect to Tables or Table map. Limited to billing/close-session flows.

## TC-A5: Superadmin Login
**Steps:** Go to `/superadmin/login` → Enter superadmin username + password → Log in.  
**Expected:** Redirect to Superadmin dashboard (restaurants, complaints, leads).

## TC-A6: Forgot Password
**Steps:** Click "Forgot password" → Enter owner email → Submit.  
**Expected:** OTP sent (if SMTP configured) or success message.

## TC-A7: Invalid Credentials
**Steps:** Enter wrong password.  
**Expected:** Error message. No redirect.

---

# SECTION B: Superadmin

## TC-B1: Create Restaurant
**Steps:** Superadmin → Restaurants → Create restaurant. Fill owner (name, email, phone, password), restaurant (name, city, address), plan tier (Starter/Growth/Pro/Custom), segment (optional).  
**Expected:** Restaurant created. Owner credentials emailed (if SMTP configured).

## TC-B2: Activate Plan
**Steps:** On restaurant row → Activate plan → Select tier, billing, trial → Activate.  
**Expected:** Row shows "Edit plan". Plan active.

## TC-B3: Edit Plan (Custom + Feature Overrides)
**Steps:** Edit plan → Tier = Custom → Toggle feature checkboxes → Set custom label, price → Activate.  
**Expected:** Only selected features available to owner. Tooltips on feature labels (hover).

## TC-B4: Suspend Restaurant
**Steps:** Edit plan or restaurant → Suspend.  
**Expected:** `isSuspended = true`. Owner/staff cannot access.

## TC-B5: Complaints Queue
**Steps:** Superadmin → Complaints. View/list complaints across platform.  
**Expected:** Complaints list loads. Filter/search works.

## TC-B6: Leads CRM
**Steps:** Superadmin → Leads. View lead submissions.  
**Expected:** Leads list. Status pipeline (New → Contacted → Demo → Converted).

---

# SECTION C: Owner — Onboarding

## TC-C1: Initial Onboarding (Restaurant)
**Steps:** New owner logs in → Onboarding wizard. Step 1: Restaurant name, logo. Step 2: Add tables (count, zones). Step 3: Printer config. Step 4: Download QR codes.  
**Expected:** All steps complete. Tables created. QR codes downloadable.

## TC-C2: Initial Onboarding (Cafe)
**Steps:** Owner of cafe-segment restaurant → Onboarding. Steps: Cafe name, Ordering spots (counter QR), Printer, Download QR, Try it yourself.  
**Expected:** Spots created. Cafe mode enabled. Labels: "Spots", "Pickup Board".

---

# SECTION D: Menu & Tables

## TC-D1: Add Menu Item
**Steps:** Menu → Add item → Category, Name, Price, Image (optional), Variants (AC/Non-AC, Half/Full).  
**Expected:** Item saved. Visible in menu list and on Customer PWA.

## TC-D2: Edit / Delete Menu Item
**Steps:** Click item → Edit or Delete.  
**Expected:** Changes persist. Deleted item not on PWA.

## TC-D3: CSV Import (Growth+)
**Steps:** Menu → Import CSV → Upload file.  
**Expected:** Items imported. Validation errors shown if any.

## TC-D4: Add Table
**Steps:** Tables (or Setup) → Add table → Table number, zone (AC/Non-AC).  
**Expected:** Table created. QR code available.

## TC-D5: Print QR Codes
**Steps:** Tables → Print QR (single or all).  
**Expected:** QR opens order URL: `/r/:restaurantId/t/:tableToken`.

## TC-D6: Service Slots
**Steps:** Menu → Service slots → Add slot (name, start, end).  
**Expected:** Slots saved. PWA respects availability.

## TC-D7: Menu Intelligence (Growth+)
**Steps:** Menu → Menu Intelligence.  
**Expected:** Category balance, price gaps, pairing opportunities, segment-specific validations (cafe: beverage types; QSR: sides).

---

# SECTION E: Staff Management

## TC-E1: Add Manager
**Steps:** Owner → Staff → Add staff → Email, Password, Role = Manager.  
**Expected:** Manager created. Manager can log in.

## TC-E2: Add Kitchen
**Steps:** Owner or Manager → Staff → Add staff → Role = Kitchen.  
**Expected:** Kitchen can log in. Redirected to `/kitchen` only.

## TC-E3: Add Cashier
**Steps:** Add staff → Role = Cashier.  
**Expected:** Cashier sees Tables and Table map. Can close sessions, view bills.

## TC-E4: Add Captain (Pro+)
**Steps:** Add staff → Role = Captain.  
**Expected:** Captain can access `/captain` — room order approval queue.

## TC-E5: Add Supervisor (Growth+)
**Steps:** Add staff → Role = Supervisor.  
**Expected:** Supervisor has broader access than kitchen (table map, take order).

---

# SECTION F: Customer PWA — Dine-in Flow (Happy Path)

## TC-F1: Scan Table QR → Session Start
**Steps:** Open PWA at `/r/:restaurantId/t/:tableToken` (or scan QR).  
**Expected:** "Who's dining?" modal. Skip or enter name/phone. Session starts.

## TC-F2: Mood Step (Growth+)
**Steps:** After who-dining, if restaurant has mood: "What's your vibe?" cards.  
**Expected:** Select mood or Skip. Mood influences suggestions.

## TC-F3: Browse Menu → Add to Cart
**Steps:** View categories → Tap item → Add to cart (with variant if any).  
**Expected:** Cart count updates. Item in cart.

## TC-F4: Checkout Suggestions (Growth+)
**Steps:** Go to Cart tab. View "You might also like" or upsell cards.  
**Expected:** Suggestions shown. Add more or Place order.

## TC-F5: Place Order
**Steps:** Cart → Place order.  
**Expected:** Order confirmation. Order number (ORD-XXXX) shown. Status: Received.

## TC-F6: Order Status Updates (Real-time)
**Steps:** Kitchen marks Preparing → Ready.  
**Expected:** PWA updates status via Socket.IO (or polling). Customer sees Preparing → Ready → Served.

## TC-F7: Bill Request
**Steps:** After served → Bill requested.  
**Expected:** Bill request sent. Owner/staff sees indicator on table map.

## TC-F8: Close Session
**Steps:** Owner/Staff → Tables → Close session for table.  
**Expected:** Session closed. Customer PWA shows "Goodbye" / "Scan again to order" (socket `session:closed`).

## TC-F9: Session Recovery
**Steps:** Customer had tab open, session closed by staff. Customer returns, opens same URL.  
**Expected:** "Session ended" or recovery flow. No stale cart.

---

# SECTION G: Kitchen Display

## TC-G1: Receive Order (Socket)
**Steps:** Customer places order.  
**Expected:** Kitchen display shows new order within seconds (Socket `order:new`).

## TC-G2: Update Status (Received → Preparing → Ready)
**Steps:** Kitchen → Click order → Preparing → Ready.  
**Expected:** Status updates. Customer PWA reflects change.

## TC-G3: Cafe Mode (Batch by Item)
**Steps:** Cafe segment → Kitchen. View "Make Next" / batch view.  
**Expected:** Identical items grouped (e.g. "Cappuccino x4"). Singles view for one-offs.

## TC-G4: Wave KDS (Growth+ Restaurant)
**Steps:** Restaurant with wave mode → Kitchen. Multiple courses.  
**Expected:** Starters → Mains → Drinks flow. Auto-fire buffer.

---

# SECTION H: Orders & Table Map

## TC-H1: View Orders
**Steps:** Owner/Manager → Orders.  
**Expected:** Order list. Filter by status, date.

## TC-H2: Table Map — Live View
**Steps:** Table map → View tables.  
**Expected:** Tables with occupancy. Active orders per table.

## TC-H3: Assign Rider (Growth+ Delivery)
**Steps:** Delivery order in list → Assign rider.  
**Expected:** Rider assigned. Fleet PWA shows order.

## TC-H4: Split Bill (Growth+)
**Steps:** Table with order → Split bill.  
**Expected:** Split flow. Multiple payment entries.

---

# SECTION I: Take Order (Manual / Counter)

## TC-I1: Counter Order (Cafe)
**Steps:** Take order → Select "Counter" mode → Add items → Place order (no table).  
**Expected:** Order created. Token number for pickup. Kitchen receives.

## TC-I2: Table Order (Manual)
**Steps:** Take order → Select table → Add items → Place order.  
**Expected:** Order linked to table. Table map shows active order.

---

# SECTION J: Delivery Flow (Growth+)

## TC-J1: Enable Delivery
**Steps:** Settings → Enable delivery. Set radius, charge, min order.  
**Expected:** Delivery link available. PWA delivery route works.

## TC-J2: Customer — Delivery Order
**Steps:** Open `/r/:restaurantId/delivery` → Add items → Enter address, landmark, phone → Place order (COD or online).  
**Expected:** Order created with type=delivery. Rider assignable.

## TC-J3: Rider Assignment
**Steps:** Owner → Riders → Add rider (phone, fleet password). Orders → Assign rider to delivery order.  
**Expected:** Rider sees order in Fleet PWA.

---

# SECTION K: Fleet PWA (Riders)

## TC-K1: Rider Login
**Steps:** Fleet PWA `/login` → Phone + password (fleet app password set by owner).  
**Expected:** Redirect to deliveries list.

## TC-K2: View Assigned Orders
**Steps:** Rider logged in.  
**Expected:** List of delivery orders assigned to this rider.

## TC-K3: Update Delivery Status
**Steps:** Order detail → Mark "Out for delivery" → "Delivered".  
**Expected:** Status updates. Customer PWA shows delivered.

---

# SECTION L: Group Order (Growth+)

## TC-L1: Start Group
**Steps:** Customer on dine-in PWA → Start group order.  
**Expected:** 6-digit code + share link. Group created.

## TC-L2: Join Group
**Steps:** Second customer uses join link or enters code. Add items to cart.  
**Expected:** Shared cart. Real-time sync (Socket `group:cart_updated`).

## TC-L3: Group Checkout
**Steps:** Group creator places order.  
**Expected:** Single order with all members' items.

---

# SECTION M: Waitlist (Growth+)

## TC-M1: Join Waitlist (Customer)
**Steps:** Open `/w/:restaurantId` → Enter name, phone, party size → Join.  
**Expected:** Queue position shown. Entry in waitlist.

## TC-M2: Assign Table (Owner)
**Steps:** Table map → Waitlist tab → Assign table to waitlist entry.  
**Expected:** Entry removed from waitlist. Customer can order at table (or get notified).

## TC-M3: Merged Tables
**Steps:** Table map → Merge tables for large group.  
**Expected:** Combined table. Single session for merged tables.

---

# SECTION N: Room Service (Pro+)

## TC-N1: Add Room
**Steps:** Owner → Rooms → Add room (number, floor).  
**Expected:** Room created. Room QR for guests.

## TC-N2: Guest Orders (Room QR)
**Steps:** Guest scans room QR → Adds items → Places order.  
**Expected:** Order goes to Captain queue (pending approval).

## TC-N3: Captain Approve/Reject
**Steps:** Captain → Pending room orders → Approve or Reject.  
**Expected:** Approved → Kitchen receives. Rejected → Guest notified.

## TC-N4: Room Orders List
**Steps:** Owner → Room orders.  
**Expected:** List of room orders with status.

---

# SECTION O: Analytics (Growth+)

## TC-O1: Overview
**Steps:** Analytics → Overview. Select date range.  
**Expected:** Revenue, orders, trends.

## TC-O2: Revenue
**Steps:** Analytics → Revenue.  
**Expected:** Revenue breakdown by date.

## TC-O3: Dishes
**Steps:** Analytics → Dishes.  
**Expected:** Dish performance, bestsellers.

## TC-O4: Profitability (Pro+)
**Steps:** Analytics → Profitability (if Pro).  
**Expected:** Per-dish cost, margin.

---

# SECTION P: Inventory (Growth+)

## TC-P1: Ingredients
**Steps:** Inventory → Ingredients → Add ingredient (name, unit, stock).  
**Expected:** Ingredient saved.

## TC-P2: Recipes
**Steps:** Inventory → Recipes → Add recipe (item, ingredients, quantities).  
**Expected:** Recipe links item to ingredients.

## TC-P3: Purchase Orders
**Steps:** Inventory → Purchase orders → Create PO.  
**Expected:** PO created. Receive flow.

## TC-P4: Waste Logs
**Steps:** Inventory → Waste → Log waste.  
**Expected:** Waste recorded.

---

# SECTION Q: Shift Reports (Growth+)

## TC-Q1: Close Shift
**Steps:** Shift reports → Close shift.  
**Expected:** Z-Report generated. Shift closed.

## TC-Q2: View Shifts
**Steps:** Shift reports → View past shifts.  
**Expected:** Shift list with totals.

---

# SECTION R: Reviews & Complaints

## TC-R1: Customer Submits Review
**Steps:** After order served → PWA prompts review. Rate dishes, submit.  
**Expected:** Review saved. Owner sees in Reviews page.

## TC-R2: Owner Replies to Review
**Steps:** Reviews → Select review → Reply.  
**Expected:** Reply saved. Visible on PWA if applicable.

## TC-R3: Customer Submits Complaint
**Steps:** PWA → More → Complaints → Submit.  
**Expected:** Complaint created. Owner sees in Complaints.

## TC-R4: Owner Resolves Complaint
**Steps:** Complaints → Update status, add note.  
**Expected:** Complaint marked resolved.

---

# SECTION S: Marketing & Push (Growth+ for marketing campaigns; Starter has push for order status)

## TC-S1: Send Marketing Push
**Steps:** Marketing → Compose push → Send.  
**Expected:** Push sent to subscribed devices (requires Growth+ for marketing feature).

## TC-S2: Customer Opt-in (PWA)
**Steps:** Customer allows notifications on PWA.  
**Expected:** Subscription saved. Order status pushes received.

---

# SECTION T: Payments

## TC-T1: Payment Config (Growth+)
**Steps:** Payments → Configure Razorpay/Cashfree/PhonePe.  
**Expected:** Gateway configured. Online payment available on PWA.

## TC-T2: Invoice PDF (Growth+)
**Steps:** Tables → Table with order → Generate Invoice PDF.  
**Expected:** PDF generated. GST-compliant.

---

# SECTION U: Offers & Combos

## TC-U1: Create Offer
**Steps:** Offers → Add offer (name, discount, items).  
**Expected:** Offer saved. Applicable at checkout.

## TC-U2: Create Combo
**Steps:** Offers → Combo (items, combo price).  
**Expected:** Combo available. "Make it a combo?" on PWA cart.

## TC-U3: Combo Flow (PWA)
**Steps:** Add combo item to cart → "Make it a combo?" prompt → Yes, upgrade.  
**Expected:** Combo applied. Price reduced.

---

# SECTION V: Settings

## TC-V1: General Settings
**Steps:** Settings → Update restaurant name, address, timezone.  
**Expected:** Changes saved.

## TC-V2: Kitchen Settings
**Steps:** Kitchen settings → Cafe mode, rail mode, stations, auto-fire buffer.  
**Expected:** KDS behavior updated.

## TC-V3: Upsell Settings
**Steps:** Upsell settings → Aggressiveness, max suggestions, exclusions.  
**Expected:** PWA suggestions reflect settings.

---

# SECTION W: Plan Gating

See **`TEST-CASES-PRICING-PLAN-GATING.md`** for detailed plan-gating test cases. Summary:

| Plan | Blocked | Allowed |
|------|---------|---------|
| Starter | Analytics, Inventory, Waitlist, Delivery, Mood, Invoice, Upsell, Menu Intelligence, Shift Reports, Payments | Menu, Tables, Kitchen, Reviews, Complaints, Push (order), Split bill |
| Growth | Pro features (Menu Matrix, Captain, etc.) | All Growth features |
| Cafe Growth | AI, Delivery, Waitlist, Invoice, Group | Analytics, Upsell, Inventory, etc. |

---

# SECTION X: PWA & Install

## TC-X1: PWA Install Prompt
**Steps:** Open PWA in browser (Chrome) → Install prompt appears.  
**Expected:** "Add to Home Screen" or install banner.

## TC-X2: Standalone Mode
**Steps:** Install PWA → Open from home screen.  
**Expected:** Runs standalone (no browser chrome).

---

# SECTION Y: Website / Lead Form

## TC-Y1: Lead Form Submit
**Steps:** Marketing website → Lead form → Enter name, email, phone, restaurant name → Submit.  
**Expected:** Lead created. Superadmin sees in Leads.

## TC-Y2: Pricing Page
**Steps:** Website → Pricing. Check Restaurant vs Cafe plans.  
**Expected:** Correct features per plan. Cafe Growth excludes AI.

---

# SECTION Z: Edge Cases & Error Handling

## TC-Z1: Expired Plan
**Steps:** Set `plan.currentPeriodEndsAt` in past. Owner logs in.  
**Expected:** Plan expiry banner. Blocked from Growth features.

## TC-Z2: Suspended Restaurant
**Steps:** Superadmin suspends restaurant. Owner logs in.  
**Expected:** Access blocked or limited.

## TC-Z3: Invalid Table Token
**Steps:** Open PWA with invalid table token.  
**Expected:** Error message. No crash.

## TC-Z4: Offline (PWA)
**Steps:** Disconnect network. Open installed PWA.  
**Expected:** Cached content or offline message. No crash.

---

# Test Execution Checklist

Use this to track progress:

| Section | Test IDs | Status |
|---------|----------|--------|
| A | TC-A1 to TC-A7 | |
| B | TC-B1 to TC-B6 | |
| C | TC-C1, TC-C2 | |
| D | TC-D1 to TC-D7 | |
| E | TC-E1 to TC-E5 | |
| F | TC-F1 to TC-F9 | |
| G | TC-G1 to TC-G4 | |
| H | TC-H1 to TC-H4 | |
| I | TC-I1, TC-I2 | |
| J | TC-J1 to TC-J3 | |
| K | TC-K1 to TC-K3 | |
| L | TC-L1 to TC-L3 | |
| M | TC-M1 to TC-M3 | |
| N | TC-N1 to TC-N4 | |
| O | TC-O1 to TC-O4 | |
| P | TC-P1 to TC-P4 | |
| Q | TC-Q1, TC-Q2 | |
| R | TC-R1 to TC-R4 | |
| S | TC-S1, TC-S2 | |
| T | TC-T1, TC-T2 | |
| U | TC-U1 to TC-U3 | |
| V | TC-V1 to TC-V3 | |
| W | See separate doc | |
| X | TC-X1, TC-X2 | |
| Y | TC-Y1, TC-Y2 | |
| Z | TC-Z1 to TC-Z4 | |

---

# Notes for Tester

- **Plan requirements:** Many tests need Growth+ or Pro. Use Superadmin to set plan before testing.
- **Segment:** Cafe vs Restaurant changes labels and some flows. Set segment when creating restaurant.
- **JWT for API:** Copy from `localStorage` key `tableos-auth` → `token` for manual API calls.
- **Fleet token:** `localStorage` key `fleet_token` for rider app.
- **Document failures:** Include test ID, steps, expected vs actual, screenshot if helpful.
