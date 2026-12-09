# RestroBomb — Bugs & Enhancements Batch Design

**Date:** 2026-03-21
**Scope:** 4 bug fixes + 8 enhancements across server, client dashboard, and customer PWA

---

## Sub-Project 1: Bug Fixes

### Bug 1 — Customer PWA "View" button crash

**Root cause:** `ItemDetailSheet.jsx` already has defensive defaults for `modifierGroups` (line 24) and `priceVariants` (line 43). The crash likely occurs from a different property access or a parent component passing corrupted item data. The `RouteErrorBoundary` catches the React error → "Something went wrong."

**Fix:**
- Add a **local error boundary** wrapping `ItemDetailSheet` content so that a crash in the detail sheet shows "Unable to load item details" with a close button, instead of crashing the entire page via `RouteErrorBoundary`.
- Audit the `onViewDetail` callback chain in `MenuTab.jsx` and `CustomerSessionLayout.jsx` to ensure the item object passed is always a complete menu item (not a stale reference or partial object).
- Add null guards for any remaining unguarded property accesses (e.g., `item.description`, `item.image`, `item.ratings`).

**Files:** `customer-pwa/src/components/menu/ItemDetailSheet.jsx`, `customer-pwa/src/pages/customer/MenuTab.jsx`

---

### Bug 2 — Ingredient edit BSON error (supplierId)

**Root cause:** Client sends `supplierId: ""` (empty string) on edit. Mongoose can't cast empty string to ObjectId. The `createIngredient()` already handles this with `supplierId: supplierId || undefined` (line 44), but `updateIngredient()` does not — it copies `supplierId` as-is via the allowlist loop.

**Fix (server):** In `updateIngredient()` (`server/src/controllers/inventory.controller.js`), after building the update object, convert empty/falsy `supplierId` to `undefined` (or delete it from the update object).

**Fix (client):** In `InventoryPage.jsx` submit handler, strip `supplierId` from payload if it's an empty string before sending.

**Files:** `server/src/controllers/inventory.controller.js`, `client/src/pages/owner/InventoryPage.jsx`

---

### Bug 3 — Staff role creation: owner only sees "Manager" option

**Root cause:** The **server logic is correct** — owner can create all plan-allowed roles, and only owner can create manager (line 44). The bug is **client-side only** in `StaffPage.jsx` (lines 42-50): when `user.role === 'owner'`, the `roleOptions` array is hardcoded to `[{ value: 'manager', label: 'Manager' }]`, while managers get the full list. This is backwards.

**Fix (client only):** `StaffPage.jsx` — Owner should see ALL plan-allowed roles (manager, kitchen, cashier, supervisor if delivery enabled, captain if room service enabled). Managers should see all EXCEPT `manager`.

**No server change needed.**

**Files:** `client/src/pages/owner/StaffPage.jsx`

---

### Bug 4 — Android "Add to Home Screen" not working (Customer PWA)

**Root cause:** Manual PWA setup (custom `sw.js` + `manifest.json`) doesn't consistently meet Chrome's installability criteria.

**Fix:** Migrate to `vite-plugin-pwa` in `customer-pwa/`:
- Install `vite-plugin-pwa` as a dev dependency in `customer-pwa/package.json`.
- Configure in `vite.config.js` using `injectManifest` strategy to preserve existing push notification handling.
- Create new `customer-pwa/src/sw.js` as the custom service worker source. Must include `precacheAndRoute(self.__WB_MANIFEST)` from workbox-precaching, plus the existing push notification handling migrated from `public/sw.js`.
- Generate proper manifest: name "RestroBomb", icons (192x192, 512x512, maskable), `start_url: "/"`, `scope: "/"`, `display: "standalone"`, theme color `#ea580c`.
- Remove old `public/sw.js` and `public/manifest.json` — plugin generates these.
- Remove manual `<link rel="manifest">` from `index.html` — plugin injects it.
- Keep `InstallPrompt.jsx` UI as-is (already handles Android `beforeinstallprompt` and iOS detection).

**Files:** `customer-pwa/vite.config.js`, `customer-pwa/package.json`, `customer-pwa/index.html`, `customer-pwa/src/InstallPrompt.jsx`, new `customer-pwa/src/sw.js`, remove `customer-pwa/public/sw.js`, remove `customer-pwa/public/manifest.json`

---

## Sub-Project 2: Inventory Enhancements

### Enhancement 1 — Recipe editing UI (owner/manager)

**Server:** The `updateRecipe()` endpoint **already exists** as `PUT /api/v1/restaurants/:restaurantId/inventory/recipes/:recipeId` (inventory.controller.js line 207, inventory.routes.js line 31). It updates `ingredients`, `yield`, and recalculates cost. No server changes needed.

