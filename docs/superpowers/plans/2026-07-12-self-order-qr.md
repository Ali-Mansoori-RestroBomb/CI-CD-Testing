# Self-Order QR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a counter-token store a printable "Scan to order" QR (pointing at the existing counter self-order route) that the owner can preview and download from the dashboard.

**Architecture:** Reuse the existing counter token, counter PWA route, and `qr.service.js`. Add three service functions (shared counter-table helper + preview payload + printable PDF), two owner endpoints, and one gated dashboard card. No new customer-facing screens; scanning opens the existing `/counter/:token` flow which already produces sessionless `counter` + token orders.

**Tech Stack:** Node/Express + Mongoose (ES modules), `qrcode` + `pdfkit`; React + Vite + Tailwind client. Server tests: `node:test` + `mongodb-memory-server`. Client tests: `vitest`.

## Global Constraints

- The QR encodes the counter self-order URL built by `getQrUrlForToken(restaurantId, token, slug, 'counter')` → `/r/:id/counter/:token`. One universal QR per store.
- Fixed print tagline (exact string): `Scan to order · pay at counter · sit anywhere`.
- Owner endpoints require `requireOwnerOrManager`. The dashboard card shows only when `restaurant.settings.serviceModel.mode ∈ {counter_token, hybrid}`.
- Reuse the existing counter route + token; do NOT add customer-facing screens. DRY the counter-table find-or-create into one helper used by both `resolveCounter` and the QR generators.
- UI icons inline SVG, never emoji.
- Server memory-server tests on this Mac need `MONGOMS_ARCH=arm64`. Client vitest runs under nvm node 22 (`nvm use 22`).

---

### Task 1: QR service — counter-table helper + self-order payload + PDF

**Files:**
- Modify: `server/src/services/qr.service.js` (append the three functions after `generateSingleTableQRPdf`; it already imports `QRCode`, `PDFDocument`, `Table`, and defines `getQrUrlForToken`)
- Modify: `server/src/controllers/public.controller.js` (`resolveCounter` ~line 2756 — swap its inline find-or-create for the shared helper)
- Test: `server/src/services/selfOrderQr.test.js`

**Interfaces:**
- Produces: `getOrCreateCounterTable(restaurantId): Promise<TableDoc>`; `getSelfOrderQrPayload(restaurant): Promise<{ url, pngDataUrl }>` (restaurant needs `{_id, slug}`); `generateSelfOrderQRPdf(restaurant): Promise<Buffer>` (restaurant needs `{_id, name, slug}`).

- [ ] **Step 1: Write the failing test** — `server/src/services/selfOrderQr.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Table from '../models/Table.js';
import { getOrCreateCounterTable, getSelfOrderQrPayload, generateSelfOrderQRPdf } from './qr.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('getOrCreateCounterTable creates exactly one counter table and reuses it', async () => {
  const rid = new mongoose.Types.ObjectId();
  const t1 = await getOrCreateCounterTable(rid);
  assert.equal(t1.tableType, 'counter');
  assert.ok(t1.qrToken);
  const t2 = await getOrCreateCounterTable(rid);
  assert.equal(String(t1._id), String(t2._id));
  assert.equal(await Table.countDocuments({ restaurantId: rid, tableType: 'counter' }), 1);
});

test('getSelfOrderQrPayload returns the counter url + a png data url', async () => {
  const rid = new mongoose.Types.ObjectId();
  const { url, pngDataUrl } = await getSelfOrderQrPayload({ _id: rid, slug: null });
  assert.match(url, new RegExp(`/r/${rid}/counter/`));
  assert.ok(pngDataUrl.startsWith('data:image/png;base64,'));
});

test('generateSelfOrderQRPdf returns a PDF buffer', async () => {
  const rid = new mongoose.Types.ObjectId();
  const buf = await generateSelfOrderQRPdf({ _id: rid, name: 'Sip & Kush', slug: null });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 100);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/selfOrderQr.test.js`
Expected: FAIL (exports not defined).

- [ ] **Step 3: Add the three functions** — append to `server/src/services/qr.service.js` (after `generateSingleTableQRPdf`):

