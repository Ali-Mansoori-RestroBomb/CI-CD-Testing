# Orders Page Overhaul + Customer Module — Design Spec

## Problem

### Orders Page
The current `OrdersPage.jsx` has 6 bugs/issues:
1. **CRASH**: `<Input />` component used (line 331) but never imported — custom date range crashes the page
2. **Summary never loads**: Summary state and UI exist but `fetchSummary` never calls `GET /orders/summary`
3. **Null crash**: `summary.countsByTab` accessed when summary is null — tab counts break
4. **No customer visibility**: Orders don't show `customerName`/`customerPhone` (except rider name on delivery)
5. **No pagination**: Hard-coded `limit: 100`, no way to load more
6. **No search**: Can't search by customer name, phone, or order number

### Customer Module
No owner-facing customer page exists. The `Customer` model and public API endpoints exist (identify, suggestions, history), but owners have zero visibility into their customer data.

## Scope

Two independent parts, built in sequence:

- **Part 1**: Orders page overhaul (frontend only, no backend changes)
- **Part 2**: Customer module (backend + frontend)

---

## Part 1: Orders Page Overhaul

### Bug Fixes

1. Replace `<Input />` with native `<input>` element (rest of page uses native inputs)
2. Add `useEffect` to call `GET /restaurants/{restaurantId}/orders/summary` with date range params, populate summary state
3. Guard `summary.countsByTab` with optional chaining, show 0 counts while loading
4. Show `customerName` and `customerPhone` from Order model on every order row/card
5. Replace `limit: 100` with paginated fetch: 25 per page, `skip` + `limit` params
6. Add search input filtering by `customerName`, `customerPhone`, or `orderNumber`

### Layout: Hybrid Table/Card

**Header area:**
- Title "Orders" + count subtitle
- Search bar (right-aligned) — searches customer name, phone, order number
- Type tabs below: All, Dine-in, Delivery, Counter, Room (with counts from summary)
- Filter row: Date range presets (Today, Yesterday, This week, This month, Custom) + Status filter dropdown + Table/Card toggle button (right-aligned)

**Summary bar:**
- Metric cards: Total Orders, Revenue, Avg Order Value, Top Item, breakdown by type
- Collapsible via Show/Hide toggle (existing UX preserved)
- Actually fetches data from `/orders/summary` API

**Table view (default):**
- Columns: Order #, Customer, Items, Total, Status, Action
- **Order #**: Bold `#ORD-XXXX` or `Token #X` for counter
- **Customer**: Name on top line, context below (e.g., "Table 5 · Dine-in" or "Delivery · Sector 21" or "Counter · Takeaway")
- **Items**: Truncated item list (e.g., "Paneer Tikka, Naan ×2, +1 more")
- **Total**: Bold ₹ amount
- **Status**: Colored badge — received=blue, preparing=amber, ready=green, served=gray, delivered=green, cancelled=red
- **Action**: Single button for next logical status transition. For delivery without rider: rider assignment dropdown. For delivery with rider: "Out for delivery" button
- Click row → opens OrderDetailDrawer

**Card view (toggle):**
- Responsive grid (2-3 columns)
- Each card: order #, status badge, customer + context, item list, total, action button
- Same click → OrderDetailDrawer

**OrderDetailDrawer (new component):**
- Right-side slide-in drawer (same pattern as LeadDetailDrawer)
- Full order info: order number, type, status, customer name/phone, table/room/delivery info
- All items with modifiers, variants, special instructions
- Payment details (method, status, amount)
- Order timeline (created → received → preparing → ready → served timestamps)
- Print options (LAN/USB/Bluetooth/Browser based on restaurant settings)
- Status action buttons

**Pagination:**
- Bottom bar: "Showing 1-25 of 156" + Prev/Next with page numbers
- 25 orders per page

**Real-time:**
- Socket listeners `order:new` and `order:updated` preserved — auto-refresh current page data

### Files Changed (Part 1)

| File | Change |
|------|--------|
| `client/src/pages/owner/OrdersPage.jsx` | Full rewrite |
| `client/src/pages/owner/OrderDetailDrawer.jsx` | New file |

No backend changes needed — all APIs already exist and support the required params.

---

## Part 2: Customer Module

### Backend

**Model enhancement — `server/src/models/Customer.js`:**