**Note:** The Recipe model has no `name` or `yieldUnit` fields. Recipes are identified by their linked `menuItemId`. Fields available for editing: `ingredients[]` (ingredientId, quantity, unit) and `yield` (number).

**Client:**
- `InventoryPage.jsx` Recipes tab: Add "Edit" button on each recipe card.
- Clicking "Edit" populates the recipe form with existing ingredients and yield.
- Form submit detects edit mode (has `editingRecipeId`) and sends PUT instead of POST.

**Files:** `client/src/pages/owner/InventoryPage.jsx`

---

### Enhancement 2 — Non-chargeable preparations (chutneys, sauces, etc.)

**Concept:** Preparations are recipes that consume inventory ingredients and can be attached to menu items as add-ons. They are optionally chargeable (default: free / ₹0). They do NOT appear as standalone menu items.

**Model: New `Preparation` model** (`server/src/models/Preparation.js`):

The existing Recipe model has `menuItemId` as required with a unique compound index (`restaurantId + menuItemId`), making it unsuitable for preparations (which have no menu item). A separate model is cleaner:

```
{
  restaurantId: ObjectId (ref Restaurant, required),
  name: String (required),
  ingredients: [{ ingredientId: ObjectId, quantity: Number, unit: String }],
  yield: Number (default: 1),
  price: Number (default: 0),  // 0 = complimentary, >0 = charged
  category: String (optional, e.g., "Chutney", "Sauce", "Accompaniment"),
  isActive: Boolean (default: true),
  calculatedCost: Number (default: 0),
}
```

**MenuItem model** (`server/src/models/MenuItem.js`):
- Add `preparationId: { type: ObjectId, ref: 'Preparation' }` to `ModifierOptionSchema`. When present, the add-on's preparation ingredients are deducted on order serve.

**Server endpoints:**
- `GET /api/v1/restaurants/:restaurantId/inventory/preparations` — list all preparations
- `POST /api/v1/restaurants/:restaurantId/inventory/preparations` — create preparation
- `PATCH /api/v1/restaurants/:restaurantId/inventory/preparations/:id` — update
- `DELETE /api/v1/restaurants/:restaurantId/inventory/preparations/:id` — soft delete (isActive: false)

**Stock deduction on order serve:**
- When order status → `served` or `delivered`, for each order item:
  - Deduct ingredients for the menu item's recipe (existing `deductRecipeStock` in `server/src/services/inventory.service.js`)
  - For each selected modifier/add-on that has a `preparationId`, also deduct that preparation's ingredients

**Client (InventoryPage.jsx):**
- New "Preparations" sub-tab alongside Ingredients, Recipes, Suppliers, etc.
- CRUD form: Name, category, recipe ingredients (same UI as recipe form), price (default 0).
- List view showing all preparations with name, ingredient count, price (or "Free").

**Client (MenuManager.jsx):**
- When editing a menu item's modifier groups, allow selecting preparations as add-on options.
- Show preparation name + price (or "Free") in the modifier option.

**Customer PWA:**
- Add-ons from modifier groups that are preparations render normally — "Green Chutney (Free)" or "Extra Cheese Dip (₹30)".
- No special UI needed — existing modifier group rendering handles it.

**Files:** New `server/src/models/Preparation.js`, `server/src/models/MenuItem.js`, `server/src/controllers/inventory.controller.js`, `server/src/routes/inventory.routes.js`, `server/src/services/inventory.service.js`, `client/src/pages/owner/InventoryPage.jsx`, `client/src/pages/owner/MenuManager.jsx`

---

### Enhancement 3 — Stock tracking (daily/monthly/yearly + stock-take)

**New model — StockLog** (`server/src/models/StockLog.js`):
```
{
  restaurantId: ObjectId (ref Restaurant, required),
  ingredientId: ObjectId (ref Ingredient, required),
  type: String, enum: ['purchase', 'consumption', 'waste', 'adjustment', 'production'],
  quantity: Number (positive = added, negative = deducted),
  unit: String,
  referenceType: String, enum: ['order', 'purchase_order', 'preparation', 'waste_log', 'stock_take', 'manual'],
  referenceId: ObjectId (optional),
  note: String (optional),
  performedBy: ObjectId (ref User, optional),
  createdAt: Date
}
```

