# QSR Token Screen, Session Resume & Kiosk Reset — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After placing a counter/kiosk order, show a token screen with live status. Re-scanning the same counter QR within 15 minutes resumes the token screen instead of starting fresh. Kiosk auto-resets for the next customer.

**Architecture:** Counter orders save `tokenNumber` + timestamp to localStorage. On counter route mount, check for a recent active order — if found and within the 15-min window, resume the token screen; otherwise clear and start fresh. Kiosk mode adds auto-reset after order is served (or 15s kiosk timeout). Socket provides real-time status updates on the token screen.

**Tech Stack:** React (Vite), localStorage, Socket.IO client, Express API, Mongoose

**Known limitation:** Only one active counter order per device is tracked. If a customer places two counter orders from the same phone within 15 minutes, the second overwrites the first in localStorage.

---

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `customer-pwa/src/orderStorage.js` | Modify | Add `tokenNumber`/`isTakeaway` to `saveCurrentOrder`, add `loadActiveCounterOrder` helper |
| `customer-pwa/src/layouts/CustomerSessionLayout.jsx` | Modify | Counter session resume on mount, `handleCounterReset`, `counterQsrPhase` reset, guard flow init when resuming |
| `customer-pwa/src/components/TokenScreen.jsx` | Modify | Enhance with progress steps, "New Order" button, ready pickup alert, consolidated auto-reset timer |
| `customer-pwa/src/orderSocket.js` | Read-only | Already provides `subscribeOrderStatus` — no changes needed |
| `server/src/services/queuePosition.service.js` | Read-only | Already provides `getCounterQueuePosition` — no changes needed |
| `server/src/controllers/public.controller.js` | Read-only | Already has `GET /public/orders/:orderId/queue-position` — no changes needed |

---

### Task 1: Add `tokenNumber` to localStorage order storage

**Files:**
- Modify: `customer-pwa/src/orderStorage.js:201-221`

Currently `saveCurrentOrder` saves `_id`, `orderNumber`, `status`, `items`, etc. but **not** `tokenNumber` or `isTakeaway`. Without `tokenNumber`, we can't show the token on resume.

- [ ] **Step 1: Update `saveCurrentOrder` to persist `tokenNumber` and `isTakeaway`**

In `orderStorage.js`, add `tokenNumber` and `isTakeaway` to the saved payload:

```javascript
// Inside saveCurrentOrder, add to the payload object (after line 213):
tokenNumber: order.tokenNumber,
isTakeaway: order.isTakeaway,
```

The full payload already includes `_id`, `orderNumber`, `restaurantId`, `tableToken`, `restaurantName`, `tableNumber`, `orderType`, `items`, `estimatedTime`, `createdAt`, `status`, `captainNote`. We're just adding 2 fields.

- [ ] **Step 2: Add `loadActiveCounterOrder` helper**

Add a new function after `clearCurrentOrder` (~line 250) that checks whether a stored counter order is recent and active:

```javascript
const COUNTER_SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Check if a stored counter order is still active (< 15 min, not served/delivered).
 * Uses orderType OR isCounter flag to identify counter orders.
 * Returns the stored order if active, null otherwise.
 */
export function loadActiveCounterOrder(restaurantId, tableToken) {
  try {
    const stored = loadCurrentOrder(restaurantId, tableToken);
    if (!stored) return null;
    // Accept both orderType:'counter' and isCounter:true flag
    if (stored.orderType !== 'counter' && !stored.isCounter) return null;
    const age = Date.now() - new Date(stored.createdAt).getTime();
    if (age > COUNTER_SESSION_TTL_MS) return null;
    if (stored.status === 'served' || stored.status === 'delivered') return null;
    return stored;
  } catch {
    return null;
  }
}
```

- [ ] **Step 3: Commit**

```bash
git add customer-pwa/src/orderStorage.js
git commit -m "feat(storage): persist tokenNumber in counter orders + add session resume helper"
```

---

