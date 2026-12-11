# Table-Map/SpotMap Push-Not-Poll Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop `TableMapPage` and `SpotMapPage` from blind-polling the open-table-sessions query every 15-20 seconds by wiring them into staff-facing socket events that already exist on the server but currently have zero listeners.

**Architecture:** The server already broadcasts two staff-facing events nobody listens for — `table:updated` (`restaurant:${restaurantId}` room, emitted on table assignment and on transfer/merge) and `bill:requested` (same room, emitted when a customer taps "request bill" on the PWA). It's missing one: `markBillDone` (the settle/close-out action) has a customer-facing `session:closed` emit but no staff-facing one at all. This plan (1) adds that missing emit, (2) gives `SpotMapPage` two more `socket.on(...)` listeners feeding its existing throttled grid refresh, and (3) gives `TableMapPage` — which today has **no socket listener of any kind**, pure 20s polling — the same socket wiring SpotMap already has, plus widens its poll interval from a primary refresh mechanism to a safety-net fallback (20s → 60s), matching the ratio SpotMap already uses between its socket-driven refresh and its own 15s fallback.

No new socket events are introduced. No database schema, index, or query changes. This is a client + one-controller change, not an architecture change — it extends a pattern (`order:new`/`order:updated` + throttled refresh + slow fallback poll) that already exists verbatim in `SpotMapPage.jsx`.

**Tech Stack:** Node.js/Express/Socket.IO (server), React (client), `node:test` (server tests), Vitest + Testing Library (client tests).

**Spec:** No separate spec document — this is a bounded fix (extends an existing, already-working pattern in this exact codebase) worked out via conversation and direct code investigation, not a new subsystem. The investigation that produced this plan traced a live Atlas Performance Advisor "Top Query Shapes" screenshot showing two near-identical high-volume `TableSession.find({restaurantId, endedAt:null})` query shapes (~6,850 executions each, ~1.9 min cumulative each) back to `TableMapPage.jsx`'s and `SpotMapPage.jsx`'s independent polling loops, both ultimately hitting `GET /restaurants/:rid/orders/active-by-table` (`getActiveOrdersByTable` in `server/src/controllers/order.controller.js:2539`). The existing index on `TableSession` (`{restaurantId,tableId,endedAt}`) already makes each individual query efficient (~1.17 docs examined per doc returned) — the cost here is pure call *volume*, not per-query inefficiency, so an index cannot fix it; only reducing how often the client asks can.

## Global Constraints

- Never introduce new socket event names when an existing one already covers the same state change — reuse `table:updated` and `bill:requested` (both already implemented and broadcast server-side; this plan only adds listeners for them, plus one new emit site for a genuine gap).
- Every new/changed `useEffect` that subscribes to `socket.on(...)` MUST clean up with `socket.off(...)` in its return function, matching the existing pattern in `SpotMapPage.jsx:307-313`.
- Do not remove the fallback polling entirely on either page — sockets can silently die on a tab left open for days (see the existing comment at `SpotMapPage.jsx:315-318`); keep a slow fallback poll on both pages.
- Every server-side socket emit must be guarded with `if (io)` (or already inside a block that is) — never assume `req.app.get('io')` is non-null, matching every existing emit site in `table.controller.js` and `order.controller.js`.
- Follow existing test conventions exactly: server tests use `node:test` + `MongoMemoryServer` (see `server/src/controllers/markBillDoneAreaPrinter.test.js` for the `req.app = { get: () => <mock> }` pattern); client tests use Vitest + Testing Library with `vi.mock(...)` for `axiosInstance.js`, `authStore.js`, `RestaurantContext.jsx`, and `useSocket.js` (see `client/src/pages/owner/spotmap/__tests__/spotMapPagePullToRefresh.test.jsx` for the exact mocking shape).

---

## Task 1: Server — emit `table:updated` when a session settles (`markBillDone`)