**Automatic stock log creation (integrate with existing `deductRecipeStock` in `inventory.service.js`):**
- Purchase order received → `type: 'purchase'`, positive quantity
- Order served/delivered → `type: 'consumption'`, negative quantity (from recipe ingredients)
- Waste logged → `type: 'waste'`, negative quantity
- Preparation add-on served → `type: 'production'`, negative quantity
- Stock-take adjustment → `type: 'adjustment'`, delta quantity

**Server endpoints:**

Stock report:
- `GET /api/v1/restaurants/:restaurantId/inventory/stock-report?period=daily|monthly|yearly&date=YYYY-MM-DD`
- Returns per-ingredient: opening stock, purchased, consumed, wasted, produced, adjusted, closing stock.
- Opening stock = closing stock of previous period (or calculated from all prior logs).

Stock-take:
- `POST /api/v1/restaurants/:restaurantId/inventory/stock-take`
- Body: `{ items: [{ ingredientId, actualStock }] }`
- For each ingredient: compare `actualStock` with calculated current stock. Log difference as `type: 'adjustment'`. Update ingredient's `currentStock` to `actualStock`.

**Client (InventoryPage.jsx):**

Stock Report tab/section:
- Period selector: Daily / Monthly / Yearly toggle + date picker.
- Table columns: Ingredient | Opening | Purchased | Consumed | Wasted | Produced | Adjusted | Closing
- Collapsible summary row at top with totals.

Stock Take:
- "Stock Take" button → opens form showing each active ingredient with:
  - Ingredient name, unit, calculated current stock (read-only)
  - Input field for actual counted stock
- Submit → POST to stock-take endpoint → shows discrepancies highlighted.

**Files:** New `server/src/models/StockLog.js`, `server/src/controllers/inventory.controller.js`, `server/src/routes/inventory.routes.js`, `server/src/services/inventory.service.js`, `client/src/pages/owner/InventoryPage.jsx`

---

## Sub-Project 3: Customer & Order UX

### Enhancement 4 — Order bifurcation in owner dashboard

**Tabs by order type:**
- Replace single order list with tabs: "All" | "Dine-in" | "Delivery" | "Counter" | "Room Service"
- Dine-in, Delivery, Counter, and Room Service list filtering uses the **`scope`** query param: `dine_in` | `delivery` | `counter` | `room`. The server also accepts **`orderType`** as an alias for `scope` (same values) for backward compatibility with older docs.
- Room Service uses `scope=room` or `tableType=room` (there is no `room_service` enum in the Order model; room orders use `dine_in` type with `tableType: 'room'`).
- Active tab is highlighted; counts shown on each tab badge.

**Date filtering:**
- Add date range picker alongside existing status dropdown.
- Presets: Today, Yesterday, This Week, This Month, Custom Range.
- API params: `startDate`, `endDate` added to order listing endpoint.

**Collapsible summary bar:**
- Positioned above the tabs, collapsed by default.
- Toggle button: "Show Summary" / "Hide Summary"
- Content when expanded:
  - Total orders count + total revenue for the selected period/filters
  - Breakdown by type: Dine-in: X | Delivery: Y | Counter: Z | Room: W
  - Average order value
  - Top-selling item for the period

**Server:**
- `GET /api/v1/restaurants/:restaurantId/orders` — `listOrders` accepts **`scope`** (`dine_in` | `delivery` | `counter` | `room`), **`orderType`** (alias for `scope`), **`startDate`**, **`endDate`**, plus existing `status`, `tableType`, `station`, `view`, `limit`.
- `GET /api/v1/restaurants/:restaurantId/orders/summary?startDate=&endDate=` — aggregated stats (mounted on **order** routes, not `restaurant.routes.js`).

**Files:** `client/src/pages/owner/OrdersPage.jsx`, `server/src/controllers/order.controller.js`, `server/src/routes/order.routes.js`

---

### Enhancement 5 — Call Waiter & Need Assistance (Customer PWA)

**Two buttons in customer PWA:**

1. **"Call Waiter"** — targets floor staff roles: `captain`, `supervisor`, `cashier`.
2. **"Need Assistance"** — targets `manager` role specifically.

(Note: there is no `waiter` role in the system. Available staff roles are: `kitchen`, `manager`, `supervisor`, `cashier`, `captain`.)

**Customer PWA UI:**
- Two buttons in the session view — either in a sticky footer bar or as a floating action group.
- Tap → API call → confirmation toast ("Waiter notified!" / "Manager notified!")
- 30-second cooldown per button to prevent spam (button grayed out with countdown).