```js
/**
 * Find-or-create the store's single "Counter Pickup" table (tableType 'counter'),
 * backfilling a qrToken if missing. One home for the counter-token logic, shared
 * by public resolveCounter and the self-order QR generators.
 */
export async function getOrCreateCounterTable(restaurantId) {
  let table = await Table.findOne({ restaurantId, tableType: 'counter', isActive: true });
  if (!table) {
    table = await Table.create({
      restaurantId,
      tableType: 'counter',
      tableNumber: 0,
      label: 'Counter Pickup',
      isActive: true,
      qrToken: `counter_${restaurantId}_${Date.now()}`,
    });
  } else if (!table.qrToken) {
    table.qrToken = `counter_${restaurantId}_${Date.now()}`;
    await table.save();
  }
  return table;
}

const SELF_ORDER_TAGLINE = 'Scan to order · pay at counter · sit anywhere';

/** Preview payload for the self-order QR. `restaurant` needs { _id, slug }. */
export async function getSelfOrderQrPayload(restaurant) {
  const table = await getOrCreateCounterTable(restaurant._id);
  const url = getQrUrlForToken(restaurant._id, table.qrToken, restaurant.slug, 'counter');
  const pngDataUrl = await QRCode.toDataURL(url, { width: 320, margin: 1 });
  return { url, pngDataUrl };
}

/** Printable A4 PDF of the self-order QR. `restaurant` needs { _id, name, slug }. */
export async function generateSelfOrderQRPdf(restaurant) {
  const table = await getOrCreateCounterTable(restaurant._id);
  const url = getQrUrlForToken(restaurant._id, table.qrToken, restaurant.slug, 'counter');
  const qrSize = 260;
  const buf = await QRCode.toBuffer(url, { width: qrSize, margin: 1, type: 'png' });

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.moveDown(2);
  doc.fontSize(26).text(restaurant.name || 'Restaurant', { align: 'center' });
  doc.moveDown(1.5);
  const imgX = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2 - qrSize / 2 + doc.page.margins.left;
  doc.image(buf, imgX, doc.y, { width: qrSize, height: qrSize });
  doc.moveDown(1.5);
  doc.fontSize(14).text(SELF_ORDER_TAGLINE, { align: 'center' });
  doc.end();
  return bufferPromise;
}
```

- [ ] **Step 4: Refactor `resolveCounter` to use the helper** — in `server/src/controllers/public.controller.js`, add to the imports from the qr service (create the import line if none exists):

```js
import { getOrCreateCounterTable } from '../services/qr.service.js';
```

Then in `resolveCounter`, replace the entire inline find-or-create block (the `let table = await Table.findOne(...) ... } else if (!table.qrToken) { ... }`) with:

```js
    const table = await getOrCreateCounterTable(restaurantId);
```

Leave the surrounding lines (the `restaurant` lookup, the suspended check, and `res.json({ tableToken: table.qrToken, tableId: table._id, restaurantName: restaurant.name })`) unchanged.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/selfOrderQr.test.js`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/services/qr.service.js server/src/controllers/public.controller.js server/src/services/selfOrderQr.test.js
git commit -m "feat(self-order-qr): counter-table helper + self-order QR payload/PDF"
```

---

### Task 2: Owner endpoints — preview JSON + printable PDF

**Files:**
- Create: `server/src/controllers/selfOrderQr.controller.js`
- Modify: `server/src/routes/restaurant.routes.js` (import the controller; add two routes near the other `/me` QR route, ~line 15)
- Test: `server/src/controllers/selfOrderQr.controller.test.js`

**Interfaces:**
- Consumes: `getSelfOrderQrPayload`, `generateSelfOrderQRPdf` from Task 1.
- Produces: `getSelfOrderQr(req,res,next)` → `res.json({ url, pngDataUrl })`; `getSelfOrderQrPdf(req,res,next)` → `application/pdf` download.

