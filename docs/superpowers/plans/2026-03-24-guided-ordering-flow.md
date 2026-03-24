# Guided Ordering Flow & Fast POS Tree — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat decision tree with a hierarchical node tree (max 4 levels) where leaf nodes show product cards directly, for both customer PWA and Fast POS.

**Architecture:** New `guidedFlow` and `fastPosFlow` fields on Restaurant settings store a flat array of nodes with `rootChildren` entry points. Leaf nodes reference `menuItemIds` directly (no category filtering). The public API resolves items inline. Customer PWA renders `GuidedFlowView` (replaces `DecisionTreeView`); admin uses a unified `TreeFlowBuilder` component for both trees.

**Tech Stack:** MongoDB/Mongoose, Express, React, Tailwind CSS, Vite

**Spec:** `docs/superpowers/specs/2026-03-24-guided-ordering-flow-design.md`

---

## File Structure

### Server — New/Modified

| File | Action | Responsibility |
|------|--------|----------------|
| `server/src/models/Restaurant.js` | Modify | Add `guidedFlow` and `fastPosFlow` schema fields |
| `server/src/controllers/restaurant.controller.js` | Modify | Add `getGuidedFlow`, `updateGuidedFlow`, `getFastPosFlow`, `updateFastPosFlow` |
| `server/src/controllers/public.controller.js` | Modify | Rewrite `getOrderingFlow` to read `guidedFlow` and resolve `menuItemIds` to full items |
| `server/src/routes/restaurant.routes.js` | Modify | Add fast-pos-flow routes |
| `server/src/routes/public.routes.js` | No change | Same path `/restaurants/:restaurantId/ordering-flow`, new response shape |
| `server/scripts/migrate-ordering-flow.js` | Create | One-time migration from `orderingFlow` to `guidedFlow` |

### Client Dashboard — New/Modified

| File | Action | Responsibility |
|------|--------|----------------|
| `client/src/pages/owner/TreeFlowBuilder.jsx` | Create | Generic tree builder component (used for both guided flow and fast POS) |
| `client/src/pages/owner/DecisionTreeBuilder.jsx` | Modify | Rewrite to wrap `TreeFlowBuilder` for `guidedFlow` |
| `client/src/pages/owner/QsrPosPage.jsx` | Modify | Add "Configure Layout" tab using `TreeFlowBuilder` for `fastPosFlow` |

### Customer PWA — New/Modified

| File | Action | Responsibility |
|------|--------|----------------|
| `customer-pwa/src/components/GuidedFlowView.jsx` | Create | Main guided flow component — manages tree navigation state, renders levels |
| `customer-pwa/src/components/GuidedFlowLevel.jsx` | Create | Renders a single level: branch cards or leaf product cards |
| `customer-pwa/src/components/GuidedProductCard.jsx` | Create | Compact product card for leaf display (image, name, price, Add) |
| `customer-pwa/src/layouts/CustomerSessionLayout.jsx` | Modify | Swap `DecisionTreeView` → `GuidedFlowView`, remove `menuCategoryFilter` state |
| `customer-pwa/src/pages/customer/MenuTab.jsx` | Modify | Remove `menuCategoryFilter` filtering logic |

---

## Task 1: Add `guidedFlow` and `fastPosFlow` to Restaurant Model

**Files:**
- Modify: `server/src/models/Restaurant.js:133-147` (after existing `orderingFlow`)

- [ ] **Step 1: Add the NodeSchema and new settings fields**

In `server/src/models/Restaurant.js`, after the existing `orderingFlow` block (line 147), add:

```js
guidedFlow: {
  enabled: { type: Boolean, default: false },
  rootChildren: { type: [String], default: undefined },
  nodes: {
    type: [{
      id: { type: String, required: true },
      label: { type: String, required: true },
      imageUrl: { type: String },
      children: { type: [String], default: undefined },
      menuItemIds: { type: [Schema.Types.ObjectId], default: undefined },
    }],
    default: undefined,
  },
},
fastPosFlow: {
  enabled: { type: Boolean, default: false },
  rootChildren: { type: [String], default: undefined },
  nodes: {
    type: [{
      id: { type: String, required: true },
      label: { type: String, required: true },
      imageUrl: { type: String },
      children: { type: [String], default: undefined },
      menuItemIds: { type: [Schema.Types.ObjectId], default: undefined },
    }],
    default: undefined,
  },
},
```

- [ ] **Step 2: Verify server starts without errors**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && node -e "import('./src/models/Restaurant.js').then(() => console.log('OK')).catch(e => console.error(e))"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Restaurant.js
git commit -m "feat: add guidedFlow and fastPosFlow schema to Restaurant model"
```

---

## Task 2: Server — Guided Flow CRUD Endpoints (Owner)

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js:366-445`
- Modify: `server/src/routes/restaurant.routes.js`

- [ ] **Step 1: Add `getGuidedFlow` controller function**

In `restaurant.controller.js`, after the existing `getOrderingFlow` function (~line 377), add:

```js
export async function getGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.guidedFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.guidedFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add `updateGuidedFlow` controller with validation**

```js
export async function updateGuidedFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;

    if (enabled && Array.isArray(nodes) && nodes.length > 0) {
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));

      // Validate: every node has id + label
      for (const node of nodes) {
        if (!node.id || !node.label) {
          return res.status(400).json({ error: `Node "${node.id || '?'}" must have id and label` });
        }
        const isBranch = Array.isArray(node.children) && node.children.length > 0;
        const isLeaf = Array.isArray(node.menuItemIds) && node.menuItemIds.length > 0;
        if (isBranch && isLeaf) {
          return res.status(400).json({ error: `Node "${node.label}" cannot be both branch and leaf` });
        }
        if (!isBranch && !isLeaf) {
          return res.status(400).json({ error: `Node "${node.label}" must have children or menuItemIds` });
        }
        if (isBranch) {
          for (const childId of node.children) {
            if (!nodeMap.has(childId)) {
              return res.status(400).json({ error: `Node "${node.label}" references missing child "${childId}"` });
            }
          }
        }
      }

      // Validate rootChildren
      if (!Array.isArray(rootChildren) || rootChildren.length === 0) {
        return res.status(400).json({ error: 'rootChildren must have at least 1 entry' });
      }
      for (const rc of rootChildren) {
        if (!nodeMap.has(rc)) {
          return res.status(400).json({ error: `rootChildren references missing node "${rc}"` });
        }
      }

      // Validate max depth 4
      const getDepth = (nodeId, visited = new Set()) => {
        if (visited.has(nodeId)) return 0;
        visited.add(nodeId);
        const node = nodeMap.get(nodeId);
        if (!node || !node.children) return 1;
        let max = 0;
        for (const cid of node.children) {
          max = Math.max(max, getDepth(cid, visited));
        }
        return 1 + max;
      };
      for (const rc of rootChildren) {
        if (getDepth(rc) > 4) {
          return res.status(400).json({ error: 'Tree exceeds maximum depth of 4 levels' });
        }
      }

      // Validate all reachable
      const reachable = new Set();
      const stack = [...rootChildren];
      while (stack.length > 0) {
        const id = stack.pop();
        if (reachable.has(id)) continue;
        reachable.add(id);
        const node = nodeMap.get(id);
        if (node?.children) stack.push(...node.children);
      }
      const orphans = nodes.filter((n) => !reachable.has(n.id));
      if (orphans.length > 0) {
        return res.status(400).json({ error: `Unreachable nodes: ${orphans.map((n) => n.label).join(', ')}` });
      }

      // Validate menuItemIds exist
      const allItemIds = nodes.flatMap((n) => n.menuItemIds || []);
      if (allItemIds.length > 0) {
        const existingCount = await MenuItem.countDocuments({
          _id: { $in: allItemIds },
          restaurantId,
        });
        if (existingCount !== allItemIds.length) {
          return res.status(400).json({ error: 'Some menu item IDs do not exist in your menu' });
        }
      }
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.guidedFlow.enabled': enabled === true,
        'settings.guidedFlow.rootChildren': rootChildren || [],
        'settings.guidedFlow.nodes': nodes || [],
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add routes for guided flow**

In `restaurant.routes.js`, after the existing ordering-flow routes (line 24), add:

```js
router.get('/me/guided-flow', requireRestaurant, requireActivePlan, restaurantController.getGuidedFlow);
router.put(
  '/me/guided-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('decisionTree'),
  restaurantController.updateGuidedFlow
);
```

- [ ] **Step 4: Verify server starts**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && node -e "import('./src/app.js').then(() => console.log('OK')).catch(e => console.error(e))"`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js
git commit -m "feat: add guided flow CRUD endpoints for owner"
```

---

## Task 3: Server — Fast POS Flow CRUD Endpoints

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js`
- Modify: `server/src/routes/restaurant.routes.js`

- [ ] **Step 1: Add `getFastPosFlow` and `updateFastPosFlow` controllers**

These are nearly identical to the guided flow endpoints but read/write `settings.fastPosFlow`. In `restaurant.controller.js`, after `updateGuidedFlow`, add:

```js
export async function getFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.fastPosFlow')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(restaurant.settings?.fastPosFlow || { enabled: false });
  } catch (err) {
    next(err);
  }
}