**Files:**
- Modify: `server/src/controllers/table.controller.js:1407-1411` (inside `markBillDone`, `export async function markBillDone` starting at line 968)
- Test: `server/src/controllers/markBillDoneTableUpdatedEmit.test.js` (new file)

**Interfaces:**
- Consumes: `emitToBoards` (already imported at `table.controller.js:47` from `../sockets/rooms.js`) — signature `emitToBoards(io, restaurantId, event, payload)`.
- Produces: a `table:updated` socket event on room `restaurant:${restaurantId}` with payload `{ tableId: string }`, emitted from `markBillDone`. Task 2 and Task 3 both listen for this exact event name and payload shape.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/markBillDoneTableUpdatedEmit.test.js`:

```javascript
// markBillDone already tells the customer PWA a session closed
// (`session:closed` on the /customer namespace). It never told STAFF —
// no staff-facing socket event fired at all on settle, so TableMapPage and
// SpotMapPage had no way to react to a settle except by polling. This
// mirrors the `table:updated` emit already used elsewhere (order.controller.js
// on table assignment, table.controller.js's transferSession on merge/transfer).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Order, Restaurant, Table, TableSession, markBillDone;

describe('markBillDone emits table:updated to the staff room on settle', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ markBillDone } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}), Restaurant.deleteMany({}),
      Table.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  function res() {
    return {
      code: 200, body: null,
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; },
    };
  }

  function mockIo() {
    const emitted = [];
    return {
      emitted,
      to(room) {
        return { emit: (event, payload) => emitted.push({ room, event, payload }) };
      },
      of() {
        return { to: () => ({ emit: () => {} }) };
      },
    };
  }

  async function seed() {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      settings: { printerType: 'none' },
    });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 7, qrToken: `k-${Date.now()}` });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const o = await Order.create({
      restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in',
      orderNumber: 'ORD-1', status: 'served',
      items: [{ name: 'Sev Tameta', quantity: 1, price: 180 }], subtotal: 180, total: 180,
    });
    return { r, t, s, o };
  }

  test('settle emits table:updated with the tableId on the restaurant room', async () => {
    const { r, t } = await seed();
    const io = mockIo();
    const req = {
      params: { restaurantId: r._id.toString(), tableId: t._id.toString() },
      body: { paymentSplits: [{ method: 'cash', amount: 180 }] },
      user: { id: r._id.toString(), restaurantId: r._id.toString() },
      app: { get: () => io },
    };
    const out = res();
    await markBillDone(req, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;

    const tableUpdated = io.emitted.find((e) => e.event === 'table:updated');
    assert.ok(tableUpdated, 'expected a table:updated emit — none was fired');
    assert.equal(tableUpdated.room, `restaurant:${r._id}`);
    assert.equal(tableUpdated.payload.tableId, t._id.toString());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/markBillDoneTableUpdatedEmit.test.js`
Expected: FAIL — `assert.ok(tableUpdated, ...)` throws `AssertionError: expected a table:updated emit — none was fired` (no such event is emitted yet).

- [ ] **Step 3: Write minimal implementation**

In `server/src/controllers/table.controller.js`, the existing block at lines 1407-1411 currently reads:

```javascript
    const restaurantName = restaurantRow?.name ?? ''; // reuse the settle's restaurant read
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
    }
```

Change it to:

```javascript
    const restaurantName = restaurantRow?.name ?? ''; // reuse the settle's restaurant read
    const io = req.app.get('io');
    if (io) {
      io.of('/customer').to(`table:${restaurantId}:${table._id}`).emit('session:closed', { restaurantName });
      // Staff-facing: settle had no staff socket event at all before this, so
      // TableMapPage/SpotMapPage could only learn a table freed up by polling.
      // Same event/payload shape already used on table assignment
      // (order.controller.js) and on transfer/merge (transferSession below).
      emitToBoards(io, restaurantId, 'table:updated', { tableId: String(table._id) });
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/markBillDoneTableUpdatedEmit.test.js`
Expected: PASS

- [ ] **Step 5: Run the existing markBillDone test suites to confirm no regression**

Run: `cd server && node --test src/controllers/markBillDoneAreaPrinter.test.js src/controllers/markBillDone.autoserve.test.js`
Expected: PASS (all pre-existing tests still green — this change only adds one more emit call inside an existing `if (io)` block)

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/controllers/markBillDoneTableUpdatedEmit.test.js
git commit -m "feat(sockets): emit table:updated to staff on settle (markBillDone)"
```

---

## Task 2: Client — `SpotMapPage` listens for `table:updated` and `bill:requested`

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx:307-313`
- Test: `client/src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx` (new file)

**Interfaces:**
- Consumes: `useSocket()` (already imported, `client/src/hooks/useSocket.js`), `useSpotMapData()`'s `refreshTables` (already destructured in `SpotMapPage.jsx`), the `table:updated`/`bill:requested` events from Task 1 (and the pre-existing, previously-unconsumed emit sites for `table:updated` at `order.controller.js:4426` and for `bill:requested` at `public.controller.js:1511-1520`).
- Produces: nothing new for other tasks to consume — this is a leaf change.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx`:

```jsx
// SpotMapPage already listens for order:new/order:updated to keep the grid live
// without waiting for the 15s fallback poll (see spotMapPagePullToRefresh.test.jsx
// for the mocking convention this follows). Two more staff-facing events already
// exist on the server but were never wired up here: table:updated (fired on table
// assignment, on settle, and on transfer/merge) and bill:requested (fired when a
// customer asks for the bill from the PWA). Both should refresh the grid the same
// way an order event does.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-router-dom', async (orig) => {
  const actual = await orig();
  return { ...actual, useSearchParams: () => [new URLSearchParams(), vi.fn()] };
});

vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));
vi.mock('../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({
    settings: { fastPos: {}, categoryColors: {}, discounts: [], charges: [], fastOrderMode: 'dine_in' },
    paymentConfig: { upiId: null },
  }),
}));

const { refreshTablesMock } = vi.hoisted(() => ({ refreshTablesMock: vi.fn() }));
vi.mock('../useSpotMapData.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    useSpotMapData: () => ({
      tables: [{ tableId: 't1', tableNumber: 1, status: 'free' }],
      menu: [], favorites: [], offers: [], loading: false,
      refresh: vi.fn(),
      refreshTables: refreshTablesMock,
    }),
  };
});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() },
}));

// vi.hoisted: the mock factory below runs before this file's own top-level
// statements, so a plain `const handlers = {}` referenced inside it would be a
// TDZ read at call time.
const { handlers } = vi.hoisted(() => ({ handlers: {} }));
vi.mock('../../../../hooks/useSocket.js', () => ({
  useSocket: () => ({
    on: (event, cb) => { handlers[event] = cb; },
    off: (event) => { delete handlers[event]; },
  }),
}));

import SpotMapPage from '../SpotMapPage.jsx';

describe('SpotMapPage — table:updated and bill:requested socket wiring', () => {
  it('refreshes the grid when table:updated arrives', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));

    refreshTablesMock.mockClear();
    handlers['table:updated']();

    expect(refreshTablesMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes the grid when bill:requested arrives', async () => {
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['bill:requested']).toBeTypeOf('function'));

    refreshTablesMock.mockClear();
    handlers['bill:requested']();

    expect(refreshTablesMock).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx`
Expected: FAIL — `await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'))` times out, because nothing ever calls `socket.on('table:updated', ...)`.

- [ ] **Step 3: Write minimal implementation**

In `client/src/pages/owner/spotmap/SpotMapPage.jsx`, the existing block at lines 307-313 currently reads:

```javascript
  useEffect(() => {
    if (!socket) return;
    const onOrder = () => { fetchTakeaway(); fetchDelivery(); refreshGridThrottled(); };
    socket.on('order:new', onOrder);
    socket.on('order:updated', onOrder);
    return () => { socket.off('order:new', onOrder); socket.off('order:updated', onOrder); };
  }, [socket, fetchTakeaway, fetchDelivery, refreshGridThrottled]);
```

Change it to:

```javascript
  useEffect(() => {
    if (!socket) return;
    const onOrder = () => { fetchTakeaway(); fetchDelivery(); refreshGridThrottled(); };
    // table:updated (table assignment, settle, transfer/merge) and bill:requested
    // (customer PWA "request bill") already exist on the server — nothing here
    // ever listened for them, so a settle or a bill request only reached this
    // screen via the 15s fallback poll below. Grid-only refresh: neither event
    // implies the takeaway/delivery trays changed.
    const onGridEvent = () => refreshGridThrottled();
    socket.on('order:new', onOrder);
    socket.on('order:updated', onOrder);
    socket.on('table:updated', onGridEvent);
    socket.on('bill:requested', onGridEvent);
    return () => {
      socket.off('order:new', onOrder);
      socket.off('order:updated', onOrder);
      socket.off('table:updated', onGridEvent);
      socket.off('bill:requested', onGridEvent);
    };
  }, [socket, fetchTakeaway, fetchDelivery, refreshGridThrottled]);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx`
Expected: PASS

- [ ] **Step 5: Run the pull-to-refresh test to confirm no regression**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotMapPagePullToRefresh.test.jsx`
Expected: PASS (this plan doesn't touch the pull-to-refresh wiring, but it renders the same page)

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx
git commit -m "feat(spotmap): react to table:updated + bill:requested, not just order events"
```

---

## Task 3: Client — `TableMapPage` gets socket wiring + a longer fallback poll

**Files:**
- Modify: `client/src/pages/owner/TableMapPage.jsx:1-23` (imports + `POLL_INTERVAL_MS`), `:222-230` (hooks), `:295-299` (polling effect)
- Test: `client/src/pages/owner/__tests__/TableMapPageSocket.test.jsx` (new file)

**Interfaces:**
- Consumes: `useSocket()` (`client/src/hooks/useSocket.js` — same hook `SpotMapPage.jsx` uses), the `order:new`/`order:updated`/`table:updated`/`bill:requested` events (the last two newly consumed by Task 2's sibling page, the same events, same server-side sources).
- Produces: nothing for other tasks to consume — this is a leaf change.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/TableMapPageSocket.test.jsx`:

```jsx
// TableMapPage had NO socket listener of any kind before this — it learned about
// every table/order/bill change purely by polling GET .../orders/active-by-table
// every 20 seconds (POLL_INTERVAL_MS), the exact same endpoint SpotMapPage polls.
// This gives it the same socket wiring SpotMapPage already has (see
// spotMapPageTableUpdatedSocket.test.jsx), so the 20s poll becomes a fallback
// instead of the only signal.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: {}, settings: {} }),
}));

const { handlers } = vi.hoisted(() => ({ handlers: {} }));
vi.mock('../../../hooks/useSocket.js', () => ({
  useSocket: () => ({
    on: (event, cb) => { handlers[event] = cb; },
    off: (event) => { delete handlers[event]; },
  }),
}));

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: (...args) => getMock(...args), post: vi.fn(), patch: vi.fn() },
}));