- [ ] **Step 1: Write the failing test** — `server/src/controllers/selfOrderQr.controller.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { getSelfOrderQr } from './selfOrderQr.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockRes() {
  return { statusCode: 200, body: null, headers: {}, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;}, set(){return this;}, send(b){this.body=b;return this;} };
}

test('getSelfOrderQr returns payload and creates the counter table', async () => {
  const r = await Restaurant.create({ name: 'K', slug: `k-${Date.now()}`, owner: { name: 'O', email: `o_${Date.now()}@t.co`, phone: '9990001111', passwordHash: 'x' } });
  const res = mockRes();
  await getSelfOrderQr({ user: { restaurantId: String(r._id) } }, res, (e) => { if (e) throw e; });
  assert.match(res.body.url, /\/counter\//);
  assert.ok(res.body.pngDataUrl.startsWith('data:image/png'));
  assert.ok(await Table.findOne({ restaurantId: r._id, tableType: 'counter' }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/selfOrderQr.controller.test.js`
Expected: FAIL (Cannot find module './selfOrderQr.controller.js').

- [ ] **Step 3: Create the controller** — `server/src/controllers/selfOrderQr.controller.js`

```js
import Restaurant from '../models/Restaurant.js';
import { getSelfOrderQrPayload, generateSelfOrderQRPdf } from '../services/qr.service.js';

async function loadRestaurant(req, res) {
  const restaurantId = req.user?.restaurantId;
  if (!restaurantId) { res.status(404).json({ error: 'Restaurant not found' }); return null; }
  const restaurant = await Restaurant.findById(restaurantId).select('name slug').lean();
  if (!restaurant) { res.status(404).json({ error: 'Restaurant not found' }); return null; }
  return { _id: restaurantId, name: restaurant.name, slug: restaurant.slug };
}

export async function getSelfOrderQr(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    res.json(await getSelfOrderQrPayload(restaurant));
  } catch (err) { next(err); }
}

export async function getSelfOrderQrPdf(req, res, next) {
  try {
    const restaurant = await loadRestaurant(req, res);
    if (!restaurant) return;
    const buf = await generateSelfOrderQRPdf(restaurant);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename="self-order-qr.pdf"');
    res.send(buf);
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Wire the routes** — in `server/src/routes/restaurant.routes.js`, add the import near the other controller imports at the top:

```js
import * as selfOrderQrController from '../controllers/selfOrderQr.controller.js';
```

and add these two routes immediately after the existing `router.get('/me/delivery-qr', ...)` line (~line 15):

```js
router.get('/me/self-order-qr', requireOwnerOrManager, selfOrderQrController.getSelfOrderQr);
router.get('/me/self-order-qr.pdf', requireOwnerOrManager, selfOrderQrController.getSelfOrderQrPdf);
```

(`requireOwnerOrManager` is already imported in this file — it is used by `patchMe`.)

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/selfOrderQr.controller.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/selfOrderQr.controller.js server/src/routes/restaurant.routes.js server/src/controllers/selfOrderQr.controller.test.js
git commit -m "feat(self-order-qr): owner preview + printable PDF endpoints"
```

---

### Task 3: Dashboard "Self-order QR" card

**Files:**
- Create: `client/src/components/owner/SelfOrderQrCard.jsx`
- Create: `client/src/components/owner/__tests__/selfOrderQrCard.test.jsx`
- Modify: `client/src/pages/owner/TablesPage.jsx` (render the card, gated by service model)

**Interfaces:**
- Consumes: `GET /restaurants/me/self-order-qr` (Task 2), `GET /restaurants/me/self-order-qr.pdf` (Task 2), `useRestaurant()`.

- [ ] **Step 1: Write the failing test** — `client/src/components/owner/__tests__/selfOrderQrCard.test.jsx`

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { url: 'http://x/r/RID/counter/TOK', pngDataUrl: 'data:image/png;base64,AAAA' } }) },
}));

import SelfOrderQrCard from '../SelfOrderQrCard.jsx';