**Server:**
- New endpoint: `POST /api/v1/public/call-staff`
- Body: `{ tableSessionId, type: 'waiter' | 'assistance' }`
- Logic:
  1. Look up table session → get restaurantId and table number.
  2. Based on `type`, query staff push subscriptions filtered by role (`captain/supervisor/cashier` for waiter, `manager` for assistance).
  3. Send web push notification: "Table {number}: Customer calling" or "Table {number}: Customer needs assistance".
  4. Emit Socket.IO event `staff:call` to the restaurant room so dashboard also shows real-time alert.

**Dashboard alert:**
- Listen for `staff:call` socket event.
- Show toast notification and/or badge on a bell icon with the call details.

**Files:** `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (or new component), `server/src/controllers/public.controller.js`, `server/src/routes/public.routes.js`, `server/src/services/push.service.js`, `client/src/layouts/OwnerLayout.jsx` or similar for socket listener

---

### Enhancement 6 — Upgrade client dashboard PWA for push notifications

**Purpose:** Staff need to receive push notifications on their devices for "Call Waiter", "Need Assistance", and future alerts.

**Current state:** `vite-plugin-pwa` is already installed and configured in `client/` with `generateSW` strategy. This needs upgrading to `injectManifest` for custom push notification handling.

**Implementation:**
- Switch `client/vite.config.js` PWA config from `generateSW` to `injectManifest` strategy.
- Create `client/src/sw.js` as custom service worker source with `precacheAndRoute(self.__WB_MANIFEST)` + push event handling.
- Service worker handles: push events (show notification), notification click (open relevant dashboard page).

**Staff push subscription:**
- On login, if browser supports push, prompt staff to enable notifications.
- Register push subscription linked to: `userId`, `restaurantId`, `role`.
- Extend existing `OwnerPushSubscription` model (add `role` field and `userId` field) to cover all staff roles, not just owner. Rename to `PushSubscription` or keep as-is with broader scope.
- Endpoint: `POST /api/v1/restaurants/:restaurantId/staff/push-subscribe` — saves subscription.
- Endpoint: `DELETE /api/v1/restaurants/:restaurantId/staff/push-unsubscribe` — removes subscription.

**Files:** `client/vite.config.js`, new `client/src/sw.js`, new `client/src/components/PushNotificationPrompt.jsx`, `server/src/models/OwnerPushSubscription.js`, `server/src/controllers/staff.controller.js`, `server/src/routes/staff.routes.js`, `server/src/services/push.service.js`

---

## Sub-Project 4: Infrastructure

### Enhancement 7 — Printer support (LAN + Bluetooth)

**Purpose:** Staff can manually print order receipts and bills from the dashboard. Supports both LAN/WiFi printers (server-side) and Bluetooth printers (browser-side).

**Current state:** `server/src/services/printer.service.js` is a stub — `printOrderReceipt()` only console.logs, and `printPdfToNetwork()` sends a PDF buffer via HTTP POST to a printer URL.

**Option A — LAN/WiFi printer (server-side):**
- Printer is on the restaurant's local network, reachable by IP.
- Server sends ESC/POS commands over raw TCP socket (port 9100, standard for thermal printers) or HTTP POST for network printers with HTTP endpoints.
- Restaurant settings store printer config: `{ type: 'lan', ip: '192.168.1.100', port: 9100 }`.
- Server endpoint: `POST /api/v1/restaurants/:restaurantId/print` — body: `{ type: 'order' | 'bill', orderId }`. Server generates ESC/POS receipt and sends to configured printer.

**Option B — Bluetooth printer (browser-side):**
- Uses Web Bluetooth API in the browser to connect to a BLE thermal printer.
- Client-side ESC/POS generation — no server involvement for actual printing.
- Printer pairing managed in browser; device ID stored in localStorage.
- Dashboard UI: "Connect Printer" button in Settings → pair via browser Bluetooth dialog.
- Print button on orders/bills generates ESC/POS in the browser and sends via Web Bluetooth GATT.
- Note: Web Bluetooth support is Chrome/Edge only (no Firefox/Safari). Falls back to "not supported" message.

**Restaurant settings model** (`server/src/models/Restaurant.js`):
- Add `printerConfig` field:
  ```
  printerConfig: {
    type: String, enum: ['lan', 'bluetooth', 'none'], default: 'none',
    lanIp: String,
    lanPort: Number (default: 9100),
  }
  ```

**Shared receipt generation:**
- `server/src/services/printer.service.js` — implement `generateOrderReceipt(order, restaurant)` and `generateBillReceipt(order, restaurant)` returning ESC/POS byte arrays.
- For LAN: server sends bytes over TCP.
- For Bluetooth: server endpoint returns the ESC/POS bytes; client sends them via Web Bluetooth. OR generate ESC/POS client-side (simpler, avoids round-trip).

**Client UI:**
- Settings page: printer configuration (type selector, IP/port for LAN, pair button for Bluetooth).
- OrdersPage: "Print Receipt" and "Print Bill" buttons on each order card.
- For LAN: button calls server endpoint.
- For Bluetooth: button generates ESC/POS client-side and sends to paired printer.

**Receipt content:**
- Order receipt: restaurant name, order number, table, items with qty/price, modifiers, subtotal, taxes (GST), total, timestamp.
- Bill receipt: same as order receipt + payment status, customer name/phone if available.

**Files:** `server/src/services/printer.service.js`, `server/src/models/Restaurant.js`, `server/src/controllers/order.controller.js` (or new `printer.controller.js`), `server/src/routes/restaurant.routes.js`, `client/src/pages/owner/SettingsPage.jsx`, `client/src/pages/owner/OrdersPage.jsx`, new `client/src/services/bluetoothPrinter.js`

---

### Enhancement 8 — Migrate image uploads from DO Spaces to Cloudflare R2

**Purpose:** Switch image storage from Digital Ocean Spaces to Cloudflare R2 for better pricing (free egress) and performance.

**Current state:** `server/src/controllers/upload.controller.js` handles base64 image uploads. Uses `@aws-sdk/client-s3` to upload to DO Spaces (S3-compatible). Falls back to local `/uploads/` if DO_SPACES env vars not set. Images stored as `imageUrl` strings in models (MenuItem, Complaint, etc.).

**Migration approach — full migration:**

**Step 1 — Update upload service for R2:**
- Cloudflare R2 is S3-compatible, so `@aws-sdk/client-s3` works as-is.
- Swap env vars from `DO_SPACES_*` to `R2_*`:
  ```
  R2_ACCESS_KEY_ID=
  R2_SECRET_ACCESS_KEY=
  R2_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
  R2_BUCKET=restrobomb-uploads
  R2_PUBLIC_URL=https://images.restrobomb.com  # custom domain or R2 public URL
  ```
- Update `upload.controller.js` to use R2 env vars. S3 client config changes: endpoint, credentials, region (R2 uses `auto`).
- Remove `ACL: 'public-read'` from PutObject — R2 doesn't use ACLs. Public access is configured at the bucket level or via a custom domain.

**Step 2 — Migrate existing images:**
- One-time migration script: `server/scripts/migrate-images-to-r2.js`
- Reads all documents with `imageUrl` containing the old DO Spaces domain.
- For each image: download from DO Spaces → upload to R2 → update `imageUrl` in the database.
- Run as a standalone script, not part of the server startup.
- Log progress and failures for manual retry.

**Step 3 — Update .env.example:**
- Replace `DO_SPACES_*` vars with `R2_*` vars.
- Keep `DO_SPACES_*` documented as deprecated for backward compatibility during migration.

**Step 4 — Custom domain (optional but recommended):**
- Configure R2 bucket with custom domain `images.restrobomb.com` in Cloudflare dashboard.
- All new image URLs use this domain.
- Migration script rewrites old URLs to new domain.

**Files:** `server/src/controllers/upload.controller.js`, `server/.env.example`, new `server/scripts/migrate-images-to-r2.js`, `server/.env` (env var changes)

---

## Implementation Order

1. **Sub-Project 4: Enhancement 8 (R2 migration)** — Infrastructure change, do early to avoid uploading more images to DO Spaces.
2. **Sub-Project 1: Bug Fixes** — Independent, quick fixes.
3. **Sub-Project 3: Enhancement 6 (Dashboard PWA upgrade)** — Needed before Call Waiter works end-to-end.
4. **Sub-Project 3: Enhancement 5 (Call Waiter)** — Depends on dashboard PWA for staff notifications.
5. **Sub-Project 3: Enhancement 4 (Order bifurcation)** — Independent, can be parallel with 3+4.
6. **Sub-Project 4: Enhancement 7 (Printer)** — Independent, can be parallel.
7. **Sub-Project 2: Enhancement 1 (Recipe editing UI)** — Foundation for preparations.
8. **Sub-Project 2: Enhancement 2 (Preparations)** — Depends on recipe editing.
9. **Sub-Project 2: Enhancement 3 (Stock tracking)** — Depends on preparations for production logs.

---

## Out of Scope

- AI waiter nudge integration (WaiterWidget.jsx) — separate feature, already partially built
- Mobile-native push (APNs/FCM) — web push only via VAPID
- Adding a `waiter` role to the system — use existing `captain`/`supervisor` roles for floor staff
- FCM/native mobile printing — web-based only (Web Bluetooth + LAN TCP)
