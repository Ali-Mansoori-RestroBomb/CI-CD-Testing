# Bug & Enhancements Implementation Plan

## Bug

### 1. PWA: "View" on food item card shows "Something went wrong"

**Symptom:** Clicking "View" on a menu item card in the customer PWA triggers the RouteErrorBoundary, showing "Something went wrong" and "The menu couldn't load. Please try again."

**Root cause investigation:**
- The error is caught by `RouteErrorBoundary` wrapping the session routes (dine-in/delivery)
- `ItemDetailSheet` opens when `onViewDetail(item)` is called from `MenuItemCard`
- Likely causes: (a) modifier group options with malformed/undefined elements causing `.map` to throw, (b) `onAddToCart` argument mismatch (ItemDetailSheet passes 6 args, addToCart expects 7 with `source` before `selectedModifiers`), (c) missing optional chaining for `grp.options` or `opt` in modifier logic

**Fix steps:**
1. Add defensive checks in `ItemDetailSheet.jsx`:
   - Optional chaining in modifier options map: `opt?.id`, `opt?.label`, `opt?.priceAdjust`
   - Guard against `grp` without `id` or malformed `options`
2. Fix `onAddToCart` call signature: pass `undefined` for `source` (6th arg) and `selectedModifiers` (7th arg) to match `addToCart(item, qty, explicitPrice, variantKey, variantLabel, source, selectedModifiers)`
3. Wrap modifier-group rendering in try/catch or add `.filter(Boolean)` for options
4. Ensure `CustomerSessionLayout` passes correct `onAddToCart` signature to ItemDetailSheet

**Files:**
- `customer-pwa/src/components/menu/ItemDetailSheet.jsx`
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (verify addToCart invocation)

---

## Enhancement 1: Menu item → direct ingredients select + recipe link + inventory

**Current state:**
- `MenuItem` has `ingredients: String` (display-only text)
- `Recipe` model: `{ restaurantId, menuItemId, ingredients: [{ ingredientId, quantity, unit }], yield }`
- Recipes are created separately in Inventory → Recipes tab (select menu item, add ingredient rows)
- `inventory.service.deductRecipeStock(orderItems, restaurantId)` runs when order is placed — deducts ingredients per recipe
- MenuManager does NOT have recipe/ingredients UI; that's only in InventoryPage RecipesTab

**Enhancement goal:**
1. In menu item edit form: add "Recipe / Ingredients" section
2. Multi-select ingredients with quantities (same as current recipe form)
3. Saving creates/updates the Recipe for that menu item
4. Inventory deduction already works when order placed (no change needed)

**Implementation:**
1. In `client/src/pages/owner/MenuManager.jsx`:
   - Add "Recipe" section to the menu item create/edit form
   - Load ingredients list from `/restaurants/:id/inventory/ingredients`
   - Allow adding rows: ingredient dropdown + quantity
   - On save menu item: if recipe rows exist, call `POST /restaurants/:id/inventory/recipes` (upsert by menuItemId) with the payload
   - Show current recipe in edit form when opening existing item (fetch recipe by menuItemId)
2. API: `upsertRecipe` already exists; `getRecipe` by menuItemId may need an endpoint or we use `GET /recipes` and filter. Check `inventory.controller.js` for `getRecipeByMenuItem` or similar.
3. Optional: Add a "Link to recipe" quick action in menu item list (opens recipe form in modal/slide-over)

**Files:**
- `client/src/pages/owner/MenuManager.jsx`
- `server/src/controllers/inventory.controller.js` (check for getRecipe by menuItemId)
- `server/src/routes/inventory.routes.js`

---

## Enhancement 2: Edit recipe

**Current state:**
- `InventoryPage.jsx` RecipesTab: Add Recipe form, list of recipe cards, Delete button
- No Edit — to change a recipe you must delete and re-add

**Implementation:**
1. Add "Edit" button on each recipe card
2. Clicking Edit: open the same form pre-filled with `menuItemId`, `yield`, `ingredients`
3. On submit: use `PUT` or `PATCH` to update (check if upsertRecipe handles update — it uses `findOneAndUpdate` with upsert, so `POST` with same menuItemId should update)
4. Actually: `upsertRecipe` is `POST` and does findOneAndUpdate by `{ restaurantId, menuItemId }` — so we can reuse the same form, just pre-fill and call the same POST. The "Add Recipe" becomes "Add/Edit Recipe" — when editing, form is pre-filled, submit calls same endpoint.