describe('SelfOrderQrCard', () => {
  it('renders the QR preview and a download button', async () => {
    render(<SelfOrderQrCard />);
    await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,AAAA'));
    expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use 22 >/dev/null; npx vitest run src/components/owner/__tests__/selfOrderQrCard.test.jsx`
Expected: FAIL (Cannot find module '../SelfOrderQrCard.jsx').
FIRST verify the axios instance path: the mock and the component must import the SAME module. Open an existing client api file (e.g. `client/src/api/kiosk.js`) — it imports `axios from './axiosInstance.js'`, so the client axios instance is `client/src/api/axiosInstance.js`. If the filename differs, update BOTH the component import and the `vi.mock` path to match.

- [ ] **Step 3: Create the component** — `client/src/components/owner/SelfOrderQrCard.jsx`

```jsx
import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Owner card: preview + print the store's universal "Scan to order" QR (the
 * counter self-order URL). Rendered only for counter-token / hybrid stores by
 * the parent page. The preview uses the base64 PNG from the JSON endpoint; the
 * PDF is fetched as a blob (carries the auth header) and downloaded.
 */
export default function SelfOrderQrCard() {
  const [data, setData] = useState(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let alive = true;
    axios.get('/restaurants/me/self-order-qr')
      .then(({ data }) => { if (alive) setData(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      const res = await axios.get('/restaurants/me/self-order-qr.pdf', { responseType: 'blob' });
      const href = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = href;
      a.download = 'self-order-qr.pdf';
      a.click();
      URL.revokeObjectURL(href);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="text-base font-semibold text-gray-900">Self-order QR</h3>
      <p className="mt-1 text-sm text-gray-500">
        Print this and place it anywhere. Every scan is an independent order with its own token — customers sit wherever they like.
      </p>
      <div className="mt-4 flex items-center gap-4">
        <div className="flex h-40 w-40 items-center justify-center rounded-lg border border-gray-100 bg-gray-50">
          {data?.pngDataUrl
            ? <img src={data.pngDataUrl} alt="Self-order QR" className="h-36 w-36" />
            : <span className="text-xs text-gray-400">Loading…</span>}
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={downloadPdf}
            disabled={!data || downloading}
            className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16" />
            </svg>
            {downloading ? 'Preparing…' : 'Download PDF'}
          </button>
          {data?.url && <span className="max-w-[16rem] truncate text-xs text-gray-400">{data.url}</span>}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use 22 >/dev/null; npx vitest run src/components/owner/__tests__/selfOrderQrCard.test.jsx`
Expected: PASS.

- [ ] **Step 5: Wire into TablesPage (gated)** — in `client/src/pages/owner/TablesPage.jsx`: import the card and the restaurant hook at the top (match the file's existing import style; the hook lives at `client/src/context/RestaurantContext.jsx` and is `useRestaurant`):

```jsx
import SelfOrderQrCard from '../../components/owner/SelfOrderQrCard.jsx';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
```

Inside the component body, read the restaurant and compute the gate (place near the other hooks):

```jsx
  const restaurant = useRestaurant();
  const showSelfOrderQr = ['counter_token', 'hybrid'].includes(restaurant?.settings?.serviceModel?.mode);
```

Then render the card near the top of the page's main content (e.g. just inside the outermost content container, above the tables list):

```jsx
      {showSelfOrderQr && (
        <div className="mb-6">
          <SelfOrderQrCard />
        </div>
      )}
```

If `TablesPage` already calls `useRestaurant()` (some pages do), reuse the existing variable instead of adding a second call.

- [ ] **Step 6: Verify no regression** — the SelfOrderQrCard test already passed; confirm the TablesPage edit didn't break its module by running any existing TablesPage/owner tests if present, else confirm the app compiles:

Run: `cd client && export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use 22 >/dev/null; npx vitest run src/components/owner/__tests__/selfOrderQrCard.test.jsx`
Expected: PASS (1 test). (A broken import in TablesPage would not affect this file; the parent wiring is a trivial conditional render verified by reading.)

- [ ] **Step 7: Commit**

```bash
git add client/src/components/owner/SelfOrderQrCard.jsx client/src/components/owner/__tests__/selfOrderQrCard.test.jsx client/src/pages/owner/TablesPage.jsx
git commit -m "feat(self-order-qr): dashboard Self-order QR card (counter-token gated)"
```

---

## Out of scope (per spec)

Per-spot labeled QRs, spot analytics, intake-channel attribution, and a custom-tagline editor are deferred.