### Task 2: Counter session resume on mount

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx:773-813`

When a customer re-scans the same counter QR, they should see their existing token screen instead of starting fresh — **if** the order was placed within the last 15 minutes and isn't served yet.

- [ ] **Step 1: Import `loadActiveCounterOrder`**

Add to the existing imports from `../orderStorage.js` (line 36-51):

```javascript
import {
  // ... existing imports ...
  loadActiveCounterOrder,
} from '../orderStorage.js';
```

- [ ] **Step 2: Add a ref to track resume check**

Near the other refs (~line 197-199):

```javascript
const counterResumeCheckedRef = useRef(false);
```

- [ ] **Step 3: Add counter session resume logic**

After the existing `counterQsrPhase` initialization effect (~line 773-778), add a new effect:

```javascript
// Counter session resume — re-scanning QR within 15 min shows token screen
useEffect(() => {
  if (!isCounterRoute || !tableInfo?.restaurantId || !effectiveTableToken) return;
  if (counterResumeCheckedRef.current) return;
  counterResumeCheckedRef.current = true;

  const activeOrder = loadActiveCounterOrder(tableInfo.restaurantId, effectiveTableToken);
  if (activeOrder) {
    // Resume — show token screen for existing order
    setOrderResult(activeOrder);
    setOrderStatus(activeOrder.status || 'received');
  }
  // If no active order, the guided flow / menu init runs normally via counterQsrPhase
}, [isCounterRoute, tableInfo?.restaurantId, effectiveTableToken]);
```

Using a ref avoids the ESLint exhaustive-deps warning for intentionally excluding `orderResult`.

- [ ] **Step 4: Guard the counterQsrPhase init effect to skip API calls when resuming**

In the existing effect at ~line 780-813, add an `orderResult` check at the top:

```javascript
useEffect(() => {
  const isQsrSegment = menu?.segment === 'qsr';
  if ((!isCounterRoute && !isQsrSegment) || !tableInfo?.restaurantId || !menu) return;
  // Skip guided flow API calls if we're resuming an active order
  if (orderResult) return;
  // ... rest of effect unchanged ...
```

This prevents unnecessary API calls to `/ordering-flow` and `/combo-templates` when the token screen will be shown anyway.

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/layouts/CustomerSessionLayout.jsx
git commit -m "feat(counter): resume token screen when re-scanning QR within 15 min"
```

---

### Task 3: Counter/kiosk reset flow

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx:1319-1344`

When the token screen resets (kiosk auto-reset, or customer taps "New Order"), the flow must return to the guided tree — not the regular menu.

- [ ] **Step 1: Create `handleCounterReset` function**

Add a new handler after `handleClearCurrentOrderAndOrderAgain` (~line 1344):

```javascript
/** Full counter/kiosk reset — clears order, resets to guided tree for next customer. */
const handleCounterReset = useCallback(() => {
  // Clear stored order
  if (tableInfo?.restaurantId && effectiveTableToken) {
    clearCurrentOrder(tableInfo.restaurantId, effectiveTableToken);
  }
  // Reset all order-related UI state (mirrors handleClearCurrentOrderAndOrderAgain)
  setCurrentOrderFromStorage(null);
  setCurrentOrderStatus(null);
  setOrderResult(null);
  setOrderStatus(null);
  setWaveProgress(null);
  setAiUpsellIds([]);
  setReviewSubmitted(false);
  setComplaintView(false);
  setComplaintSubmitted(false);
  setQsrUpsellPrompt(null);
  // Clear cart for next customer
  setCart([]);
  setInstructions({});
  // Reset to guided tree (not 'menu')
  setCounterQsrPhase('tree');
  // Reset resume ref so next session can resume again
  counterResumeCheckedRef.current = false;
  setView('menu');
  // Kiosk: clear customer identity for next customer
  if (kioskMode) {
    setCustomerName('');
    setCustomerPhone('');
    setCustomer(null);
    setIsTakeaway(false);
  }
  navigate(sessionBasePath ? `${sessionBasePath}/menu` : 'menu');
}, [tableInfo?.restaurantId, effectiveTableToken, sessionBasePath, navigate, kioskMode]);
```

Key details:
- Clears `currentOrderFromStorage` and `currentOrderStatus` (matches `handleClearCurrentOrderAndOrderAgain` pattern)
- Clears cart with `setCart([])` so the next customer starts empty
- Resets `counterResumeCheckedRef` so the next mount cycle can check for a new active order
- Kiosk mode also clears customer identity (`name`, `phone`, `isTakeaway`)

- [ ] **Step 2: Add `handleCounterReset` to context value**

In the context provider value (~line 2047-2082), add:

```javascript
handleCounterReset,
```

- [ ] **Step 3: Commit**

```bash
git add customer-pwa/src/layouts/CustomerSessionLayout.jsx
git commit -m "feat(counter): reset to guided tree after order instead of regular menu"
```

---

### Task 4: Enhance TokenScreen with progress steps and consolidated timer

**Files:**
- Modify: `customer-pwa/src/components/TokenScreen.jsx`

The token screen needs:
- Visual progress steps (Received → Preparing → Ready)
- A "New Order" button so customers can start fresh even within the 15-min window
- Ready pickup alert
- A single consolidated auto-reset timer (fixes the dual-timer bug)
- Queue polling that stops after ready/served

- [ ] **Step 1: Rewrite TokenScreen**

```jsx
import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';

const STEPS = [
  { key: 'received', label: 'Received', icon: '📝' },
  { key: 'preparing', label: 'Preparing', icon: '👨‍🍳' },
  { key: 'ready', label: 'Ready!', icon: '✅' },
];

const KIOSK_RESET_MS = 15000;
const SERVED_RESET_MS = 10000;

export default function TokenScreen({ order, status, onReset, kioskMode = false }) {
  const [queuePosition, setQueuePosition] = useState(null);

  const tokenDisplay = order?.tokenNumber || order?.orderNumber;
  const isTakeaway = order?.isTakeaway;
  const currentStatus = status || 'received';
  const isReady = currentStatus === 'ready';
  const isServed = currentStatus === 'served';

  const fetchQueue = useCallback(async () => {
    if (!order?._id) return;
    try {
      const res = await api.get(`/public/orders/${order._id}/queue-position`);
      setQueuePosition(res.data);
    } catch {
      /* ignore */
    }
  }, [order?._id]);

  // Queue polling — stop after ready/served (position is meaningless then)
  useEffect(() => {
    if (isReady || isServed) return;
    fetchQueue();
    const interval = setInterval(fetchQueue, 15000);
    return () => clearInterval(interval);
  }, [fetchQueue, isReady, isServed]);

  // Consolidated auto-reset timer:
  // - Kiosk: always resets after 15s (next customer)
  // - Counter QR: resets 10s after served
  useEffect(() => {
    if (!onReset || !order?._id) return;
    if (kioskMode) {
      const t = setTimeout(onReset, KIOSK_RESET_MS);
      return () => clearTimeout(t);
    }
    if (isServed) {
      const t = setTimeout(onReset, SERVED_RESET_MS);
      return () => clearTimeout(t);
    }
  }, [kioskMode, isServed, onReset, order?._id]);

  const stepIndex = STEPS.findIndex((s) => s.key === currentStatus);
  const position = order?.queuePosition?.position ?? queuePosition?.position ?? 0;

  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center px-4 py-8">
      {/* Token badge */}
      <div className={`rounded-3xl px-12 py-10 text-center shadow-lg transition-colors ${
        isReady
          ? 'bg-green-50 ring-2 ring-green-300'
          : isServed
            ? 'bg-gray-50'
            : 'bg-primary-50 ring-1 ring-primary-200'
      }`}>
        <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
          {isTakeaway ? 'Takeaway Token' : 'Your Token'}
        </p>
        <p className={`mt-3 text-7xl font-black tracking-tight ${
          isReady ? 'text-green-600' : isServed ? 'text-gray-400' : 'text-primary-600'
        }`}>
          #{tokenDisplay}
        </p>
        {isTakeaway && (
          <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-700">
            📦 Takeaway
          </span>
        )}
      </div>

      {/* Progress steps */}
      {!isServed && (
        <div className="mt-8 flex items-center gap-2">
          {STEPS.map((step, i) => {
            const isActive = i === stepIndex;
            const isDone = i < stepIndex;
            return (
              <div key={step.key} className="flex items-center gap-2">
                {i > 0 && (
                  <div className={`h-0.5 w-6 rounded ${isDone ? 'bg-green-400' : 'bg-gray-200'}`} />
                )}
                <div className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all ${
                  isActive
                    ? step.key === 'ready'
                      ? 'bg-green-100 text-green-700 ring-1 ring-green-300'
                      : 'bg-primary-100 text-primary-700 ring-1 ring-primary-300 animate-pulse'
                    : isDone
                      ? 'bg-green-50 text-green-600'
                      : 'bg-gray-100 text-gray-400'
                }`}>
                  <span>{step.icon}</span>
                  <span>{step.label}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Served message */}
      {isServed && (
        <p className="mt-6 text-lg font-semibold text-gray-400">
          Picked up. Thank you!
        </p>
      )}

      {/* Queue position */}
      {position > 0 && !isReady && !isServed && (
        <p className="mt-4 text-sm text-gray-500">
          {position} order{position > 1 ? 's' : ''} ahead of you
        </p>
      )}

      {/* ETA */}
      {order?.estimatedTime && !isReady && !isServed && (
        <p className="mt-1 text-sm text-gray-400">
          Est. ~{order.estimatedTime} min
        </p>
      )}

      {/* Ready pickup alert */}
      {isReady && (
        <div className="mt-6 rounded-2xl bg-green-100 px-6 py-4 text-center">
          <p className="text-lg font-bold text-green-700">
            Please collect your order at the counter
          </p>
        </div>
      )}

      {/* Order summary */}
      {order?.items?.length > 0 && (
        <div className="mt-6 w-full max-w-xs">
          <div className="border-t border-gray-200 pt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-400">Your order</p>
            <ul className="mt-2 space-y-1.5">
              {order.items.map((item, i) => (
                <li key={i} className="flex items-center justify-between text-sm text-gray-600">
                  <span>{item.quantity}x {item.name}</span>
                  {item.variantLabel && (
                    <span className="text-xs text-gray-400">{item.variantLabel}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* New Order button — NOT shown in kiosk (auto-resets) or when served (auto-resets) */}
      {!kioskMode && !isServed && (
        <button
          type="button"
          onClick={onReset}
          className="mt-8 rounded-full border border-gray-200 bg-white px-6 py-2.5 text-sm font-semibold text-gray-600 shadow-sm transition hover:bg-gray-50"
        >
          Start New Order
        </button>
      )}

      {/* Kiosk auto-reset notice */}
      {kioskMode && (
        <p className="mt-8 text-xs text-gray-400 animate-pulse">
          Screen will reset for next customer...
        </p>
      )}
    </div>
  );
}
```

Key fixes from review:
- **Single auto-reset effect** instead of two competing timers. Kiosk: 15s unconditionally. Counter QR: 10s after served only.
- **Queue polling stops** when status is ready/served (no wasted API calls).
- Consistent timeout values (15s for kiosk, 10s for served).

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/components/TokenScreen.jsx
git commit -m "feat(token-screen): progress steps, ready alert, new order button, consolidated timer"
```

---

### Task 5: Wire counter TokenScreen for all counter orders

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx:2207-2222`

Currently, non-kiosk counter orders show `OrderConfirmation` (the dine-in flow). Counter orders should show `TokenScreen` instead.

- [ ] **Step 1: Show TokenScreen for ALL counter orders (not just kiosk)**

Replace the block at ~line 2207-2222. Change from the current structure (kiosk as special case) to counter as a unified path:

```jsx
if (orderResult && !isOnOrdersRoute) {
  const served = orderStatus === 'served' || orderStatus === 'delivered';

  // Counter orders (kiosk or QR) — show TokenScreen
  if (tableInfo?.isCounter) {
    return (
      <div className="min-h-screen bg-white">
        <TokenScreen
          order={orderResult}
          status={orderStatus || orderResult.status || 'received'}
          kioskMode={kioskMode}
          onReset={handleCounterReset}
        />
      </div>
    );
  }

  // Dine-in / delivery — show OrderConfirmation (existing behavior, unchanged)
  return (
    <>
      {showReadyBanner && (
        // ... existing ready banner code stays exactly as-is ...
```

The rest of the `OrderConfirmation` block (`showReadyBanner`, `tableReadyBanner`, `<OrderConfirmation>`, `<NotificationPrePermissionModal>`, etc.) remains completely unchanged — it only applies to dine-in/delivery now.

- [ ] **Step 2: Commit**

```bash
git add customer-pwa/src/layouts/CustomerSessionLayout.jsx
git commit -m "feat(counter): show TokenScreen for all counter orders, not just kiosk"
```

---

### Task 6: Verify build and manual smoke test

**Files:** None (verification only)

- [ ] **Step 1: Build customer PWA**

```bash
cd customer-pwa && npx vite build
```

Expected: Build succeeds with no errors.

- [ ] **Step 2: Manual smoke test checklist**

Verify these scenarios work:

1. **Counter QR scan → place order → see token screen** with progress steps (Received → Preparing → Ready)
2. **Re-scan same QR within 15 min** → token screen resumes (not fresh guided flow)
3. **Re-scan same QR after 15 min** → fresh guided flow starts
4. **Re-scan after order served** → fresh guided flow starts
5. **Token screen "Start New Order" button** → clears cart, returns to guided tree
6. **Kiosk mode** → token screen auto-resets after 15s → guided tree for next customer, customer identity cleared
7. **Queue position** → shows "X orders ahead" and stops updating after ready/served
8. **Socket status** → status transitions appear in real time
9. **Ready state** → green ring, "Please collect your order" message
10. **Cart is empty** after reset (no leftover items from previous customer)

- [ ] **Step 3: Commit any fixes from smoke test**

---

## Dependency Graph

```
Task 1 (orderStorage) ──┐
                         ├──→ Task 2 (session resume) ──→ Task 5 (TokenScreen in layout) ──→ Task 6 (verify)
Task 4 (TokenScreen UI) ┘                                        │
                                                                  │
Task 3 (reset flow) ──────────────────────────────────────────────┘
```

- Tasks 1 and 4 can be done in parallel (no dependencies between them).
- Task 3 can start in parallel with Tasks 1 and 4.
- Task 2 depends on Task 1 (needs `loadActiveCounterOrder`).
- Task 5 depends on Tasks 2, 3, and 4 (all come together in the layout).
- Task 6 is the final verification step.