export async function updateFastPosFlow(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { enabled, rootChildren, nodes } = req.body;

    // Same validation as updateGuidedFlow — extract to shared helper
    if (enabled && Array.isArray(nodes) && nodes.length > 0) {
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      for (const node of nodes) {
        if (!node.id || !node.label) {
          return res.status(400).json({ error: `Node "${node.id || '?'}" must have id and label` });
        }
        const isBranch = Array.isArray(node.children) && node.children.length > 0;
        const isLeaf = Array.isArray(node.menuItemIds) && node.menuItemIds.length > 0;
        if (isBranch && isLeaf) return res.status(400).json({ error: `Node "${node.label}" cannot be both branch and leaf` });
        if (!isBranch && !isLeaf) return res.status(400).json({ error: `Node "${node.label}" must have children or menuItemIds` });
        if (isBranch) {
          for (const childId of node.children) {
            if (!nodeMap.has(childId)) return res.status(400).json({ error: `Node "${node.label}" references missing child "${childId}"` });
          }
        }
      }
      if (!Array.isArray(rootChildren) || rootChildren.length === 0) return res.status(400).json({ error: 'rootChildren must have at least 1 entry' });
      for (const rc of rootChildren) {
        if (!nodeMap.has(rc)) return res.status(400).json({ error: `rootChildren references missing node "${rc}"` });
      }
      const getDepth = (nodeId, visited = new Set()) => {
        if (visited.has(nodeId)) return 0;
        visited.add(nodeId);
        const nd = nodeMap.get(nodeId);
        if (!nd || !nd.children) return 1;
        let max = 0;
        for (const cid of nd.children) max = Math.max(max, getDepth(cid, visited));
        return 1 + max;
      };
      for (const rc of rootChildren) {
        if (getDepth(rc) > 4) return res.status(400).json({ error: 'Tree exceeds maximum depth of 4 levels' });
      }
      const reachable = new Set();
      const stack = [...rootChildren];
      while (stack.length > 0) {
        const id = stack.pop();
        if (reachable.has(id)) continue;
        reachable.add(id);
        const nd = nodeMap.get(id);
        if (nd?.children) stack.push(...nd.children);
      }
      const orphans = nodes.filter((n) => !reachable.has(n.id));
      if (orphans.length > 0) return res.status(400).json({ error: `Unreachable nodes: ${orphans.map((n) => n.label).join(', ')}` });
      const allItemIds = nodes.flatMap((n) => n.menuItemIds || []);
      if (allItemIds.length > 0) {
        const existingCount = await MenuItem.countDocuments({ _id: { $in: allItemIds }, restaurantId });
        if (existingCount !== allItemIds.length) return res.status(400).json({ error: 'Some menu item IDs do not exist in your menu' });
      }
    }

    await Restaurant.findByIdAndUpdate(restaurantId, {
      $set: {
        'settings.fastPosFlow.enabled': enabled === true,
        'settings.fastPosFlow.rootChildren': rootChildren || [],
        'settings.fastPosFlow.nodes': nodes || [],
      },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
```

**Note to implementer:** The validation logic is duplicated from Task 2. After both tasks are done, extract a shared `validateTreeNodes(nodes, rootChildren, restaurantId)` helper to DRY this up. Do not extract before both endpoints work.

- [ ] **Step 2: Add routes**

In `restaurant.routes.js`, after the guided-flow routes:

```js
router.get('/me/fast-pos-flow', requireRestaurant, requireActivePlan, restaurantController.getFastPosFlow);
router.put(
  '/me/fast-pos-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('fastPos'),
  restaurantController.updateFastPosFlow
);
```

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js
git commit -m "feat: add fast POS flow CRUD endpoints"
```

---

## Task 4: Server — Rewrite Public Ordering Flow Endpoint

**Files:**
- Modify: `server/src/controllers/public.controller.js:2604-2618`

The public endpoint must now read `settings.guidedFlow`, resolve `menuItemIds` into full item objects, and exclude unavailable items.

- [ ] **Step 1: Rewrite `getOrderingFlow` in public controller**

Replace the existing function at line 2604:

```js
export async function getOrderingFlow(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.guidedFlow settings.orderingFlow isSuspended')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.isSuspended) return res.status(403).json({ error: 'Restaurant unavailable' });

    const gf = restaurant.settings?.guidedFlow;

    // Fallback: if no guidedFlow, check legacy orderingFlow
    if (!gf || !gf.enabled) {
      const legacy = restaurant.settings?.orderingFlow;
      if (legacy?.mode === 'guided' && legacy.decisionTree?.length) {
        // Return legacy format for backward compat (old PWA versions fall back to onSkip)
        return res.json(legacy);
      }
      return res.json({ enabled: false });
    }

    // Collect all menuItemIds from leaf nodes
    const allItemIds = (gf.nodes || []).flatMap((n) => n.menuItemIds || []);

    // Fetch all referenced menu items in one query
    const items = allItemIds.length > 0
      ? await MenuItem.find({
          _id: { $in: allItemIds },
          restaurantId,
          isAvailable: true,
        })
          .select('name price imageUrl isVeg category priceVariants')
          .lean()
      : [];

    const itemMap = new Map(items.map((it) => [it._id.toString(), it]));

    // Build response nodes with resolved items
    const resolvedNodes = (gf.nodes || []).map((node) => {
      if (node.menuItemIds && node.menuItemIds.length > 0) {
        // Leaf node — resolve items
        const resolvedItems = node.menuItemIds
          .map((id) => itemMap.get(id.toString()))
          .filter(Boolean)
          .map((it) => ({
            _id: it._id,
            name: it.name,
            price: it.price,
            imageUrl: it.imageUrl || null,
            isVeg: it.isVeg ?? true,
            priceVariants: it.priceVariants,
          }));
        return {
          id: node.id,
          label: node.label,
          imageUrl: node.imageUrl || null,
          items: resolvedItems,
        };
      }
      // Branch node
      return {
        id: node.id,
        label: node.label,
        imageUrl: node.imageUrl || null,
        children: node.children || [],
      };
    });

    res.json({
      enabled: true,
      rootChildren: gf.rootChildren || [],
      nodes: resolvedNodes,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Verify server starts**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && node -e "import('./src/app.js').then(() => console.log('OK')).catch(e => console.error(e))"`

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/public.controller.js
git commit -m "feat: public ordering-flow returns guidedFlow with resolved items"
```

---

## Task 5: Server — Update Tree Analytics

**Files:**
- Modify: `server/src/controllers/qsrAi.controller.js`

- [ ] **Step 1: Update `submitTreeAnalytics` to accept `selectedLabel`**

The analytics payload now uses `selectedLabel` instead of `optionLabel`. Update the controller to accept both for backward compatibility:

In `qsrAi.controller.js`, find the part that processes `events` and ensure it reads `selectedLabel` (falling back to `optionLabel`):

```js
// In the event processing loop, change:
//   optionLabel: evt.optionLabel
// To:
//   optionLabel: evt.selectedLabel || evt.optionLabel
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/qsrAi.controller.js
git commit -m "feat: tree analytics accepts selectedLabel alongside optionLabel"
```

---

## Task 6: Customer PWA — `GuidedProductCard` Component

**Files:**
- Create: `customer-pwa/src/components/GuidedProductCard.jsx`

- [ ] **Step 1: Create the compact product card component**

```jsx
import { useState } from 'react';

export default function GuidedProductCard({ item, onAdd, onDetailOpen }) {
  const [adding, setAdding] = useState(false);

  const hasVariants = item.priceVariants && item.priceVariants.length > 0;

  const handleAdd = () => {
    if (hasVariants) {
      // Items with variants open the detail sheet for variant selection
      onDetailOpen?.(item);
      return;
    }
    setAdding(true);
    onAdd(item);
    setTimeout(() => setAdding(false), 400);
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt={item.name}
          className="h-28 w-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="flex h-28 w-full items-center justify-center bg-gray-100 text-3xl">
          {item.isVeg ? '🟢' : '🔴'}
        </div>
      )}
      <div className="flex flex-1 flex-col justify-between p-3">
        <div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block h-3 w-3 rounded-sm border ${
                item.isVeg ? 'border-green-600 bg-green-600' : 'border-red-600 bg-red-600'
              }`}
              style={{ clipPath: item.isVeg ? 'circle(40%)' : 'none' }}
            />
            <p className="text-sm font-semibold text-gray-800 line-clamp-2">{item.name}</p>
          </div>
          <p className="mt-1 text-sm font-bold text-gray-900">
            {hasVariants ? `From ₹${item.price}` : `₹${item.price}`}
          </p>
        </div>
        <button
          onClick={handleAdd}
          disabled={adding}
          className={`mt-2 w-full rounded-lg py-2 text-sm font-bold transition ${
            adding
              ? 'bg-green-100 text-green-700'
              : 'bg-primary-600 text-white hover:bg-primary-700 active:scale-95'
          }`}
        >
          {adding ? 'Added!' : hasVariants ? 'SELECT' : 'ADD'}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/GuidedProductCard.jsx
git commit -m "feat: add GuidedProductCard component for leaf product display"
```

---

## Task 7: Customer PWA — `GuidedFlowLevel` Component

**Files:**
- Create: `customer-pwa/src/components/GuidedFlowLevel.jsx`

- [ ] **Step 1: Create the level renderer**

This component renders either branch cards (tappable navigation) or leaf product cards.

```jsx
import GuidedProductCard from './GuidedProductCard.jsx';

export default function GuidedFlowLevel({ node, nodes, onNavigate, onAddToCart, onDetailOpen }) {
  // node is null for root level — show rootChildren
  // node has children → branch: render child node cards
  // node has items → leaf: render product cards

  if (node && node.items) {
    // Leaf — product cards
    if (node.items.length === 0) {
      return (
        <div className="flex min-h-[40vh] flex-col items-center justify-center px-4 text-center">
          <p className="text-lg font-semibold text-gray-500">Items currently unavailable</p>
          <p className="mt-1 text-sm text-gray-400">Please go back and try another option</p>
        </div>
      );
    }
    return (
      <div className="grid grid-cols-2 gap-3 px-4 py-4">
        {node.items.map((item) => (
          <GuidedProductCard
            key={item._id}
            item={item}
            onAdd={onAddToCart}
            onDetailOpen={onDetailOpen}
          />
        ))}
      </div>
    );
  }

  // Branch — tappable cards
  const childIds = node ? node.children : [];
  const nodeMap = new Map((nodes || []).map((n) => [n.id, n]));
  const childNodes = childIds.map((id) => nodeMap.get(id)).filter(Boolean);

  if (childNodes.length === 0) return null;

  const useGrid = childNodes.length > 2;

  return (
    <div className={useGrid ? 'grid grid-cols-2 gap-3 px-4 py-4' : 'flex flex-col gap-3 px-4 py-4'}>
      {childNodes.map((child) => (
        <button
          key={child.id}
          onClick={() => onNavigate(child.id)}
          className="group flex flex-col items-center overflow-hidden rounded-2xl border-2 border-gray-200 bg-white shadow-sm transition hover:border-primary-400 hover:shadow-md active:scale-[0.97]"
        >
          {child.imageUrl ? (
            <img
              src={child.imageUrl}
              alt={child.label}
              className="h-32 w-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="flex h-32 w-full items-center justify-center bg-gradient-to-br from-primary-50 to-orange-50 text-4xl">
              🍽️
            </div>
          )}
          <div className="w-full px-4 py-3">
            <p className="text-base font-bold text-gray-800 group-hover:text-primary-700">
              {child.label}
            </p>
          </div>
        </button>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/GuidedFlowLevel.jsx
git commit -m "feat: add GuidedFlowLevel component for branch/leaf rendering"
```

---

## Task 8: Customer PWA — `GuidedFlowView` Component

**Files:**
- Create: `customer-pwa/src/components/GuidedFlowView.jsx`

This is the main component that replaces `DecisionTreeView`. It manages tree navigation state (current node, history stack) and delegates rendering to `GuidedFlowLevel`.

- [ ] **Step 1: Create `GuidedFlowView`**

```jsx
import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';
import GuidedFlowLevel from './GuidedFlowLevel.jsx';

export default function GuidedFlowView({
  restaurantId,
  onAddToCart,
  onSkip,
  onDetailOpen,
  showAiChat,
  planFeatures,
}) {
  const [flowData, setFlowData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentNodeId, setCurrentNodeId] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/ordering-flow`);
        if (res.data?.enabled && res.data.nodes?.length > 0) {
          setFlowData(res.data);
        } else {
          onSkip?.();
        }
      } catch {
        onSkip?.();
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]); // onSkip intentionally excluded — inline arrow, stable identity not needed

  const nodeMap = flowData
    ? new Map(flowData.nodes.map((n) => [n.id, n]))
    : new Map();

  const currentNode = currentNodeId ? nodeMap.get(currentNodeId) : null;

  // For root level, create a virtual node with rootChildren as children
  const displayNode = currentNode || (flowData ? { children: flowData.rootChildren } : null);

  const handleNavigate = useCallback(
    (nodeId) => {
      // Track analytics
      if (restaurantId) {
        const targetNode = nodeMap.get(nodeId);
        api
          .post(`/public/restaurants/${restaurantId}/tree-analytics`, {
            events: [{
              nodeId: currentNodeId || 'root',
              selectedLabel: targetNode?.label || nodeId,
              timestamp: new Date().toISOString(),
            }],
          })
          .catch(() => {});
      }
      setHistory((h) => [...h, currentNodeId]);
      setCurrentNodeId(nodeId);
    },
    [currentNodeId, restaurantId, nodeMap]
  );

  const goBack = () => {
    if (history.length > 0) {
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setCurrentNodeId(prev);
    }
  };

  const handleAddItem = useCallback(
    (item) => {
      onAddToCart?.(item, 1);
    },
    [onAddToCart]
  );

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  if (!flowData) return null;

  const isRoot = currentNodeId === null;
  const isLeaf = currentNode?.items != null;

  return (
    <div className="flex min-h-[60vh] flex-col">
      {/* Header with back button */}
      {!isRoot && (
        <div className="flex items-center gap-3 px-4 pt-4 pb-2">
          <button
            onClick={goBack}
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
          >
            ← Back
          </button>
          {currentNode && (
            <h2 className="text-lg font-bold text-gray-800">{currentNode.label}</h2>
          )}
        </div>
      )}

      {isRoot && (
        <div className="px-4 pt-6 pb-2">
          <h2 className="text-xl font-bold text-gray-800">What are you looking for?</h2>
        </div>
      )}

      {/* Level content */}
      <div className="flex-1">
        <GuidedFlowLevel
          node={displayNode}
          nodes={flowData.nodes}
          onNavigate={handleNavigate}
          onAddToCart={handleAddItem}
          onDetailOpen={onDetailOpen}
        />
      </div>

      {/* Bottom bar: "Don't know?" + "Browse full menu" */}
      <div className="sticky bottom-0 border-t border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center justify-center gap-4">
          {planFeatures?.mood && showAiChat && (
            <button
              onClick={showAiChat}
              className="text-sm font-medium text-primary-600 hover:underline"
            >
              Don't know? Ask me
            </button>
          )}
          <button
            onClick={onSkip}
            className="text-sm font-medium text-gray-500 hover:underline"
          >
            Browse full menu
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/GuidedFlowView.jsx
git commit -m "feat: add GuidedFlowView component replacing DecisionTreeView"
```

---

## Task 9: Customer PWA — Integrate `GuidedFlowView` into Layout

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx`
- Modify: `customer-pwa/src/pages/customer/MenuTab.jsx`

- [ ] **Step 1: Update imports in `CustomerSessionLayout.jsx`**

Replace the DecisionTreeView import (line 70):
```js
// OLD:
import DecisionTreeView from '../components/DecisionTreeView.jsx';
// NEW:
import GuidedFlowView from '../components/GuidedFlowView.jsx';
```

- [ ] **Step 2: Remove `menuCategoryFilter` state**

In `CustomerSessionLayout.jsx`, remove line 144:
```js
// DELETE this line:
const [menuCategoryFilter, setMenuCategoryFilter] = useState(null);
```

- [ ] **Step 3: Replace `DecisionTreeView` with `GuidedFlowView` in the render**

Find the `DecisionTreeView` block (~line 2439-2450) and replace:

```jsx
{/* OLD: */}
{(isCounterRoute || menu?.segment === 'qsr') && counterQsrPhase === 'tree' && tableInfo?.restaurantId ? (
  <DecisionTreeView
    restaurantId={tableInfo.restaurantId}
    onCategoriesSelected={(cats) => {
      setMenuCategoryFilter(Array.isArray(cats) ? cats : []);
      setCounterQsrPhase('menu');
    }}
    onSkip={() => {
      setMenuCategoryFilter(null);
      setCounterQsrPhase('menu');
    }}
  />
) : (
  <Outlet />
)}

{/* NEW: */}
{(isCounterRoute || menu?.segment === 'qsr') && counterQsrPhase === 'tree' && tableInfo?.restaurantId ? (
  <GuidedFlowView
    restaurantId={tableInfo.restaurantId}
    onAddToCart={(item, qty) => addToCart(item, qty)}
    onDetailOpen={(item) => setSelectedItemDetail(item)}
    onSkip={() => setCounterQsrPhase('menu')}
    showAiChat={menu?.planFeatures?.mood ? () => {
      setCounterQsrPhase('menu');
      setSmartBarExpanded(true);
    } : null}
    planFeatures={menu?.planFeatures}
  />
) : (
  <Outlet />
)}
```

- [ ] **Step 4: Remove `menuCategoryFilter` from the context value**

In the context value object (~line 2073), remove:
```js
// DELETE:
menuCategoryFilter,
```

- [ ] **Step 5: Remove `menuCategoryFilter` from `MenuTab.jsx`**

In `customer-pwa/src/pages/customer/MenuTab.jsx`, find lines ~109 and ~149-151:

Remove from destructured context (~line 109):
```js
// DELETE from destructured props:
menuCategoryFilter = null,
```

Remove the filter logic (~line 148-151):
```js
// DELETE these lines:
const itemsFilteredByGuidedTree =
  Array.isArray(menuCategoryFilter) && menuCategoryFilter.length > 0
    ? itemsFilteredByVeg.filter((item) => menuCategoryFilter.includes(item.category))
    : itemsFilteredByVeg;
```

Then rename ALL downstream references from `itemsFilteredByGuidedTree` → `itemsFilteredByVeg`. There are 7 occurrences:

1. **Line 154** — `itemsFilteredByGuidedTree.reduce(...)` in `itemsByCategory` useMemo
2. **Line 158** — `[itemsFilteredByGuidedTree]` dependency array of `itemsByCategory`
3. **Line 212** — `itemsFilteredByGuidedTree.filter(...)` in `todaysSpecials` useMemo
4. **Line 213** — `[itemsFilteredByGuidedTree]` dependency array of `todaysSpecials`
5. **Line 216** — `itemsFilteredByGuidedTree.filter(...)` in `chefSpecials` useMemo
6. **Line 217** — `[itemsFilteredByGuidedTree]` dependency array of `chefSpecials`
7. **Lines 221/224** — `itemsFilteredByGuidedTree.filter(...)` and dependency in `ltoItems` useMemo

Use find-and-replace: `itemsFilteredByGuidedTree` → `itemsFilteredByVeg` (all occurrences in the file).

- [ ] **Step 6: Verify the customer PWA builds**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/customer-pwa && npx vite build 2>&1 | tail -5`
Expected: Build succeeds

- [ ] **Step 7: Commit**

```bash
git add customer-pwa/src/layouts/CustomerSessionLayout.jsx customer-pwa/src/pages/customer/MenuTab.jsx
git commit -m "feat: integrate GuidedFlowView, remove menuCategoryFilter"
```

---

## Task 10: Admin Dashboard — `TreeFlowBuilder` Component

**Files:**
- Create: `client/src/pages/owner/TreeFlowBuilder.jsx`

This is a generic, reusable tree builder used by both the ordering-flow page and the Fast POS config. It receives `flowKey` (`'guidedFlow'` or `'fastPosFlow'`), the API paths, and the plan feature name.

- [ ] **Step 1: Create `TreeFlowBuilder.jsx`**

```jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const genId = () => `node_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

export default function TreeFlowBuilder({ getUrl, putUrl, restaurant }) {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [enabled, setEnabled] = useState(false);
  const [rootChildren, setRootChildren] = useState([]);
  const [nodes, setNodes] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [expandedNodeId, setExpandedNodeId] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(getUrl),
      axios.get(`/restaurants/${restaurantId}/menu/items`).catch(() => ({ data: [] })),
    ]).then(([flowRes, itemsRes]) => {
      const flow = flowRes.data;
      setEnabled(flow.enabled === true);
      setRootChildren(flow.rootChildren || []);
      setNodes(flow.nodes || []);
      setMenuItems(Array.isArray(itemsRes.data) ? itemsRes.data : itemsRes.data?.items || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [restaurantId, getUrl]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const getNodeDepth = useCallback((nodeId, visited = new Set()) => {
    if (visited.has(nodeId)) return 0;
    visited.add(nodeId);
    const node = nodeMap.get(nodeId);
    if (!node || !node.children?.length) return 1;
    let max = 0;
    for (const cid of node.children) max = Math.max(max, getNodeDepth(cid, visited));
    return 1 + max;
  }, [nodeMap]);

  const getParentDepth = useCallback((nodeId) => {
    // Walk up from rootChildren to find depth of this node
    const findDepth = (targetId, currentIds, depth) => {
      for (const id of currentIds) {
        if (id === targetId) return depth;
        const n = nodeMap.get(id);
        if (n?.children) {
          const found = findDepth(targetId, n.children, depth + 1);
          if (found !== -1) return found;
        }
      }
      return -1;
    };
    return findDepth(nodeId, rootChildren, 1);
  }, [rootChildren, nodeMap]);

  const updateNode = (nodeId, updates) => {
    setNodes((prev) => prev.map((n) => n.id === nodeId ? { ...n, ...updates } : n));
  };

  const addChildNode = (parentId) => {
    const newId = genId();
    const newNode = { id: newId, label: '', menuItemIds: [] };
    setNodes((prev) => {
      const updated = prev.map((n) =>
        n.id === parentId
          ? { ...n, children: [...(n.children || []), newId], menuItemIds: undefined }
          : n
      );
      return [...updated, newNode];
    });
    setExpandedNodeId(newId);
  };

  const addRootNode = () => {
    const newId = genId();
    setNodes((prev) => [...prev, { id: newId, label: '', children: [], menuItemIds: [] }]);
    setRootChildren((prev) => [...prev, newId]);
    setExpandedNodeId(newId);
  };

  const removeNode = (nodeId) => {
    // Remove node and all descendants
    const idsToRemove = new Set();
    const collectIds = (id) => {
      idsToRemove.add(id);
      const n = nodeMap.get(id);
      if (n?.children) n.children.forEach(collectIds);
    };
    collectIds(nodeId);

    setNodes((prev) => prev
      .filter((n) => !idsToRemove.has(n.id))
      .map((n) => n.children
        ? { ...n, children: n.children.filter((c) => !idsToRemove.has(c)) }
        : n
      )
    );
    setRootChildren((prev) => prev.filter((id) => !idsToRemove.has(id)));
  };

  const toggleNodeType = (nodeId) => {
    setNodes((prev) => prev.map((n) => {
      if (n.id !== nodeId) return n;
      if (n.children?.length > 0) {
        // Switch to leaf — remove children
        return { ...n, children: undefined, menuItemIds: [] };
      }
      // Switch to branch
      return { ...n, children: [], menuItemIds: undefined };
    }));
  };

  const toggleMenuItem = (nodeId, itemId) => {
    setNodes((prev) => prev.map((n) => {
      if (n.id !== nodeId) return n;
      const current = n.menuItemIds || [];
      const idStr = itemId.toString();
      const has = current.some((id) => id.toString() === idStr);
      return {
        ...n,
        menuItemIds: has
          ? current.filter((id) => id.toString() !== idStr)
          : [...current, itemId],
      };
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await axios.put(putUrl, { enabled, rootChildren, nodes });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const renderNode = (nodeId, depth) => {
    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const isBranch = Array.isArray(node.children);
    const isLeaf = !isBranch;
    const isExpanded = expandedNodeId === nodeId;
    const itemCount = node.menuItemIds?.length || 0;
    const childCount = node.children?.length || 0;
    const canAddChild = depth < 4;

    return (
      <div key={nodeId} className="rounded-xl border bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              onClick={() => setExpandedNodeId(isExpanded ? null : nodeId)}
              className="text-gray-400 hover:text-gray-600"
            >
              {isExpanded ? '▼' : '▶'}
            </button>
            <input
              placeholder="Label (e.g. Ice Cream)"
              value={node.label}
              onChange={(e) => updateNode(nodeId, { label: e.target.value })}
              className="flex-1 min-w-0 rounded-lg border px-3 py-1.5 text-sm font-medium"
            />
            <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">
              L{depth} · {isBranch ? `${childCount} children` : `${itemCount} items`}
            </span>
          </div>
          <div className="flex items-center gap-2 ml-2">
            <button
              onClick={() => toggleNodeType(nodeId)}
              className="text-xs text-primary-600 hover:underline"
            >
              {isBranch ? 'Make leaf' : 'Make branch'}
            </button>
            <button
              onClick={() => removeNode(nodeId)}
              className="text-xs text-red-500 hover:underline"
            >
              Delete
            </button>
          </div>
        </div>

        {isExpanded && isBranch && (
          <div className="mt-4 ml-6 space-y-3">
            {node.children.map((childId) => renderNode(childId, depth + 1))}
            {canAddChild && (
              <button
                onClick={() => addChildNode(nodeId)}
                className="text-sm font-medium text-primary-600 hover:underline"
              >
                + Add child
              </button>
            )}
            {!canAddChild && (
              <p className="text-xs text-amber-600">Max depth reached (4 levels)</p>
            )}
          </div>
        )}

        {isExpanded && isLeaf && (
          <div className="mt-4 ml-6">
            <p className="mb-2 text-xs font-semibold text-gray-500 uppercase">Select menu items:</p>
            <div className="max-h-60 overflow-y-auto space-y-1">
              {menuItems
                .filter((i) => i.isAvailable !== false)
                .map((item) => {
                  const selected = (node.menuItemIds || []).some(
                    (id) => id.toString() === item._id.toString()
                  );
                  return (
                    <label key={item._id} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-gray-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleMenuItem(nodeId, item._id)}
                        className="accent-primary-600"
                      />
                      <span className={`h-2.5 w-2.5 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-600'}`} />
                      <span className="text-sm text-gray-700">{item.name}</span>
                      <span className="text-xs text-gray-400 ml-auto">₹{item.price}</span>
                    </label>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  return (
    <div className="space-y-6">
      {/* Enable toggle */}
      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-5 w-5 accent-primary-600"
        />
        <span className="text-sm font-semibold text-gray-700">Enable guided flow</span>
      </label>

      {enabled && (
        <>
          <div className="space-y-3">
            {rootChildren.map((nodeId) => renderNode(nodeId, 1))}
          </div>
          <button
            onClick={addRootNode}
            className="text-sm font-medium text-primary-600 hover:underline"
          >
            + Add top-level category
          </button>
        </>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      {saved && <p className="text-sm text-green-600">Saved!</p>}

      <button
        onClick={handleSave}
        disabled={saving}
        className="rounded-xl bg-primary-600 px-8 py-3 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/TreeFlowBuilder.jsx
git commit -m "feat: add generic TreeFlowBuilder component for guided/fast-pos trees"
```

---

## Task 11: Admin — Update DecisionTreeBuilder to Use TreeFlowBuilder

**Files:**
- Modify: `client/src/pages/owner/DecisionTreeBuilder.jsx`

- [ ] **Step 1: Rewrite `DecisionTreeBuilder.jsx` to wrap `TreeFlowBuilder`**

Replace the entire file content:

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import TreeFlowBuilder from './TreeFlowBuilder.jsx';

export default function DecisionTreeBuilder() {
  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  if (restaurant && !hasPlanFeature(restaurant, 'decisionTree')) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <PageHeader title="Ordering Flow" description="Configure guided ordering for customers." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade your plan to customize the guided ordering flow.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <PageHeader
        title="Ordering Flow"
        description="Build a guided category tree for customer ordering"
      />
      <div className="mt-6">
        <TreeFlowBuilder
          getUrl="/restaurants/me/guided-flow"
          putUrl="/restaurants/me/guided-flow"
          restaurant={restaurant}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Verify dashboard builds**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/client && npx vite build 2>&1 | tail -5`

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/DecisionTreeBuilder.jsx
git commit -m "feat: rewrite DecisionTreeBuilder to use TreeFlowBuilder"
```

---

## Task 12: Admin — Add Fast POS Flow Config to QsrPosPage

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx`

- [ ] **Step 1: Add TreeFlowBuilder tab to QsrPosPage**

At the top of `QsrPosPage.jsx`, add the import:
```js
import TreeFlowBuilder from './TreeFlowBuilder.jsx';
```

Add a `tab` state near the other state declarations:
```js
const [activeTab, setActiveTab] = useState('pos'); // 'pos' | 'layout'
```

In the render, after the existing plan gate check but before the main POS content, add a tab switcher:

```jsx
{/* Tab bar */}
<div className="mb-6 flex gap-2">
  <button
    onClick={() => setActiveTab('pos')}
    className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
      activeTab === 'pos' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'
    }`}
  >
    Quick POS
  </button>
  {hasPlanFeature(restaurant, 'fastPos') && (
    <button
      onClick={() => setActiveTab('layout')}
      className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
        activeTab === 'layout' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'
      }`}
    >
      Configure Layout
    </button>
  )}
</div>

{activeTab === 'layout' ? (
  <TreeFlowBuilder
    getUrl="/restaurants/me/fast-pos-flow"
    putUrl="/restaurants/me/fast-pos-flow"
    restaurant={restaurant}
  />
) : (
  /* existing POS content goes here */
)}
```

Wrap the existing POS UI in the `activeTab === 'pos'` branch.

- [ ] **Step 2: Verify dashboard builds**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/client && npx vite build 2>&1 | tail -5`

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/QsrPosPage.jsx
git commit -m "feat: add Configure Layout tab to Fast POS page"
```

---

## Task 13: Migration Script

**Files:**
- Create: `server/scripts/migrate-ordering-flow.js`

One-time script to convert existing `settings.orderingFlow` data to `settings.guidedFlow`.

- [ ] **Step 1: Create the migration script**

```js
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: resolve(__dirname, '../.env') });

async function migrate() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB');

  const Restaurant = mongoose.connection.collection('restaurants');

  // Find restaurants with guided ordering flow
  const guidedRestaurants = await Restaurant.find({
    'settings.orderingFlow.mode': 'guided',
    'settings.orderingFlow.decisionTree': { $exists: true, $ne: [] },
  }).toArray();

  console.log(`Found ${guidedRestaurants.length} restaurants with guided ordering flow`);

  for (const r of guidedRestaurants) {
    const oldTree = r.settings.orderingFlow.decisionTree;
    if (!oldTree || oldTree.length === 0) continue;

    try {
      // Convert old decision tree nodes to new format
      // Old: { id, question, options: [{ label, nextNodeId, categories }] }
      // New: { id, label, children?, menuItemIds? }
      const newNodes = [];
      const rootNodeOptions = oldTree[0]?.options || [];

      // Each old node's options become child nodes
      for (const oldNode of oldTree) {
        for (const opt of oldNode.options) {
          const nodeId = `${oldNode.id}_${opt.label.toLowerCase().replace(/\s+/g, '_')}`;

          if (opt.nextNodeId) {
            // Branch — points to another question
            const targetNode = oldTree.find((n) => n.id === opt.nextNodeId);
            if (targetNode) {
              const childIds = targetNode.options.map(
                (o) => `${targetNode.id}_${o.label.toLowerCase().replace(/\s+/g, '_')}`
              );
              newNodes.push({
                id: nodeId,
                label: opt.label,
                children: childIds,
              });
            }
          } else if (opt.categories?.length > 0) {
            // Leaf — resolve categories to menuItemIds
            const MenuItem = mongoose.connection.collection('menuitems');
            const items = await MenuItem.find({
              restaurantId: r._id,
              category: { $in: opt.categories },
              isAvailable: true,
            }).project({ _id: 1 }).toArray();

            newNodes.push({
              id: nodeId,
              label: opt.label,
              menuItemIds: items.map((i) => i._id),
            });
          }
        }
      }

      // Root children are from the first node's options
      const rootChildIds = rootNodeOptions.map(
        (o) => `${oldTree[0].id}_${o.label.toLowerCase().replace(/\s+/g, '_')}`
      );

      await Restaurant.updateOne(
        { _id: r._id },
        {
          $set: {
            'settings.guidedFlow': {
              enabled: true,
              rootChildren: rootChildIds,
              nodes: newNodes,
            },
          },
        }
      );

      console.log(`Migrated restaurant ${r.name} (${r._id}): ${newNodes.length} nodes`);
    } catch (err) {
      console.error(`Failed to migrate ${r.name} (${r._id}):`, err.message);
    }
  }

  // Set guidedFlow.enabled = false for direct-mode restaurants
  const directResult = await Restaurant.updateMany(
    {
      $or: [
        { 'settings.orderingFlow.mode': 'direct' },
        { 'settings.orderingFlow': { $exists: false } },
      ],
      'settings.guidedFlow': { $exists: false },
    },
    {
      $set: {
        'settings.guidedFlow': { enabled: false },
      },
    }
  );

  console.log(`Set ${directResult.modifiedCount} restaurants to guidedFlow.enabled = false`);

  await mongoose.disconnect();
  console.log('Migration complete');
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
```

- [ ] **Step 2: Verify script has no syntax errors**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && node --check scripts/migrate-ordering-flow.js`
Expected: No output (clean exit = no syntax errors)

**WARNING:** Do NOT run `node scripts/migrate-ordering-flow.js` — it will execute against the live database. This is a one-time script to be run manually when ready for production migration.

- [ ] **Step 3: Commit**

```bash
git add server/scripts/migrate-ordering-flow.js
git commit -m "feat: add one-time migration script from orderingFlow to guidedFlow"
```

---

## Task 14: Extract Shared Tree Validation Helper

**Files:**
- Create: `server/src/utils/validateTreeNodes.js`
- Modify: `server/src/controllers/restaurant.controller.js`

After Tasks 2 and 3, the validation logic is duplicated. Extract it.

- [ ] **Step 1: Create `validateTreeNodes.js`**

```js
import MenuItem from '../models/MenuItem.js';

/**
 * Validates a tree of nodes with rootChildren.
 * Returns { valid: true } or { valid: false, error: 'message' }.
 */
export async function validateTreeNodes(nodes, rootChildren, restaurantId) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { valid: false, error: 'nodes must be a non-empty array' };
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (!node.id || !node.label) {
      return { valid: false, error: `Node "${node.id || '?'}" must have id and label` };
    }
    const isBranch = Array.isArray(node.children) && node.children.length > 0;
    const isLeaf = Array.isArray(node.menuItemIds) && node.menuItemIds.length > 0;
    if (isBranch && isLeaf) return { valid: false, error: `Node "${node.label}" cannot be both branch and leaf` };
    if (!isBranch && !isLeaf) return { valid: false, error: `Node "${node.label}" must have children or menuItemIds` };
    if (isBranch) {
      for (const childId of node.children) {
        if (!nodeMap.has(childId)) return { valid: false, error: `Node "${node.label}" references missing child "${childId}"` };
      }
    }
  }

  if (!Array.isArray(rootChildren) || rootChildren.length === 0) {
    return { valid: false, error: 'rootChildren must have at least 1 entry' };
  }
  for (const rc of rootChildren) {
    if (!nodeMap.has(rc)) return { valid: false, error: `rootChildren references missing node "${rc}"` };
  }

  // Max depth 4
  const getDepth = (nodeId, visited = new Set()) => {
    if (visited.has(nodeId)) return 0;
    visited.add(nodeId);
    const nd = nodeMap.get(nodeId);
    if (!nd || !nd.children) return 1;
    let max = 0;
    for (const cid of nd.children) max = Math.max(max, getDepth(cid, visited));
    return 1 + max;
  };
  for (const rc of rootChildren) {
    if (getDepth(rc) > 4) return { valid: false, error: 'Tree exceeds maximum depth of 4 levels' };
  }

  // All reachable
  const reachable = new Set();
  const stack = [...rootChildren];
  while (stack.length > 0) {
    const id = stack.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    const nd = nodeMap.get(id);
    if (nd?.children) stack.push(...nd.children);
  }
  const orphans = nodes.filter((n) => !reachable.has(n.id));
  if (orphans.length > 0) return { valid: false, error: `Unreachable nodes: ${orphans.map((n) => n.label).join(', ')}` };

  // Menu items exist
  const allItemIds = nodes.flatMap((n) => n.menuItemIds || []);
  if (allItemIds.length > 0) {
    const existingCount = await MenuItem.countDocuments({ _id: { $in: allItemIds }, restaurantId });
    if (existingCount !== allItemIds.length) return { valid: false, error: 'Some menu item IDs do not exist in your menu' };
  }

  return { valid: true };
}
```

- [ ] **Step 2: Update both controller functions to use the helper**

In `restaurant.controller.js`, replace the inline validation in both `updateGuidedFlow` and `updateFastPosFlow` with:

```js
import { validateTreeNodes } from '../utils/validateTreeNodes.js';

// In updateGuidedFlow / updateFastPosFlow:
if (enabled && Array.isArray(nodes) && nodes.length > 0) {
  const result = await validateTreeNodes(nodes, rootChildren, restaurantId);
  if (!result.valid) return res.status(400).json({ error: result.error });
}
```

- [ ] **Step 3: Verify server starts**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && node -e "import('./src/app.js').then(() => console.log('OK')).catch(e => console.error(e))"`

- [ ] **Step 4: Commit**

```bash
git add server/src/utils/validateTreeNodes.js server/src/controllers/restaurant.controller.js
git commit -m "refactor: extract shared validateTreeNodes helper"
```

---

## Task 15: End-to-End Smoke Test

No new files — manual verification of the full flow.

- [ ] **Step 1: Start the server**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/server && npm run dev`

- [ ] **Step 2: Start the client**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/client && npm run dev`

- [ ] **Step 3: Start the customer PWA**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb/customer-pwa && npm run dev`

- [ ] **Step 4: Test owner flow — guided flow builder**

1. Login as restaurant owner
2. Navigate to Ordering Flow page
3. Enable guided flow
4. Add top-level nodes: "Ice Cream", "Shakes", "Sides"
5. Add children to "Ice Cream": "Kulfi", "Sundae"
6. Mark "Kulfi" and "Sundae" as leaves, select menu items
7. Save — should succeed without errors

- [ ] **Step 5: Test customer PWA**

1. Open kiosk/counter URL for the restaurant
2. Should see guided flow with "Ice Cream", "Shakes", "Sides" cards
3. Tap "Ice Cream" → should see "Kulfi", "Sundae"
4. Tap "Kulfi" → should see product cards with Add buttons
5. Tap "Add" → item added to cart, stays on leaf screen
6. Tap "← Back" → returns to previous level
7. Tap "Browse full menu" → exits to regular menu

- [ ] **Step 6: Test Fast POS layout config**

1. Navigate to Fast POS page
2. Click "Configure Layout" tab
3. Build a tree, save
4. Verify it saves independently from the guided flow

- [ ] **Step 7: Final commit with any fixes**

If any small fixes were needed during smoke testing, commit them now.

---

## Deferred Features (Follow-up Tasks)

These spec requirements are intentionally deferred to a follow-up plan to keep this implementation focused on the core flow:

1. **Drag-to-reorder nodes** (spec line 130) — Add `@dnd-kit/core` or similar to `TreeFlowBuilder` for reordering nodes within a level. Currently nodes display in insertion order.

2. **"Preview as customer" button** (spec line 133) — Add a preview modal in `TreeFlowBuilder` that renders the `GuidedFlowView` component with the current tree data, simulating the customer experience.

3. **Fast POS staff-facing tile UI** (spec lines 110-115) — The config builder is implemented (Task 12), but the actual staff-facing tile drill-down UI (compact tiles, breadcrumbs, instant-add) on the QsrPosPage is deferred. Currently the POS page continues to use the flat item grid.

4. **Upsell integration at leaf level** — The spec (line 79) mentions upsell slide-up after adding an item from a leaf. The existing upsell engine in `CustomerSessionLayout.jsx` already fires on `addToCart` calls (lines 380-412), so this should work automatically when items are added from the guided flow. Verify during smoke testing and add guided-flow-specific tuning if needed.