**Files:**
- `client/src/pages/owner/InventoryPage.jsx` (RecipesTab)

---

## Enhancement 3: New order notification + Add to home screen (admin)

**Current state:**
- Customer PWA: push notifications when order ready / out for delivery (Growth+)
- Dashboard (client): socket `order:new` refreshes orders list — but only when tab is open
- No push to owner/staff when new order arrives
- Client app (dashboard) is NOT a PWA — no manifest, no service worker, no "Add to home screen"

**Enhancement goal:**
1. Owner/staff receive a browser/OS notification when a new order arrives (even when dashboard tab is in background)
2. "Add to home screen" for the admin dashboard — so it can be installed and run as a PWA, enabling background push

**Implementation:**

### 3a. Add to home screen (PWA for admin dashboard)

1. Add PWA config to `client/`:
   - `manifest.json` or `manifest.webmanifest`: name, short_name, start_url, display: standalone, icons
   - Register service worker (e.g. vite-plugin-pwa or minimal SW for push)
2. Ensure HTTPS in production (required for PWA + push)
3. Add install prompt / "Add to home screen" banner in dashboard (similar to customer PWA `InstallPrompt.jsx`)

### 3b. New order push notification for owner

1. **Backend:**
   - New subscription endpoint: `POST /api/v1/restaurants/me/owner-push-subscription` — saves owner/staff push subscription for `restaurant:{id}` new-order events
   - Model: `OwnerPushSubscription` or extend existing — `{ restaurantId, userId, subscription (PushSubscription JSON), createdAt }`
   - In `order.controller.createOrder` (and payment webhook, take-order, etc.): after `io.to(restaurant:${id}).emit('order:new')`, call `sendPushForNewOrder(restaurantId, order)` 
   - New service: `push.service.sendPushForNewOrder(restaurantId, order)` — loads all OwnerPushSubscription for restaurant, sends push "New order #ORD-1234"

2. **Frontend (client/dashboard):**
   - Request notification permission on dashboard load (or via a "Enable order alerts" button)
   - Subscribe to push (VAPID), send subscription to `POST /restaurants/me/owner-push-subscription`
   - Settings page: "Order notifications" — enable/disable, explain Add to home screen for background alerts
   - Reuse existing VAPID keys from server (push.service uses same keys for customer and owner)

3. **Plan gating:** Push is Growth+ per plans.js — owner push for new orders should follow same gating

**Files:**
- `client/vite.config.js` (add vite-plugin-pwa)
- `client/public/manifest.webmanifest` or `manifest.json`
- `client/index.html` (manifest link)
- `client/src/components/InstallPrompt.jsx` or similar for dashboard
- `server/src/models/OwnerPushSubscription.js` (new)
- `server/src/services/push.service.js` (add sendPushForNewOrder)
- `server/src/controllers/restaurant.controller.js` or new (owner-push-subscription endpoint)
- `server/src/routes/restaurant.routes.js` or auth routes
- `server/src/controllers/order.controller.js` (call sendPushForNewOrder after order creation)
- `client/src/pages/owner/Dashboard.jsx` or Settings — request permission, subscribe, send to server
- `client/src/pages/owner/SettingsPage.jsx` — "Order alerts" / "Add to home screen" section

---

## Implementation Order

| # | Task | Effort | Depends on |
|---|------|--------|------------|
| 1 | Fix View bug (ItemDetailSheet) | Small | — |
| 2 | Edit recipe (InventoryPage) | Small | — |
| 3 | Menu item recipe section (MenuManager) | Medium | — |
| 4 | Dashboard PWA (manifest + install prompt) | Small | — |
| 5 | Owner push subscription API + send on new order | Medium | 4 |
| 6 | Dashboard: request permission, subscribe, settings UI | Medium | 5 |

**Recommended sequence:** 1 → 2 → 3 → 4 → 5 → 6
