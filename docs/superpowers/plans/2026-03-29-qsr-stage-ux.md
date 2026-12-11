# QSR "The Stage" UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the broken multi-layer QSR counter flow with a single-screen "Stage" experience — craving cards for discovery, inline item lists, floating cart pill, no bottom tab bar.

**Architecture:** `QsrStage` is a state-machine component (`landing` / `craving-items` / `full-menu`) rendered as the `<Outlet />` for counter routes. It consumes `CustomerSessionContext` for all data and actions. Cart becomes a slide-up sheet instead of a routed page. Order status moves to a bell icon panel. No new API endpoints needed — existing `/ordering-flow` and menu data power everything.

**Tech Stack:** React 18, Tailwind CSS, Zustand-free (context-based state), existing Vite + PWA setup.

---

## File Structure

### New files (all under `customer-pwa/src/`)
| File | Responsibility |
|------|---------------|
| `components/qsr/QsrStage.jsx` | State machine: `landing` / `craving-items` / `full-menu`. Renders one of three child components based on state. Manages transitions. |
| `components/qsr/QsrTopBar.jsx` | Slim top bar: restaurant name or back arrow + label on left, bell icon with badge on right. |
| `components/qsr/CravingGrid.jsx` | 2-column craving card grid. Reads ordering-flow tree or auto-generates from menu. |
| `components/qsr/UsualCard.jsx` | Full-width returning customer card with one-tap reorder. |
| `components/qsr/CravingItemList.jsx` | Filtered item list for a selected craving. Renders `QsrItemCard` for each item. |
| `components/qsr/QsrItemCard.jsx` | Compact horizontal card: 64px image left, info + ADD/stepper right. |
| `components/qsr/CartPill.jsx` | Floating bottom-center pill: item count + total. Opens CartSheet. |
| `components/qsr/CartSheet.jsx` | Slide-up bottom sheet (~85vh) wrapping cart logic extracted from CartPage. |
| `components/qsr/OrderStatusPanel.jsx` | Slide-down panel from bell icon showing token + status. |
| `components/qsr/QsrFullMenu.jsx` | Wraps existing MenuTab internals (category sorting, items, intersection observer) without MenuHeader. Uses QsrTopBar. |
| `components/qsr/WaterNudgePill.jsx` | Subtle inline pill "Add water?" with Cold/Room temp. Replaces banner. |

### Modified files
| File | Changes |
|------|---------|
| `SessionRoutes.jsx:52-67` | Counter routes render `QsrStage` instead of `MenuTab` as the menu route child. |
| `layouts/CustomerSessionLayout.jsx:2530-2544` | For counter routes: skip `GuidedFlowView` conditional, just render `<Outlet />`. |
| `layouts/CustomerSessionLayout.jsx:2769` | For counter routes: skip `BottomNav` rendering. |
| `layouts/CustomerSessionLayout.jsx:2523-2529` | For counter routes: skip `WaterNudgeBanner` (handled by `WaterNudgePill` inside QsrStage). |
| `layouts/CustomerSessionLayout.jsx:2625-2634` | For counter routes: skip `UpsellPrompt` modal rendering. |
| `tailwind.config.js` | Add new keyframes: `pill-enter`, `pill-bump`, `crossfade-in`, `crossfade-out`, `sheet-up`, `sheet-down`, `number-roll`. |

---

## Task 1: Add Tailwind Animation Keyframes

**Files:**
- Modify: `customer-pwa/tailwind.config.js`

- [ ] **Step 1: Add QSR animation keyframes to Tailwind config**

```javascript
// In tailwind.config.js, inside theme.extend.keyframes, add after 'confetti-pop':
        'pill-enter': {
          from: { transform: 'translateY(100%)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        'pill-bump': {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.08)' },
          '100%': { transform: 'scale(1)' },
        },
        'crossfade-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'crossfade-out': {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
        'sheet-up': {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        'sheet-down': {
          from: { transform: 'translateY(0)' },
          to: { transform: 'translateY(100%)' },
        },
        'number-roll': {
          from: { transform: 'translateY(-100%)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
        'token-scale': {
          from: { transform: 'scale(0.8)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
```

And inside `theme.extend` (add new `animation` key after `keyframes`):

```javascript
      animation: {
        'pill-enter': 'pill-enter 300ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        'pill-bump': 'pill-bump 200ms ease-out',
        'crossfade-in': 'crossfade-in 200ms ease-out',
        'crossfade-out': 'crossfade-out 150ms ease-out',
        'sheet-up': 'sheet-up 300ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        'sheet-down': 'sheet-down 200ms ease-in',
        'number-roll': 'number-roll 200ms ease-out',
        'token-scale': 'token-scale 300ms cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
```

- [ ] **Step 2: Verify Tailwind picks up the config**

Run: `cd customer-pwa && npx tailwindcss --content './src/**/*.jsx' --config tailwind.config.js | head -5`
Expected: No config errors.

- [ ] **Step 3: Commit**

```bash
git add customer-pwa/tailwind.config.js
git commit -m "feat(qsr): add animation keyframes for Stage UX transitions"
```

---

## Task 2: QsrTopBar Component

**Files:**
- Create: `customer-pwa/src/components/qsr/QsrTopBar.jsx`

- [ ] **Step 1: Create the QsrTopBar component**

