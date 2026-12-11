# Guided Ordering Flow & Fast POS Tree — Design Spec

**Date:** 2026-03-24
**Status:** Approved

## Problem

The current decision tree is a flat question-and-answer flow that dumps customers into the regular filtered menu. It lacks sub-category depth (e.g., Ice Cream > Kulfi > Dry Fruit), shows a generic menu instead of curated product cards, and has no "I'm confused" fallback. Fast POS has no configurable layout at all.

## Solution

Replace the current decision tree with a **hierarchical node tree** (max 4 levels) where leaf nodes point to specific menu items. Two separate trees: one for the customer-facing guided flow (PWA), one for staff Fast POS. Both use the same underlying data structure but different UIs.

---

## 1. Data Model

### Node schema

```js
{
  id: String,              // unique within the tree
  label: String,           // "Kulfi", "Ice Cream", "Fries"
  imageUrl: String,        // optional icon/image for the tile (DO Spaces upload)
  children: [String],      // child node IDs (branch nodes only)
  menuItemIds: [ObjectId], // menu item references (leaf nodes only)
}
```

- **Branch node**: has `children`, no `menuItemIds` — user taps to drill deeper
- **Leaf node**: has `menuItemIds`, no `children` — shows product cards
- A node is either a branch or a leaf, never both
- Max tree depth: 4 levels

### Restaurant settings

```js
settings.guidedFlow: {
  enabled: { type: Boolean, default: false },
  rootChildren: [String],  // IDs of top-level nodes (Level 1 entry points)
  nodes: [NodeSchema],
}

settings.fastPosFlow: {
  enabled: { type: Boolean, default: false },
  rootChildren: [String],
  nodes: [NodeSchema],
}
```

`rootChildren` defines which nodes appear at Level 1. This avoids needing a synthetic root node and makes the top-level order explicit.

The existing `settings.orderingFlow` is deprecated and replaced by `guidedFlow`.

---

## 2. Customer PWA Flow

### User journey

```
Scan QR / Open kiosk
  └── Guided Flow Screen
       ├── Level 1: Full-screen tappable cards ("Ice Cream", "Shakes", "Sides")
       ├── Level 2: Narrowed cards ("Kulfi", "Sundae", "Scoop")
       ├── Level 3: Narrowed further ("Dry Fruit", "Malai", "Mango")
       └── Level 4 (leaf): Product cards grid with Add button
             ├── [Add item] → stays on leaf, can add more
             ├── [← Back] → Go up one level
             └── Persistent bottom options:
                  ├── "Don't know? Ask me" → AI menu chat (Growth+)
                  └── "Browse full menu" → Exit guided flow, show regular menu
```

### UX details

- **Branch levels** render as big tappable cards (image + label), vertically stacked or 2-column grid depending on count
- **Leaf screen** renders product cards only — item image, name, price, Add button. 2-column grid. No category headers, no scrolling menu.
- **After adding an item**: upsell slide-up from the existing upsell engine (food graph / custom pairings). "No thanks" dismisses. User stays on the current leaf screen and can add more items. Cart strip at the bottom shows item count + "View cart" to proceed.
- **"Don't know? Ask me"** opens the existing AI menu chat. Available at every level of the tree. Plan-gated to Growth+ (`mood` feature).
- **"Browse full menu"** exits guided flow entirely. Sets `counterQsrPhase` to `'menu'` and shows the regular menu tab with all items. This is a one-way exit — no returning to guided flow (user can browse freely).
- **Back button** at top of levels 2-4, returns to parent level via history stack.
- **Cart strip** remains visible at bottom when items are in cart.
- **Unavailable items**: if a `menuItemId` references a deleted or unavailable item, it is silently omitted from the product cards. If all items at a leaf are unavailable, show "Items currently unavailable" with a back button.
- **Fallback**: if `guidedFlow.enabled` is true but `nodes` is empty or malformed, fall back to direct menu (same as `onSkip()`).