import TableMapPage from '../TableMapPage.jsx';

describe('TableMapPage — socket wiring (was pure polling)', () => {
  beforeEach(() => {
    getMock.mockReset();
    getMock.mockImplementation((url) => {
      if (url.includes('/orders/active-by-table')) return Promise.resolve({ data: { tables: [] } });
      return Promise.resolve({ data: [] });
    });
  });

  it('registers a listener for table:updated, order:updated and bill:requested', async () => {
    render(<TableMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));
    expect(handlers['order:updated']).toBeTypeOf('function');
    expect(handlers['bill:requested']).toBeTypeOf('function');
  });

  it('re-fetches the table grid when table:updated fires', async () => {
    render(<TableMapPage />);
    await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'));

    const callsBefore = getMock.mock.calls.filter((c) => String(c[0]).includes('/orders/active-by-table')).length;
    handlers['table:updated']();

    await waitFor(() => {
      const callsAfter = getMock.mock.calls.filter((c) => String(c[0]).includes('/orders/active-by-table')).length;
      expect(callsAfter).toBeGreaterThan(callsBefore);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/TableMapPageSocket.test.jsx`
Expected: FAIL — `await waitFor(() => expect(handlers['table:updated']).toBeTypeOf('function'))` times out; `useSocket` is never even imported by `TableMapPage.jsx` yet.

- [ ] **Step 3: Write minimal implementation**

In `client/src/pages/owner/TableMapPage.jsx`:

3a. Add the import (near the other hook imports, after the `useRestaurant` import on line 6):

```javascript
import { useSocket } from '../../hooks/useSocket.js';
```

3b. Change `POLL_INTERVAL_MS` (line 23):

```javascript
// Was the ONLY signal this page had (no socket listener existed at all) — now a
// fallback in case a socket silently dies on a tab left open for days, same
// reasoning as SpotMapPage's 15s fallback (SpotMapPage.jsx:315-318). Longer here
// because it's genuinely a fallback now, not the primary refresh mechanism.
const POLL_INTERVAL_MS = 60000;
```

3c. Add the socket hook call right after `const restaurantId = user?.restaurantId;` (line 226):

```javascript
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
```

3d. Add a throttled-refresh ref and a new socket-listening effect right after the existing polling effect (after line 299, i.e. after the closing `}, [fetchTables]);` of the existing `useEffect`):

```javascript
  // Same 2s throttle shape as SpotMapPage's refreshGridThrottled — a burst of
  // order events (e.g. three items punched in the same second) must not
  // stampede this into three back-to-back GETs.
  const lastSocketRefreshRef = useRef(0);
  const refreshTablesThrottled = useCallback(() => {
    const now = Date.now();
    if (now - lastSocketRefreshRef.current < 2000) return;
    lastSocketRefreshRef.current = now;
    fetchTables();
  }, [fetchTables]);

  useEffect(() => {
    if (!socket) return;
    const onEvent = () => refreshTablesThrottled();
    socket.on('order:new', onEvent);
    socket.on('order:updated', onEvent);
    socket.on('table:updated', onEvent);
    socket.on('bill:requested', onEvent);
    return () => {
      socket.off('order:new', onEvent);
      socket.off('order:updated', onEvent);
      socket.off('table:updated', onEvent);
      socket.off('bill:requested', onEvent);
    };
  }, [socket, refreshTablesThrottled]);
```

3e. `useRef` must be in the React import on line 1. It currently reads:

```javascript
import { useState, useEffect, useCallback, useMemo } from 'react';
```

Change it to:

```javascript
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/__tests__/TableMapPageSocket.test.jsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/TableMapPage.jsx client/src/pages/owner/__tests__/TableMapPageSocket.test.jsx
git commit -m "feat(table-map): socket-driven refresh, 20s poll becomes a 60s fallback"
```

---

## Out of scope (deliberately)

- **The customer-facing Waitlist screen** (`customer-pwa/src/components/TokenScreen.jsx`, 15s poll) is a different domain — queue position, not table/session state — and would need its own investigation into where the waitlist engine recalculates positions before it could be converted to push. Not touched by this plan.
- **Auditing every `TableSession` write site** for staff-event coverage (there are ~15+ call sites across the codebase per `grep -rn "endedAt" server/src/controllers/`) is out of scope. This plan closes the three gaps that actually matter for `TableMapPage`/`SpotMapPage`'s specific polled query (assignment, settle, transfer/merge, bill-request) — it does not attempt a `stockMutator`-style single-write-path refactor for `TableSession`.