```jsx
import { useState } from 'react';

export default function QsrTopBar({
  restaurantName,
  backLabel,
  onBack,
  orderCount = 0,
  onBellClick,
}) {
  const showBack = !!backLabel && !!onBack;

  return (
    <div className="flex h-12 items-center justify-between bg-white px-4">
      <div className="flex items-center gap-2 min-w-0">
        {showBack ? (
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 text-gray-700 active:scale-95 transition"
            aria-label="Go back"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            <span className="text-base font-semibold truncate">{backLabel}</span>
          </button>
        ) : (
          <h1 className="text-base font-semibold text-gray-900 truncate">
            {restaurantName}
          </h1>
        )}
      </div>
      <button
        type="button"
        onClick={onBellClick}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 transition"
        aria-label={orderCount > 0 ? `${orderCount} active orders` : 'Order status'}
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
        {orderCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary-600 text-[10px] font-bold text-white animate-scale-in">
            {orderCount}
          </span>
        )}
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/QsrTopBar.jsx
git commit -m "feat(qsr): add QsrTopBar component — slim top bar with back nav and bell icon"
```

---

## Task 3: QsrItemCard Component

**Files:**
- Create: `customer-pwa/src/components/qsr/QsrItemCard.jsx`

- [ ] **Step 1: Create the compact horizontal item card**