### State management

`GuidedFlowView` is a self-contained component that:
- Receives the tree data (nodes + rootChildren) as props
- Maintains internal state: `currentNodeId` (null = Level 1 / root) and `history` stack (array of previous node IDs)
- Calls `onSkip()` to exit to regular menu (sets `counterQsrPhase = 'menu'`)
- Calls `onAddToCart(item)` to add items (handled by parent layout)
- Does NOT use or set `menuCategoryFilter` — that concept is removed

### Component structure

- `GuidedFlowView` — replaces `DecisionTreeView`. Manages tree navigation state (current node, history stack).
- `GuidedFlowLevel` — renders a single level: branch cards or leaf product cards.
- `GuidedProductCard` — compact product card for leaf display (image, name, price, Add).

---

## 3. Fast POS Flow

### Staff-facing tile drill-down

Owner builds a separate tree for Fast POS. Same node structure, different UI optimized for speed.

- **Tile grid** — compact square tiles in a 3-4 column grid. Not full-screen cards.
- **Tap a tile** → drill into children. Breadcrumb trail at top: "All > Ice Cream > Kulfi"
- **Leaf tiles** show item name + price. Tap = instant add to the POS order. No detail sheet, no upsell — speed is the priority.
- **Back** via breadcrumb or back arrow.
- **"All items" toggle** — switch from tree view to flat searchable list for items not in the tree.
- **Data fetch**: the Fast POS flow is fetched once when the POS page loads via `GET /restaurants/me/fast-pos-flow`. No separate loading step.

Replaces the current Fast POS page content when a tree is configured.

---

## 4. Admin Tree Builder

One unified builder UI component (`TreeFlowBuilder`), used for both trees from separate admin pages.

### Builder UX

- **Visual tree editor** — each node is a card showing label, image thumbnail, children count or item count
- **Add node**: "+" button to add a child. Enter label, optionally upload an image (uses existing DO Spaces upload endpoint).
- **Leaf node config**: menu item picker — searchable list of all menu items with checkboxes. Owner picks exactly which items appear at that leaf.
- **Drag to reorder** nodes within a level (controls display order)
- **Delete node** — removes node and all its children
- **Depth indicator** — shows current depth (1/4), warns at level 4 that no more children can be added
- **Preview** — "Preview as customer" button that opens a modal simulating the PWA guided flow

### Admin routes

- `/ordering-flow` — existing page, updated to use new builder for customer guided flow (`guidedFlow`)
- `/qsr-pos` (Fast POS page) — "Configure layout" button/tab opens the same builder for the POS tree (`fastPosFlow`)

### Validation rules

- Every branch node must have at least 1 child
- Every leaf node must have at least 1 menu item selected
- Max depth: 4 levels
- No orphan nodes (all nodes reachable from rootChildren)
- All referenced menuItemIds must exist in the restaurant's menu

---

## 5. API

### Updated endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/public/restaurants/:id/ordering-flow` | Returns `guidedFlow` in new node format with resolved items |
| PUT | `/restaurants/me/ordering-flow` | Saves `guidedFlow` (tree builder) |
| GET | `/restaurants/me/fast-pos-flow` | Returns `fastPosFlow` |
| PUT | `/restaurants/me/fast-pos-flow` | Saves `fastPosFlow` (tree builder) |
| POST | `/public/restaurants/:id/tree-analytics` | Tracks nodeId + selectedLabel |

### Public ordering-flow response shape