Add fields to existing schema:
- `tags` — `[String]`, default `[]`. Owner-defined labels (e.g., "VIP", "Corporate", "Difficult")
- `notes` — Array of `{ body: String, addedBy: ObjectId(ref Staff), addedByName: String, timestamp: Date }`
- `totalSpend` — `Number`, default `0`. Updated on each order completion

**Segment** — computed at query time, not stored:
- **New**: 1 order
- **Regular**: 2-5 orders
- **VIP**: 6+ orders
- **Churned**: No visit in 60+ days

**New controller — `server/src/controllers/customer.controller.js`:**

| Function | Purpose |
|----------|---------|
| `listCustomers(req, res)` | Paginated list with search (name/phone), sort (lastSeenAt, orderCount, totalSpend), segment filter. Aggregates totalSpend from Order collection if not cached. Returns: `{ customers, total, page, pages }` |
| `getCustomerDetail(req, res)` | Full profile + last 20 orders + notes + favorite items (top 5 by frequency). Returns: `{ customer, orders, favoriteItems, stats }` |
| `updateCustomer(req, res)` | Update tags array |
| `addCustomerNote(req, res)` | Add timestamped note with `addedBy` from `req.user` |
| `exportCustomers(req, res)` | CSV download: Name, Phone, Orders, Total Spend, Last Visit, Segment, Tags |

**New routes — `server/src/routes/customer.routes.js`:**

Mounted at `/api/v1/restaurants/:restaurantId/customers`

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/` | requireOwnerOrManager | List customers (paginated, searchable) |
| GET | `/export` | requireOwnerOrManager | CSV export |
| GET | `/:customerId` | requireOwnerOrManager | Customer detail + orders |
| PATCH | `/:customerId` | requireOwnerOrManager | Update tags |
| POST | `/:customerId/notes` | requireOwnerOrManager | Add note |

**App.js mount:**
```javascript
import customerRoutes from './routes/customer.routes.js';
app.use('/api/v1/restaurants/:restaurantId/customers', requireAuth, customerRoutes);
```

### Frontend

**New page — `client/src/pages/owner/CustomersPage.jsx`:**

- **Summary bar**: Total Customers, New This Month, VIP Count, Churned Count
- **Search**: by name or phone
- **Filters**: Segment (All, New, Regular, VIP, Churned), Tags
- **Table**: Name, Phone, Orders, Total Spend, Last Visit, Segment Badge, Tags, Favorite Item
- **Pagination**: 25 per page
- **Export CSV button**: calls `/customers/export`
- Click row → opens CustomerDetailDrawer

**New drawer — `client/src/pages/owner/CustomerDetailDrawer.jsx`:**

- **Header**: Customer name, phone, segment badge, tags (pill UI with add/remove)
- **Stats row**: Total Orders, Lifetime Spend, Avg Order Value, Days Since Last Visit
- **Favorite items**: Top 5 most ordered items
- **Order history**: Last 20 orders (order #, date, items summary, total, status). Each clickable to open OrderDetailDrawer
- **Tags section**: Add/remove tags with pill UI + input field
- **Notes section**: Add note input + chronological list (body, author, timestamp)
- **Action buttons**: WhatsApp (opens `wa.me/{phone}`), Call (opens `tel:{phone}`)

**Nav integration:**

- `client/src/layouts/OwnerLayout.jsx` — add "Customers" nav link with people icon
- `client/src/App.jsx` — add `/customers` route pointing to CustomersPage

### Files Changed (Part 2)

| File | Change |
|------|--------|
| `server/src/models/Customer.js` | Add tags, notes, totalSpend fields |
| `server/src/controllers/customer.controller.js` | New file |
| `server/src/routes/customer.routes.js` | New file |
| `server/src/app.js` | Mount customer routes |
| `client/src/pages/owner/CustomersPage.jsx` | New file |
| `client/src/pages/owner/CustomerDetailDrawer.jsx` | New file |
| `client/src/layouts/OwnerLayout.jsx` | Add nav link |
| `client/src/App.jsx` | Add route |

---

## Total Files

- **3 modified**: Customer.js model, app.js, OwnerLayout.jsx, App.jsx
- **5 new**: OrderDetailDrawer.jsx, customer.controller.js, customer.routes.js, CustomersPage.jsx, CustomerDetailDrawer.jsx
- **1 rewritten**: OrdersPage.jsx

**No changes to**: Order model, order controller, order routes, Customer PWA, Fleet PWA, Superadmin, KDS, or any existing components.