```jsx
import { useState } from 'react';

const IMG_SIZE = 'h-16 w-16';

function AddStepper({ qty, onAdd, onRemove }) {
  if (qty === 0) {
    return (
      <button
        type="button"
        onClick={onAdd}
        className="rounded-lg border border-primary-600 px-4 py-1.5 text-sm font-semibold text-primary-600 active:scale-95 transition"
      >
        ADD
      </button>
    );
  }
  return (
    <div className="flex items-center gap-0 rounded-lg border border-primary-600 overflow-hidden">
      <button
        type="button"
        onClick={onRemove}
        className="px-2.5 py-1.5 text-sm font-bold text-primary-600 active:bg-primary-50 transition"
        aria-label="Remove one"
      >
        –
      </button>
      <span className="min-w-[24px] text-center text-sm font-bold text-primary-700">{qty}</span>
      <button
        type="button"
        onClick={onAdd}
        className="px-2.5 py-1.5 text-sm font-bold text-primary-600 active:bg-primary-50 transition"
        aria-label="Add one"
      >
        +
      </button>
    </div>
  );
}

export default function QsrItemCard({
  item,
  effectivePrice,
  cartQty = 0,
  isBestseller = false,
  onAddToCart,
  onViewDetail,
  avgRating,
}) {
  const unavailable = item.isAvailable === false;
  const hasVariants = item.priceVariants?.length > 1 || item.modifierGroups?.length > 0;

  const handleAdd = (e) => {
    e.stopPropagation();
    if (hasVariants) {
      onViewDetail?.(item);
      return;
    }
    onAddToCart?.(item, 1, effectivePrice);
  };

  const handleRemove = (e) => {
    e.stopPropagation();
    onAddToCart?.(item, -1, effectivePrice);
  };

  const handleCardTap = () => {
    onViewDetail?.(item);
  };

  return (
    <div
      className={`flex gap-3 rounded-xl bg-white p-3 shadow-sm border border-gray-100 transition active:scale-[0.99] ${unavailable ? 'opacity-50' : ''}`}
      onClick={unavailable ? undefined : handleCardTap}
      role={unavailable ? undefined : 'button'}
      tabIndex={unavailable ? undefined : 0}
    >
      {/* Image */}
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt={item.name}
          className={`${IMG_SIZE} shrink-0 rounded-lg object-cover`}
          loading="lazy"
        />
      ) : (
        <div className={`${IMG_SIZE} shrink-0 rounded-lg bg-gray-100 flex items-center justify-center`}>
          <span className={`text-xl ${item.isVeg === false ? 'text-red-500' : 'text-green-500'}`}>
            {item.isVeg === false ? '🔴' : '🟢'}
          </span>
        </div>
      )}

      {/* Info */}
      <div className="flex flex-1 flex-col justify-between min-w-0">
        <div>
          <div className="flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm border ${item.isVeg === false ? 'border-red-500 bg-red-500' : 'border-green-600 bg-green-600'}`} />
            {isBestseller && <span className="text-xs" aria-label="Bestseller">🔥</span>}
            <span className="text-sm font-semibold text-gray-900 truncate">{item.name}</span>
          </div>
          {item.description && (
            <p className="mt-0.5 text-xs text-gray-500 truncate">{item.description}</p>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-gray-900">
              {hasVariants && effectivePrice ? 'from ' : ''}₹{effectivePrice ?? item.price}
            </span>
            {avgRating && (
              <span className="text-xs text-gray-400">★{avgRating.toFixed(1)}</span>
            )}
          </div>
          {unavailable ? (
            <span className="text-xs text-gray-400">Unavailable</span>
          ) : (
            <div onClick={(e) => e.stopPropagation()}>
              <AddStepper qty={cartQty} onAdd={handleAdd} onRemove={handleRemove} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/QsrItemCard.jsx
git commit -m "feat(qsr): add QsrItemCard — compact horizontal card with inline stepper"
```

---

## Task 4: CravingGrid + UsualCard Components

**Files:**
- Create: `customer-pwa/src/components/qsr/CravingGrid.jsx`
- Create: `customer-pwa/src/components/qsr/UsualCard.jsx`

- [ ] **Step 1: Create UsualCard**

```jsx
export default function UsualCard({ customerName, items, total, onReorder, onDismiss }) {
  const firstName = customerName ? customerName.split(' ')[0] : '';
  const summary = items
    .map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}${(i.qty || 1) > 1 ? ` × ${i.qty}` : ''}`)
    .join(' + ');

  return (
    <div className="rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-orange-50 p-4 shadow-sm">
      <p className="text-sm font-semibold text-gray-900">
        👋 Welcome back{firstName ? `, ${firstName}` : ''}!
      </p>
      <p className="mt-1.5 text-sm text-gray-600 line-clamp-2">{summary}</p>
      <p className="mt-1 text-base font-bold text-primary-700">₹{total ?? 0}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onReorder}
          className="flex-1 rounded-lg bg-primary-600 py-2.5 text-sm font-semibold text-white active:scale-[0.98] transition"
        >
          Reorder
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-600 active:scale-[0.98] transition"
        >
          Change
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create CravingGrid**

```jsx
import { useState, useEffect, useMemo } from 'react';
import { api } from '@/api.js';
import UsualCard from './UsualCard.jsx';

const DEFAULT_CRAVINGS = [
  { id: 'quick', label: 'Quick Bite', emoji: '🍿', courseOrders: [1], gradient: 'from-amber-50 to-orange-50', border: 'border-amber-200' },
  { id: 'meal', label: 'Full Meal', emoji: '🍛', courseOrders: [2, 3, 4], gradient: 'from-rose-50 to-pink-50', border: 'border-rose-200' },
  { id: 'drinks', label: 'Just Drinks', emoji: '🥤', courseOrders: [5], gradient: 'from-sky-50 to-blue-50', border: 'border-sky-200' },
];

const COMBO_CARD = { id: 'combos', label: 'Combo Deals', emoji: '🎁', gradient: 'from-emerald-50 to-green-50', border: 'border-emerald-200' };

export default function CravingGrid({
  restaurantId,
  menuItems = [],
  comboTemplates = [],
  usualHistory,
  usualLoading,
  customerName,
  onSelectCraving,
  onSelectCombos,
  onReorderUsual,
  onFullMenu,
}) {
  const [treeNodes, setTreeNodes] = useState(null);
  const [usualDismissed, setUsualDismissed] = useState(false);

  // Try loading the ordering-flow tree
  useEffect(() => {
    if (!restaurantId) return;
    api.get(`/public/restaurants/${restaurantId}/ordering-flow`)
      .then((res) => {
        const d = res.data;
        if (d?.enabled && Array.isArray(d.nodes) && d.nodes.length > 0) {
          setTreeNodes(d);
        }
      })
      .catch(() => {});
  }, [restaurantId]);

  // Build craving cards from tree or defaults
  const cravings = useMemo(() => {
    if (treeNodes) {
      // Use root children from tree as craving cards
      const rootIds = treeNodes.rootChildren || [];
      const nodeMap = new Map(treeNodes.nodes.map((n) => [n.id, n]));
      const cards = rootIds.slice(0, 6).map((id) => {
        const node = nodeMap.get(id);
        return {
          id,
          label: node?.label || id,
          emoji: node?.emoji || '🍽️',
          gradient: 'from-gray-50 to-slate-50',
          border: 'border-gray-200',
          treeNodeId: id,
          itemCount: countTreeItems(node, nodeMap),
        };
      });
      return cards;
    }

    // Auto-generate from menu items
    const cards = DEFAULT_CRAVINGS
      .map((c) => {
        const count = menuItems.filter(
          (i) => i.isAvailable !== false && c.courseOrders.includes(i.courseOrder)
        ).length;
        return count > 0 ? { ...c, itemCount: count } : null;
      })
      .filter(Boolean);

    if (comboTemplates.length > 0) {
      cards.push({ ...COMBO_CARD, itemCount: comboTemplates.length });
    }

    return cards.slice(0, 6);
  }, [treeNodes, menuItems, comboTemplates]);

  const showUsual = !usualDismissed && !usualLoading && usualHistory?.items?.length > 0;

  // Small menu shortcut — fewer than 10 items, skip cards
  if (menuItems.filter((i) => i.isAvailable !== false).length < 10 && !treeNodes) {
    // Signal parent to go straight to full menu
    useEffect(() => { onFullMenu?.(); }, []);
    return null;
  }

  return (
    <div className="px-4 py-4 space-y-4">
      {showUsual && (
        <UsualCard
          customerName={customerName}
          items={usualHistory.items}
          total={usualHistory.total}
          onReorder={() => onReorderUsual?.(usualHistory.items, usualHistory.total)}
          onDismiss={() => setUsualDismissed(true)}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        {cravings.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => {
              if (card.id === 'combos') {
                onSelectCombos?.();
              } else {
                onSelectCraving?.(card);
              }
            }}
            className={`flex h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border bg-gradient-to-br shadow-sm active:scale-[0.97] transition ${card.gradient} ${card.border}`}
          >
            <span className="text-3xl">{card.emoji}</span>
            <span className="text-sm font-bold text-gray-900">{card.label}</span>
            {card.itemCount > 0 && (
              <span className="text-xs text-gray-400">{card.itemCount} items</span>
            )}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onFullMenu}
        className="mx-auto flex items-center gap-1.5 rounded-full px-5 py-2 text-sm font-semibold text-gray-500 hover:text-gray-700 transition"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
        </svg>
        Full Menu
      </button>
    </div>
  );
}

function countTreeItems(node, nodeMap) {
  if (!node) return 0;
  let count = node.items?.length || 0;
  (node.children || []).forEach((childId) => {
    count += countTreeItems(nodeMap.get(childId), nodeMap);
  });
  return count;
}
```

- [ ] **Step 3: Commit**

```bash
git add customer-pwa/src/components/qsr/UsualCard.jsx customer-pwa/src/components/qsr/CravingGrid.jsx
git commit -m "feat(qsr): add CravingGrid and UsualCard — craving card discovery with returning customer support"
```

---

## Task 5: CravingItemList Component

**Files:**
- Create: `customer-pwa/src/components/qsr/CravingItemList.jsx`

- [ ] **Step 1: Create the filtered item list for a selected craving**

```jsx
import { useMemo } from 'react';
import QsrItemCard from './QsrItemCard.jsx';

export default function CravingItemList({
  craving,
  menuItems = [],
  cart = [],
  bestsellers = [],
  onAddToCart,
  onViewDetail,
  getEffectivePrice,
}) {
  const bestsellerMap = useMemo(() => {
    const m = new Map();
    (bestsellers || []).forEach((b) => {
      const id = (b.menuItemId ?? b._id)?.toString?.();
      if (id) m.set(id, b);
    });
    return m;
  }, [bestsellers]);

  const filteredItems = useMemo(() => {
    let items;
    if (craving.courseOrders) {
      // Auto-generated craving
      items = menuItems.filter((i) => craving.courseOrders.includes(i.courseOrder));
    } else if (craving.treeItemIds) {
      // Tree-based craving with resolved item IDs
      const idSet = new Set(craving.treeItemIds.map(String));
      items = menuItems.filter((i) => idSet.has(String(i._id)));
    } else {
      items = menuItems;
    }

    // Sort: available first, then bestsellers, then by price descending
    return [...items].sort((a, b) => {
      const aUnavail = a.isAvailable === false ? 1 : 0;
      const bUnavail = b.isAvailable === false ? 1 : 0;
      if (aUnavail !== bUnavail) return aUnavail - bUnavail;
      const aBest = bestsellerMap.has(String(a._id)) ? 1 : 0;
      const bBest = bestsellerMap.has(String(b._id)) ? 1 : 0;
      if (bBest !== aBest) return bBest - aBest;
      return (getEffectivePrice(b) ?? 0) - (getEffectivePrice(a) ?? 0);
    });
  }, [craving, menuItems, bestsellerMap, getEffectivePrice]);

  return (
    <div className="animate-crossfade-in px-4 py-3 space-y-3">
      {filteredItems.length === 0 ? (
        <p className="py-12 text-center text-sm text-gray-400">No items found</p>
      ) : (
        filteredItems.map((item) => {
          const itemId = item._id?.toString?.() ?? item._id;
          const cartEntry = cart.find(
            (c) => (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId
          );
          const b = bestsellerMap.get(itemId);
          return (
            <QsrItemCard
              key={itemId}
              item={item}
              effectivePrice={getEffectivePrice(item)}
              cartQty={cartEntry?.quantity || 0}
              isBestseller={!!b}
              avgRating={item.avgRating ?? b?.avgRating}
              onAddToCart={onAddToCart}
              onViewDetail={onViewDetail}
            />
          );
        })
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/CravingItemList.jsx
git commit -m "feat(qsr): add CravingItemList — filtered item list for craving selection"
```

---

## Task 6: CartPill Component

**Files:**
- Create: `customer-pwa/src/components/qsr/CartPill.jsx`

- [ ] **Step 1: Create the floating cart pill**

```jsx
import { useState, useEffect, useRef } from 'react';

export default function CartPill({ itemCount, total, onTap }) {
  const [bumping, setBumping] = useState(false);
  const prevCount = useRef(itemCount);

  useEffect(() => {
    if (itemCount > 0 && itemCount !== prevCount.current) {
      setBumping(true);
      const t = setTimeout(() => setBumping(false), 200);
      prevCount.current = itemCount;
      return () => clearTimeout(t);
    }
    prevCount.current = itemCount;
  }, [itemCount]);

  if (itemCount === 0) return null;

  return (
    <div className="fixed bottom-6 left-0 right-0 z-30 flex justify-center safe-area-inset-bottom pointer-events-none">
      <button
        type="button"
        onClick={onTap}
        className={`pointer-events-auto flex items-center gap-2.5 rounded-full bg-primary-600 px-6 py-3 text-white shadow-lg active:scale-[0.97] transition ${
          bumping ? 'animate-pill-bump' : ''
        } ${prevCount.current === 0 ? 'animate-pill-enter' : ''}`}
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
        </svg>
        <span className="text-sm font-semibold">
          {itemCount} {itemCount === 1 ? 'item' : 'items'} · ₹{total}
        </span>
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/CartPill.jsx
git commit -m "feat(qsr): add CartPill — floating cart button with bump animation"
```

---

## Task 7: CartSheet Component

**Files:**
- Create: `customer-pwa/src/components/qsr/CartSheet.jsx`

- [ ] **Step 1: Create the slide-up cart sheet**

This wraps the existing `CartPage` component inside a bottom sheet overlay. `CartPage` already reads from `CustomerSessionContext` so we just need the sheet chrome.

```jsx
import { useEffect, useRef, useState } from 'react';
import CartPage from '../../pages/customer/CartPage.jsx';

export default function CartSheet({ open, onClose }) {
  const [closing, setClosing] = useState(false);
  const sheetRef = useRef(null);
  const startY = useRef(0);
  const currentY = useRef(0);

  const handleClose = () => {
    setClosing(true);
    setTimeout(() => {
      setClosing(false);
      onClose?.();
    }, 200);
  };

  // Swipe-down to dismiss
  const handleTouchStart = (e) => {
    startY.current = e.touches[0].clientY;
  };

  const handleTouchMove = (e) => {
    currentY.current = e.touches[0].clientY;
    const diff = currentY.current - startY.current;
    if (diff > 0 && sheetRef.current) {
      sheetRef.current.style.transform = `translateY(${diff}px)`;
    }
  };

  const handleTouchEnd = () => {
    const diff = currentY.current - startY.current;
    if (diff > 120) {
      handleClose();
    } else if (sheetRef.current) {
      sheetRef.current.style.transform = '';
    }
    startY.current = 0;
    currentY.current = 0;
  };

  // Prevent body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [open]);

  if (!open && !closing) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col">
      {/* Backdrop */}
      <div
        className={`absolute inset-0 bg-black/50 transition-opacity ${closing ? 'opacity-0' : 'opacity-100'}`}
        onClick={handleClose}
      />

      {/* Sheet */}
      <div
        ref={sheetRef}
        className={`mt-auto flex max-h-[85vh] flex-col rounded-t-2xl bg-white shadow-xl ${
          closing ? 'animate-sheet-down' : 'animate-sheet-up'
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* Drag handle */}
        <div className="flex justify-center py-2">
          <div className="h-1 w-10 rounded-full bg-gray-300" />
        </div>

        {/* Cart content — scrollable */}
        <div className="flex-1 overflow-y-auto pb-safe">
          <CartPage />
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/CartSheet.jsx
git commit -m "feat(qsr): add CartSheet — slide-up bottom sheet wrapping CartPage"
```

---

## Task 8: OrderStatusPanel Component

**Files:**
- Create: `customer-pwa/src/components/qsr/OrderStatusPanel.jsx`

- [ ] **Step 1: Create the order status panel**

```jsx
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';

const STATUS_STEPS = [
  { key: 'received', label: 'Received' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
];

export default function OrderStatusPanel({ open, onClose }) {
  const {
    orderResult,
    orderStatus,
    sessionOrders = [],
    currentOrderFromStorage,
    currentOrderStatus,
  } = useCustomerSession();

  const order = orderResult || currentOrderFromStorage;
  const status = orderStatus || currentOrderStatus || 'received';

  if (!open || !order) return null;

  const tokenNumber = order.tokenNumber ?? order.orderNumber;
  const currentStepIndex = STATUS_STEPS.findIndex((s) => s.key === status);

  return (
    <div className="fixed inset-0 z-50 flex flex-col">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-slide-up rounded-b-2xl bg-white px-4 pb-6 pt-3 shadow-xl">
        <div className="mb-3 flex justify-center">
          <div className="h-1 w-10 rounded-full bg-gray-300" />
        </div>

        <div className="text-center">
          <p className="text-sm font-medium text-gray-500">Your token</p>
          <p className="mt-1 text-4xl font-black text-primary-600 animate-token-scale">
            #{tokenNumber}
          </p>
        </div>

        {/* Status steps */}
        <div className="mt-6 flex items-center justify-center gap-2">
          {STATUS_STEPS.map((step, i) => {
            const isActive = i <= currentStepIndex;
            const isCurrent = i === currentStepIndex;
            return (
              <div key={step.key} className="flex items-center gap-2">
                {i > 0 && (
                  <div className={`h-0.5 w-8 rounded-full transition-colors ${isActive ? 'bg-primary-500' : 'bg-gray-200'}`} />
                )}
                <div className="flex flex-col items-center gap-1">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                      isActive
                        ? isCurrent
                          ? 'bg-primary-600 text-white'
                          : 'bg-primary-100 text-primary-700'
                        : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {isActive && i < currentStepIndex ? '✓' : i + 1}
                  </div>
                  <span className={`text-xs font-medium ${isCurrent ? 'text-primary-700' : 'text-gray-400'}`}>
                    {step.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {status === 'ready' && (
          <div className="mt-4 rounded-xl bg-green-50 border border-green-200 p-3 text-center">
            <p className="text-sm font-semibold text-green-800">Ready! Please collect at the counter.</p>
          </div>
        )}

        {/* Order items summary */}
        {order.items?.length > 0 && (
          <div className="mt-4 space-y-1">
            {order.items.map((item, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-gray-600">{item.name} × {item.quantity || 1}</span>
                <span className="text-gray-900 font-medium">₹{(item.price || 0) * (item.quantity || 1)}</span>
              </div>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-gray-100 py-2.5 text-sm font-semibold text-gray-700 active:scale-[0.98] transition"
        >
          Back to menu
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/OrderStatusPanel.jsx
git commit -m "feat(qsr): add OrderStatusPanel — slide-down token and status display"
```

---

## Task 9: WaterNudgePill Component

**Files:**
- Create: `customer-pwa/src/components/qsr/WaterNudgePill.jsx`

- [ ] **Step 1: Create the inline water nudge pill**

```jsx
import { useEffect } from 'react';

const AUTO_DISMISS_MS = 10000;

export default function WaterNudgePill({ onCold, onRoomTemp, onDismiss }) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss?.(), AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div className="animate-crossfade-in flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50 px-4 py-2.5">
      <span className="text-sm font-medium text-blue-900">💧 Add water?</span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onCold?.(true)}
          className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 active:scale-95 transition"
        >
          Cold
        </button>
        <button
          type="button"
          onClick={() => onRoomTemp?.(false)}
          className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 active:scale-95 transition"
        >
          Room temp
        </button>
        <button
          type="button"
          onClick={() => onDismiss?.()}
          className="rounded-lg p-1 text-blue-500 hover:bg-blue-100"
          aria-label="Dismiss"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/WaterNudgePill.jsx
git commit -m "feat(qsr): add WaterNudgePill — inline water prompt for QSR landing"
```

---

## Task 10: QsrFullMenu Wrapper

**Files:**
- Create: `customer-pwa/src/components/qsr/QsrFullMenu.jsx`

- [ ] **Step 1: Create the Full Menu wrapper**

This renders the existing `MenuTab` component but tells the parent to show a back arrow. `MenuTab` reads everything from context, so we just render it. The QsrStage handles the top bar — `MenuTab` will render its own sticky header with `MenuHeaderCompact` and category tabs when scrolled, but without `MenuHeader` (the big header). We need to signal `MenuTab` to use compact mode. Since `MenuTab` already switches between `MenuHeader` and `MenuHeaderCompact` based on scroll (the `isScrolled` state), we can accept this — the initial `MenuHeader` will show briefly then compact on scroll. This is acceptable for the Full Menu escape hatch.

```jsx
import MenuTab from '../../pages/customer/MenuTab.jsx';

export default function QsrFullMenu() {
  return (
    <div className="animate-crossfade-in">
      <MenuTab />
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/QsrFullMenu.jsx
git commit -m "feat(qsr): add QsrFullMenu — wrapper for full menu access from Stage"
```

---

## Task 11: QsrStage — Main State Machine

**Files:**
- Create: `customer-pwa/src/components/qsr/QsrStage.jsx`

- [ ] **Step 1: Create the QsrStage state machine component**

```jsx
import { useState, useCallback, useEffect, useMemo } from 'react';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { api } from '@/api.js';
import QsrTopBar from './QsrTopBar.jsx';
import CravingGrid from './CravingGrid.jsx';
import CravingItemList from './CravingItemList.jsx';
import QsrFullMenu from './QsrFullMenu.jsx';
import CartPill from './CartPill.jsx';
import CartSheet from './CartSheet.jsx';
import OrderStatusPanel from './OrderStatusPanel.jsx';
import WaterNudgePill from './WaterNudgePill.jsx';
import SmartBar from '../../components/menu/SmartBar.jsx';

/**
 * QsrStage — The single-screen QSR experience.
 * States: 'landing' | 'craving-items' | 'full-menu'
 */
export default function QsrStage() {
  const ctx = useCustomerSession();
  const {
    tableInfo,
    menu,
    restaurantName,
    cart,
    subtotal,
    total,
    addToCart,
    setSelectedItemDetail,
    setDetailSheetQty,
    getEffectivePrice,
    bestsellers,
    usualHistory,
    usualLoading,
    customerName,
    handleOrderUsual,
    comboTemplates,
    setComboBuilderTemplate,
    sessionOrders,
    orderResult,
    aiEnabled,
    menuChatMessages,
    menuChatLoading,
    sendMessage: sendMessageForSmartBar,
    menuSearchQuery,
    setMenuSearchQuery,
    smartBarExpanded,
    setSmartBarExpanded,
    menuChatInput,
    setMenuChatInput,
    suggestedItems,
    upsellItems,
    smartBarNudge,
    vegFilter,
  } = ctx;

  const [stage, setStage] = useState('landing'); // 'landing' | 'craving-items' | 'full-menu'
  const [activeCraving, setActiveCraving] = useState(null);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [statusPanelOpen, setStatusPanelOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);

  // Resolve tree items when a tree-based craving is selected
  const [treeItemIds, setTreeItemIds] = useState(null);

  const menuItems = menu?.items || [];

  const handleSelectCraving = useCallback(async (craving) => {
    setActiveCraving(craving);

    if (craving.treeNodeId && tableInfo?.restaurantId) {
      // Resolve items from tree node — walk children recursively
      try {
        const res = await api.get(`/public/restaurants/${tableInfo.restaurantId}/ordering-flow`);
        const d = res.data;
        if (d?.nodes) {
          const nodeMap = new Map(d.nodes.map((n) => [n.id, n]));
          const ids = collectTreeItemIds(nodeMap.get(craving.treeNodeId), nodeMap);
          setTreeItemIds(ids);
          setActiveCraving((prev) => ({ ...prev, treeItemIds: ids }));
        }
      } catch {
        // Fallback: show all items
        setTreeItemIds(null);
      }
    }

    setStage('craving-items');
  }, [tableInfo?.restaurantId]);

  const handleSelectCombos = useCallback(() => {
    if (comboTemplates.length > 0) {
      setComboBuilderTemplate(comboTemplates[0]);
    }
  }, [comboTemplates, setComboBuilderTemplate]);

  const handleFullMenu = useCallback(() => {
    setStage('full-menu');
  }, []);

  const handleBack = useCallback(() => {
    setStage('landing');
    setActiveCraving(null);
    setTreeItemIds(null);
  }, []);

  const handleViewDetail = useCallback((item) => {
    setSelectedItemDetail(item);
    setDetailSheetQty(1);
  }, [setSelectedItemDetail, setDetailSheetQty]);

  const activeOrderCount = (sessionOrders || []).filter(
    (o) => o.status && !['served', 'delivered', 'cancelled'].includes(o.status)
  ).length + (orderResult && !['served', 'delivered', 'cancelled'].includes(orderResult.status) ? 1 : 0);

  // Determine back label
  const backLabel = stage === 'craving-items'
    ? activeCraving?.label || 'Back'
    : stage === 'full-menu'
      ? 'Menu'
      : null;

  return (
    <div className="min-h-screen bg-gray-50">
      <QsrTopBar
        restaurantName={restaurantName}
        backLabel={backLabel}
        onBack={stage !== 'landing' ? handleBack : null}
        orderCount={activeOrderCount}
        onBellClick={() => setStatusPanelOpen(true)}
      />

      {/* Search bar */}
      {!searchExpanded ? (
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={() => setSearchExpanded(true)}
            className="flex w-full items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-400"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Search or ask AI...
          </button>
        </div>
      ) : (
        <div className="px-4 pb-2">
          <SmartBar
            restaurantId={tableInfo?.restaurantId}
            menuItems={menuItems}
            aiEnabled={aiEnabled}
            bestsellers={bestsellers}
            cart={cart}
            menu={menu}
            vegFilter={vegFilter}
            chatMessages={menuChatMessages}
            chatLoading={menuChatLoading}
            onSendMessage={sendMessageForSmartBar}
            onSearchChange={setMenuSearchQuery}
            onAddToCart={addToCart}
            nudgeHighlight={smartBarNudge}
            chatInputValue={menuChatInput}
            onChatInputChange={setMenuChatInput}
            suggestedItems={suggestedItems}
            upsellItems={upsellItems}
            onExpandChange={setSmartBarExpanded}
            expanded={smartBarExpanded}
            getEffectivePrice={getEffectivePrice}
          />
          <button
            type="button"
            onClick={() => { setSearchExpanded(false); setMenuSearchQuery(''); }}
            className="mt-1 text-xs text-gray-400 hover:text-gray-600"
          >
            Close search
          </button>
        </div>
      )}

      {/* Stage content */}
      {stage === 'landing' && (
        <div className="animate-crossfade-in">
          <CravingGrid
            restaurantId={tableInfo?.restaurantId}
            menuItems={menuItems}
            comboTemplates={comboTemplates}
            usualHistory={usualHistory}
            usualLoading={usualLoading}
            customerName={customerName}
            onSelectCraving={handleSelectCraving}
            onSelectCombos={handleSelectCombos}
            onReorderUsual={handleOrderUsual}
            onFullMenu={handleFullMenu}
          />
          {/* Water nudge — only on landing */}
          {ctx.waiterNudge?.primaryAction?.type === 'water_order' && (
            <div className="px-4">
              <WaterNudgePill
                onCold={() => ctx.handlePlaceWaterOrder?.(true, ctx.waiterDismiss)}
                onRoomTemp={() => ctx.handlePlaceWaterOrder?.(false, ctx.waiterDismiss)}
                onDismiss={ctx.waiterDismiss}
              />
            </div>
          )}
        </div>
      )}

      {stage === 'craving-items' && (
        <CravingItemList
          craving={activeCraving}
          menuItems={menuItems}
          cart={cart}
          bestsellers={bestsellers}
          onAddToCart={addToCart}
          onViewDetail={handleViewDetail}
          getEffectivePrice={getEffectivePrice}
        />
      )}

      {stage === 'full-menu' && <QsrFullMenu />}

      {/* Cart pill */}
      <CartPill
        itemCount={cart.length}
        total={subtotal ?? total ?? 0}
        onTap={() => setCartSheetOpen(true)}
      />

      {/* Cart sheet */}
      <CartSheet
        open={cartSheetOpen}
        onClose={() => setCartSheetOpen(false)}
      />

      {/* Order status panel */}
      <OrderStatusPanel
        open={statusPanelOpen}
        onClose={() => setStatusPanelOpen(false)}
      />
    </div>
  );
}

function collectTreeItemIds(node, nodeMap) {
  if (!node) return [];
  const ids = [...(node.items || []).map((i) => i._id || i.menuItemId || i)];
  (node.children || []).forEach((childId) => {
    ids.push(...collectTreeItemIds(nodeMap.get(childId), nodeMap));
  });
  return ids;
}
```

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/qsr/QsrStage.jsx
git commit -m "feat(qsr): add QsrStage — main state machine orchestrating the Stage UX"
```

---

## Task 12: Wire QsrStage into Routes & Layout

**Files:**
- Modify: `customer-pwa/src/SessionRoutes.jsx:52-67`
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (lines ~2523-2544, ~2625-2634, ~2769)

- [ ] **Step 1: Update SessionRoutes to render QsrStage for counter routes**

In `customer-pwa/src/SessionRoutes.jsx`, replace the `SessionRoutesCounter` function:

```jsx
// Replace lines 52-67 with:
export function SessionRoutesCounter() {
  const { restaurantId, tableToken } = useParams();
  const indexRedirectTo =
    restaurantId && tableToken ? `/r/${restaurantId}/counter/${tableToken}/menu` : 'menu';
  debug('SessionRoutes', 'SessionRoutesCounter render');
  return (
    <Routes>
      <Route path="*" element={<CustomerSessionLayout counterOnly />}>
        <Route index element={<Navigate to={indexRedirectTo} replace />} />
        <Route path="menu" element={<QsrStage />} />
        <Route path="orders" element={<QsrStage />} />
        <Route path="cart" element={<QsrStage />} />
      </Route>
    </Routes>
  );
}
```

Add the import at the top of the file (after line 7):

```jsx
import QsrStage from './components/qsr/QsrStage.jsx';
```

- [ ] **Step 2: Update CustomerSessionLayout to skip dine-in chrome for counter routes**

In `customer-pwa/src/layouts/CustomerSessionLayout.jsx`:

**a)** Around line 2523-2544, replace the GuidedFlowView conditional + WaterNudgeBanner with a simpler block. Find:

```jsx
        {tableInfo?.restaurantId && menu && waiterNudge?.primaryAction?.type === 'water_order' && (
          <WaterNudgeBanner
            onCold={() => handlePlaceWaterOrder(true, waiterDismiss)}
            onRoomTemp={() => handlePlaceWaterOrder(false, waiterDismiss)}
            onDismiss={waiterDismiss}
          />
        )}
        {(isCounterRoute || menu?.segment === 'qsr') && counterQsrPhase === 'tree' && tableInfo?.restaurantId && !location.pathname.endsWith('/cart') && !location.pathname.endsWith('/orders') && !location.pathname.endsWith('/more') ? (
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

Replace with:

```jsx
        {!isCounterRoute && tableInfo?.restaurantId && menu && waiterNudge?.primaryAction?.type === 'water_order' && (
          <WaterNudgeBanner
            onCold={() => handlePlaceWaterOrder(true, waiterDismiss)}
            onRoomTemp={() => handlePlaceWaterOrder(false, waiterDismiss)}
            onDismiss={waiterDismiss}
          />
        )}
        {!isCounterRoute && (isCounterRoute || menu?.segment === 'qsr') && counterQsrPhase === 'tree' && tableInfo?.restaurantId && !location.pathname.endsWith('/cart') && !location.pathname.endsWith('/orders') && !location.pathname.endsWith('/more') ? (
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

Wait — the simplification above is redundant. The cleaner approach: just let `<Outlet />` always render for counter routes. Replace the entire block with:

```jsx
        {!isCounterRoute && tableInfo?.restaurantId && menu && waiterNudge?.primaryAction?.type === 'water_order' && (
          <WaterNudgeBanner
            onCold={() => handlePlaceWaterOrder(true, waiterDismiss)}
            onRoomTemp={() => handlePlaceWaterOrder(false, waiterDismiss)}
            onDismiss={waiterDismiss}
          />
        )}
        {!isCounterRoute && menu?.segment === 'qsr' && counterQsrPhase === 'tree' && tableInfo?.restaurantId && !location.pathname.endsWith('/cart') && !location.pathname.endsWith('/orders') && !location.pathname.endsWith('/more') ? (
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

**b)** Around line 2625-2634, gate UpsellPrompt to non-counter routes. Find:

```jsx
      {qsrUpsellPrompt?.length > 0 && isCounterRoute && (
```

Replace with:

```jsx
      {qsrUpsellPrompt?.length > 0 && !isCounterRoute && (
```

Wait — the UpsellPrompt was specifically for counter routes. Since QsrStage handles its own flow now, we just remove the counter upsell. Actually, the simplest fix: change `isCounterRoute` to `false` so it never renders for counter (QsrStage will handle upsell differently in the future). Replace:

```jsx
      {qsrUpsellPrompt?.length > 0 && isCounterRoute && (
```

With:

```jsx
      {qsrUpsellPrompt?.length > 0 && !isCounterRoute && menu?.segment === 'qsr' && (
```

**c)** Around line 2769, gate BottomNav to non-counter routes. Find:

```jsx
      <BottomNav cartCount={cart.length} sessionBasePath={sessionBasePath} />
```

Replace with:

```jsx
      {!isCounterRoute && (
        <BottomNav cartCount={cart.length} sessionBasePath={sessionBasePath} />
      )}
```

**d)** The `min-h-screen` container (around line 2482) adds `pb-36` or `pb-20` for bottom nav padding. For counter routes we need less since there's no bottom nav. Find:

```jsx
        className={`min-h-screen bg-gray-50 ${cart.length > 0 && !location.pathname.endsWith('/cart') ? 'pb-36' : 'pb-20'}`}
```

Replace with:

```jsx
        className={`min-h-screen bg-gray-50 ${isCounterRoute ? 'pb-24' : cart.length > 0 && !location.pathname.endsWith('/cart') ? 'pb-36' : 'pb-20'}`}
```

- [ ] **Step 3: Expose waiter nudge data in context value**

In `CustomerSessionLayout.jsx`, around line 2009 in the `contextValue` object, add these properties so `QsrStage` can access them. Find `counterQsrPhase,` (line 2168) and add after it:

```jsx
    waiterNudge,
    waiterDismiss,
    handlePlaceWaterOrder,
```

- [ ] **Step 4: Verify the app compiles**

Run: `cd customer-pwa && npm run build 2>&1 | tail -20`
Expected: Build succeeds with no errors.

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/SessionRoutes.jsx customer-pwa/src/layouts/CustomerSessionLayout.jsx
git commit -m "feat(qsr): wire QsrStage into counter routes, remove BottomNav and GuidedFlow for QSR"
```

---

## Task 13: Manual Smoke Test

**Files:** None (testing only)

- [ ] **Step 1: Start the dev server**

Run: `cd customer-pwa && npm run dev`

- [ ] **Step 2: Test landing state**

Open a counter QSR URL in the browser (e.g., `http://localhost:5174/r/{restaurantId}/counter/{tableToken}/menu`). Verify:
- Slim top bar with restaurant name and bell icon
- Collapsed search bar
- Craving cards in 2-column grid (or auto-generated from menu)
- "Full Menu" text button below cards
- No bottom tab bar
- No guided tree overlay

- [ ] **Step 3: Test craving → items transition**

Tap a craving card. Verify:
- Cards fade out, items fade in
- Top bar shows back arrow + craving label
- Items render as compact horizontal cards (image left, info right)
- ADD button works, stepper appears
- Back arrow returns to landing

- [ ] **Step 4: Test cart pill**

Add items from any state. Verify:
- Cart pill appears at bottom-center
- Pill shows item count + total
- Pill bumps on each add
- Tapping pill opens cart sheet
- Sheet is swipe-down dismissable
- Place order works from sheet

- [ ] **Step 5: Test Full Menu**

From landing, tap "Full Menu". Verify:
- Top bar shows "← Menu"
- Existing MenuTab renders with categories and all items
- Back arrow returns to landing

- [ ] **Step 6: Test order status**

After placing an order:
- Bell icon gets a badge
- Tapping bell opens status panel with token number and progress
- Panel is dismissable

- [ ] **Step 7: Commit any fixes found during testing**

```bash
git add -A
git commit -m "fix(qsr): smoke test fixes for Stage UX"
```

---

## Summary

| Task | Component | Depends On |
|------|-----------|-----------|
| 1 | Tailwind animations | — |
| 2 | QsrTopBar | — |
| 3 | QsrItemCard | — |
| 4 | CravingGrid + UsualCard | — |
| 5 | CravingItemList | Task 3 |
| 6 | CartPill | Task 1 |
| 7 | CartSheet | — |
| 8 | OrderStatusPanel | Task 1 |
| 9 | WaterNudgePill | Task 1 |
| 10 | QsrFullMenu | — |
| 11 | QsrStage (orchestrator) | Tasks 2-10 |
| 12 | Wire into routes & layout | Task 11 |
| 13 | Smoke test | Task 12 |

Tasks 1-4 and 6-10 are independent and can be built in parallel. Task 5 depends on Task 3. Task 11 depends on all components. Task 12 wires everything. Task 13 validates.