```json
{
  "enabled": true,
  "rootChildren": ["ice-cream", "shakes", "sides"],
  "nodes": [
    { "id": "ice-cream", "label": "Ice Cream", "imageUrl": null, "children": ["kulfi", "sundae"] },
    { "id": "kulfi", "label": "Kulfi", "imageUrl": null, "items": [
      { "_id": "item1", "name": "Dry Fruit Kulfi", "price": 99, "imageUrl": "...", "isVeg": true },
      { "_id": "item2", "name": "Malai Kulfi", "price": 89, "imageUrl": "...", "isVeg": true }
    ]},
    { "id": "sundae", "label": "Sundae", "imageUrl": null, "items": [
      { "_id": "item3", "name": "Chocolate Sundae", "price": 129, "imageUrl": "...", "isVeg": true }
    ]},
    { "id": "shakes", "label": "Shakes", "imageUrl": null, "children": ["classic-shakes"] },
    { "id": "classic-shakes", "label": "Classic", "imageUrl": null, "items": [...] },
    { "id": "sides", "label": "Sides", "imageUrl": null, "items": [...] }
  ]
}
```

The public endpoint resolves `menuItemIds` into full item objects (`items` array with name, price, image, isVeg, isAvailable) so the PWA doesn't need a second fetch. Unavailable items are excluded from the response.

### Tree analytics

The analytics endpoint payload uses `selectedLabel` (the tapped node's label) instead of the old `optionLabel`:

```json
{ "events": [{ "nodeId": "ice-cream", "selectedLabel": "Kulfi", "timestamp": "..." }] }
```

---

## 6. Migration

### From `settings.orderingFlow` to `settings.guidedFlow`

Migration runs as a **one-time batch script** (not lazy) to avoid complexity on the read path.

Steps:
1. Find all restaurants with `settings.orderingFlow.mode === 'guided'` and non-empty `decisionTree`
2. For each restaurant:
   - Convert old `decisionTree` nodes: `question` → `label`, `options[].nextNodeId` → `children`, `options[].categories` → resolve to `menuItemIds` via MenuItem query
   - Build `rootChildren` from the first node's option targets
   - Set `guidedFlow.enabled = true`, `guidedFlow.nodes = convertedNodes`, `guidedFlow.rootChildren = [...]`
3. For restaurants with `mode: 'direct'`, set `guidedFlow.enabled = false`
4. `settings.orderingFlow` remains in schema (not deleted) but is no longer read by any code path

### Backward compatibility

- The public endpoint returns the new format regardless. Old PWA versions that still read `mode` / `decisionTree` would fall back to `onSkip()` (direct menu), which is acceptable.

---

## 7. Plan Gating

- `guidedFlow` — requires `decisionTree` plan feature (same as today)
- `fastPosFlow` — requires `fastPos` plan feature (same as today)
- AI menu chat ("Don't know? Ask me") — requires `mood` plan feature (Growth+)

---

## 8. Files Affected

### Server
- `server/src/models/Restaurant.js` — new `guidedFlow` and `fastPosFlow` schema fields
- `server/src/controllers/restaurant.controller.js` — updated ordering flow CRUD, new fast-pos-flow endpoints
- `server/src/controllers/public.controller.js` — updated public ordering-flow to read `guidedFlow` and resolve items
- `server/src/routes/restaurant.routes.js` — new fast-pos-flow routes
- `server/src/routes/public.routes.js` — no changes needed (same path, new response shape)
- New: `server/scripts/migrate-ordering-flow.js` — one-time migration script

### Client (Dashboard)
- `client/src/pages/owner/DecisionTreeBuilder.jsx` — rewrite as generic `TreeFlowBuilder` component
- `client/src/pages/owner/QsrPosPage.jsx` — add "Configure layout" using `TreeFlowBuilder`

### Customer PWA
- `customer-pwa/src/components/DecisionTreeView.jsx` — replace with `GuidedFlowView.jsx`
- New: `customer-pwa/src/components/GuidedFlowLevel.jsx`
- New: `customer-pwa/src/components/GuidedProductCard.jsx`
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` — swap `DecisionTreeView` for `GuidedFlowView`, remove `menuCategoryFilter` state (no longer needed, no other code paths use it)
- `customer-pwa/src/pages/customer/MenuTab.jsx` — remove `menuCategoryFilter` filtering logic
