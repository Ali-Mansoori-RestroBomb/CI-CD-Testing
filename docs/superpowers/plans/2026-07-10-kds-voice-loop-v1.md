# KDS Voice Loop v1 (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working always-on hands-free KDS voice loop — the board speaks the next item (Bulbul TTS), the cook says `ho gaya / next` to advance (Sarvam STT + command grammar) — plus the cook-next sequence shown on cards (MAKE NEXT + numbered queue).

**Architecture:** No WebSocket. Browser-side VAD emits discrete utterances → `POST /kds/voice/utterance` (raw WAV) → Sarvam STT → `routeUtterance` → returns the recognized command intent; the **client** applies it via the existing `updateStatus` (same path as the tap button, full side-effects). Callouts: `POST /kds/voice/callout {orderId}` → `buildCallout` + Sarvam Bulbul → base64 WAV played in the browser. Cook-next `rank` flows through `buildKdsPlan` to the ticket cards.

**Tech Stack:** Node/Express (ESM), Mongoose; React + Vite + vitest; `@ricky0123/vad-web` (Silero VAD in-browser).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-10-kds-voice-loop-v1-design.md`. This is **Stage 1** only (Stage 2 state/memory + Stage 3 conversation are later phases).
- **Smart-mode + `settings.kds.voice.enabled` gated.** Simple mode (Release 1) unchanged; all additions are additive (new ticket fields default off/null).
- ES modules server-side; server tests `node --test`; client tests `npx vitest run` (Node 22).
- **No emoji in UI** — text/inline SVG only.
- Chosen providers (already built): Sarvam STT `saaras:v3` mode `codemix`; Sarvam Bulbul TTS `bulbul:v3`, speaker `rohan` (male, default) / `priya` (female). `SARVAM_API_KEY` in `server/.env` (not committed).
- Utterance transport is **raw `audio/wav`** (`express.raw`, 2 MB) so it bypasses the global JSON body limit; callout is small JSON.
- Command applies **only to the current cook-next order** (client-side), never an arbitrary ticket.
- The voice provider instance must **not crash boot** when `SARVAM_API_KEY` is absent — it degrades to a 503 stub.

---

## File Structure

**Server (modify):**
- `server/src/services/kitchen/cookNext.js` — add `sequence` + per-order `rank`.
- `server/src/services/kitchen/kdsPlan.js` — thread `queueRank` onto tickets.
- `server/src/models/Restaurant.js` — add `settings.kds.voice`.
- `server/src/routes/order.routes.js` — mount the two voice routes.

**Server (new):**
- `server/src/controllers/kdsVoice.controller.js` — `makeKdsVoiceController({ stt, tts, loadOrder })`.
- `server/src/controllers/kdsVoice.instance.js` — the real singleton (Sarvam providers + Order loader), boot-safe.

**Client (modify):**
- `client/src/pages/kitchen/components/KdsTicket.jsx` — render `#N` queue chip for rank ≥ 2.
- `client/src/pages/kitchen/KitchenDisplay.jsx` — wire `useKdsVoice` + mute/listening UI.

**Client (new):**
- `client/src/pages/kitchen/voice/pcmToWav.js` — pure Float32 PCM → WAV encoder.
- `client/src/pages/kitchen/voice/useKdsVoice.js` — the voice hook (VAD/STT/callout, injectable deps).

---

## Task 1: Cook-Next sequence + rank

**Files:**
- Modify: `server/src/services/kitchen/cookNext.js`
- Test: `server/src/services/kitchen/__tests__/cookNext.test.js`

**Interfaces:**
- Produces: `computeCookNext(orders, opts)` now also returns `sequence: string[]` (active order ids, rank order) and each `byOrderId[id]` gains `rank` (1-based; 1 = next).

- [ ] **Step 1: Add the failing test** (append inside the existing `describe('computeCookNext', ...)` block)

```js
  it('returns a ranked sequence and per-order rank', () => {
    const orders = [
      { _id: 'o1', status: 'preparing', createdAt: minsAgo(5), items: [] },
      { _id: 'o2', status: 'received', createdAt: minsAgo(1), items: [] },
      { _id: 'o3', status: 'received', createdAt: minsAgo(3), items: [] },
    ];
    const predictedReadyById = {
      o1: { readyAtMs: NOW + 9 * 60000 },
      o2: { readyAtMs: NOW + 2 * 60000 }, // most urgent -> rank 1
      o3: { readyAtMs: NOW + 5 * 60000 },
    };
    const { sequence, byOrderId, nextOrderId } = computeCookNext(orders, { predictedReadyById, now: NOW });
    assert.deepEqual(sequence, ['o2', 'o3', 'o1']);
    assert.equal(nextOrderId, 'o2');
    assert.equal(byOrderId.o2.rank, 1);
    assert.equal(byOrderId.o3.rank, 2);
    assert.equal(byOrderId.o1.rank, 3);
  });
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `cd server && node --test src/services/kitchen/__tests__/cookNext.test.js`
Expected: FAIL — `sequence` is `undefined`.

- [ ] **Step 3: Implement** — in `computeCookNext`, replace the "next" selection block (the loop that computes `nextOrderId` via `best`) with a full sort, and set `rank`. Locate:

```js
  let nextOrderId = null;
  let best = null;
  for (const o of active) {
    const cand = { rem: remainingOf(o), created: new Date(o.createdAt).getTime(), id: String(o._id) };
    if (!best || cand.rem < best.rem || (cand.rem === best.rem && cand.created < best.created)) {
      best = cand;
      nextOrderId = cand.id;
    }
  }

  const byOrderId = {};
  for (const o of active) {
    const id = String(o._id);
    byOrderId[id] = { isNext: id === nextOrderId, batchLabel: batchLabelByOrder.get(id) || null };
  }

  return { byOrderId, batches, nextOrderId };
```

Replace with:

```js
  // Full make-order: most urgent first (least predicted remaining, tie → oldest).
  const ranked = [...active].sort((a, b) => {
    const ra = remainingOf(a);
    const rb = remainingOf(b);
    if (ra !== rb) return ra - rb;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  const sequence = ranked.map((o) => String(o._id));
  const nextOrderId = sequence[0] || null;

  const byOrderId = {};
  ranked.forEach((o, i) => {
    const id = String(o._id);
    byOrderId[id] = { isNext: i === 0, rank: i + 1, batchLabel: batchLabelByOrder.get(id) || null };
  });

  return { byOrderId, batches, nextOrderId, sequence };
```

- [ ] **Step 4: Run — expect PASS** (the new test + all existing cookNext tests)

Run: `cd server && node --test src/services/kitchen/__tests__/cookNext.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/cookNext.js server/src/services/kitchen/__tests__/cookNext.test.js
git commit -m "feat(kds): cook-next ranked sequence + per-order rank"
```

---

## Task 2: `queueRank` on tickets

**Files:**
- Modify: `server/src/services/kitchen/kdsPlan.js`
- Test: `server/src/services/kitchen/__tests__/kdsPlanCookNext.test.js`

**Interfaces:**
- Consumes: `cookNextById[id].rank` (Task 1).
- Produces: each ticket gains `queueRank: number|null` (Smart mode only; `null` in Simple mode / when unranked).

- [ ] **Step 1: Add the failing test** (append inside `describe('buildKdsPlan cook-next annotation', ...)`)

```js
  it('sets queueRank in smart mode and null otherwise', () => {
    const withRank = { o1: { isNext: true, batchLabel: null, rank: 1 } };
    const smartPlan = buildKdsPlan({ orders: [order], restaurant: smart, now: NOW, cookNextById: withRank });
    assert.equal(smartPlan.lanes.find((l) => l.key === 'counter').tickets[0].queueRank, 1);
    const simplePlan = buildKdsPlan({ orders: [order], restaurant: simple, now: NOW, cookNextById: withRank });
    assert.equal(simplePlan.lanes.find((l) => l.key === 'counter').tickets[0].queueRank, null);
  });
```

- [ ] **Step 2: Run — expect FAIL**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlanCookNext.test.js`
Expected: FAIL — `queueRank` is `undefined`.

- [ ] **Step 3: Implement** — in `kdsPlan.js`, the `toTicket` function currently ends with:

```js
    isNext: smart ? !!(cook && cook.isNext) : false,
    batchLabel: smart ? (cook && cook.batchLabel) || null : null,
  };
}
```

Add the `queueRank` field:

```js
    isNext: smart ? !!(cook && cook.isNext) : false,
    batchLabel: smart ? (cook && cook.batchLabel) || null : null,
    queueRank: smart && cook && cook.rank != null ? cook.rank : null,
  };
}
```

- [ ] **Step 4: Run — expect PASS** (this file + the Release-1 regression)

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlanCookNext.test.js src/services/kitchen/__tests__/kdsPlan.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/kdsPlan.js server/src/services/kitchen/__tests__/kdsPlanCookNext.test.js
git commit -m "feat(kds): expose cook-next queueRank on tickets (smart mode)"
```

---

## Task 3: `#N` queue chip on the card

**Files:**
- Modify: `client/src/pages/kitchen/components/KdsTicket.jsx`
- Test: `client/src/pages/kitchen/__tests__/kdsTicket.test.jsx`

**Interfaces:**
- Consumes: `ticket.queueRank` (Task 2), `ticket.isNext`.
- Produces: rank-1 keeps the MAKE NEXT badge; rank ≥ 2 shows a `#N` chip.

- [ ] **Step 1: Add the failing test** (inside `describe('KdsTicket', ...)`)

```js
  it('shows a queue position chip for rank >= 2 and not for the next card', () => {
    const { rerender } = render(<KdsTicket ticket={{ ...base, isNext: false, queueRank: 3 }} identifier="token" onAdvance={() => {}} />);
    expect(screen.getByText('#3')).toBeInTheDocument();
    rerender(<KdsTicket ticket={{ ...base, isNext: true, queueRank: 1 }} identifier="token" onAdvance={() => {}} />);
    expect(screen.queryByText('#1')).not.toBeInTheDocument(); // rank 1 shows MAKE NEXT, not #1
    expect(screen.getByText(/make next/i)).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run — expect FAIL**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsTicket.test.jsx`
Expected: FAIL — `#3` not found.

- [ ] **Step 3: Implement** — in `KdsTicket.jsx`, the tags row currently is:

```jsx
      {(ticket.isNext || ticket.batchLabel) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {ticket.isNext && (
            <span className="rounded-md bg-primary-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
              Make next
            </span>
          )}
          {ticket.batchLabel && (
            <span className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">
              {ticket.batchLabel}
            </span>
          )}
        </div>
      )}
```

Change the guard to also fire on `queueRank`, and add the `#N` chip (shown only when not the next card):

```jsx
      {(ticket.isNext || ticket.batchLabel || (ticket.queueRank && ticket.queueRank >= 2)) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {ticket.isNext && (
            <span className="rounded-md bg-primary-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
              Make next
            </span>
          )}
          {!ticket.isNext && ticket.queueRank >= 2 && (
            <span className="rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[10px] font-bold text-gray-500">
              #{ticket.queueRank}
            </span>
          )}
          {ticket.batchLabel && (
            <span className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">
              {ticket.batchLabel}
            </span>
          )}
        </div>
      )}
```

- [ ] **Step 4: Run — expect PASS** (kdsTicket + kdsBoard + kdsLane suites)

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsTicket.test.jsx src/pages/kitchen/__tests__/kdsBoard.test.jsx src/pages/kitchen/__tests__/kdsLane.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/components/KdsTicket.jsx client/src/pages/kitchen/__tests__/kdsTicket.test.jsx
git commit -m "feat(kds): show cook-next queue position (#N) on cards"
```

---

## Task 4: Voice endpoints (server)

**Files:**
- Create: `server/src/controllers/kdsVoice.controller.js`
- Create: `server/src/controllers/kdsVoice.instance.js`
- Modify: `server/src/models/Restaurant.js` (add `settings.kds.voice`)
- Modify: `server/src/routes/order.routes.js` (mount routes)
- Test: `server/src/controllers/__tests__/kdsVoice.controller.test.js`

**Interfaces:**
- Consumes: `routeUtterance` (`server/src/services/voice/voiceRouter.js`), `buildCallout` (`server/src/services/voice/callout.js`), Sarvam STT `transcribe(buffer,{filename,contentType}) -> {transcript}`, Sarvam Bulbul `synthesize(text) -> {audio}`.
- Produces: `makeKdsVoiceController({ stt, tts, loadOrder }) -> { postUtterance, postCallout }`.
  - `POST …/kds/voice/utterance` (raw `audio/wav` body) → `{ transcript, kind, intent }`.
  - `POST …/kds/voice/callout` (JSON `{ orderId }`) → `{ text, audioBase64 }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/kdsVoice.controller.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeKdsVoiceController } from '../kdsVoice.controller.js';

function fakeRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const stt = { transcribe: async () => ({ transcript: 'ho gaya' }) };
const tts = { synthesize: async () => ({ audio: Buffer.from('WAVDATA') }) };
const loadOrder = async (rid, oid) => (oid === 'o1' ? { _id: 'o1', tableNumber: 4, items: [{ name: 'Americano', quantity: 1 }] } : null);
const ctrl = makeKdsVoiceController({ stt, tts, loadOrder });

describe('kdsVoice controller', () => {
  it('utterance → transcript + command intent', async () => {
    const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body: Buffer.from('wav') };
    const res = fakeRes();
    await ctrl.postUtterance(req, res, () => {});
    assert.equal(res.body.transcript, 'ho gaya');
    assert.equal(res.body.kind, 'command');
    assert.equal(res.body.intent, 'done');
  });

  it('utterance rejects a foreign restaurant', async () => {
    const req = { params: { restaurantId: 'r2' }, user: { restaurantId: 'r1' }, body: Buffer.from('wav') };
    const res = fakeRes();
    await ctrl.postUtterance(req, res, () => {});
    assert.equal(res.statusCode, 403);
  });

  it('callout → text + base64 audio', async () => {
    const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body: { orderId: 'o1' } };
    const res = fakeRes();
    await ctrl.postCallout(req, res, () => {});
    assert.match(res.body.text, /Americano/);
    assert.equal(Buffer.from(res.body.audioBase64, 'base64').toString(), 'WAVDATA');
  });

  it('callout 404 for an unknown order', async () => {
    const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body: { orderId: 'zzz' } };
    const res = fakeRes();
    await ctrl.postCallout(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `cd server && node --test src/controllers/__tests__/kdsVoice.controller.test.js`
Expected: FAIL — cannot find `../kdsVoice.controller.js`.

- [ ] **Step 3: Implement the controller**

```js
// server/src/controllers/kdsVoice.controller.js
import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildCallout } from '../services/voice/callout.js';

/**
 * Voice endpoints. STT + intent only — the CLIENT applies the command via the existing
 * updateStatus path (full side-effects). Callout returns spoken next-item audio.
 */
export function makeKdsVoiceController({ stt, tts, loadOrder }) {
  function assertTenant(req, res) {
    if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
      res.status(403).json({ error: 'Forbidden' });
      return false;
    }
    return true;
  }

  async function postUtterance(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const audio = req.body; // Buffer (express.raw audio/wav)
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });
      const { transcript } = await stt.transcribe(audio, { filename: 'utt.wav', contentType: 'audio/wav' });
      const route = routeUtterance(transcript);
      res.json({ transcript, kind: route.kind, intent: route.kind === 'command' ? route.intent : null });
    } catch (err) {
      next(err);
    }
  }

  async function postCallout(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const { orderId } = req.body || {};
      if (!orderId) return res.status(400).json({ error: 'orderId required' });
      const order = await loadOrder(req.params.restaurantId, orderId);
      if (!order) return res.status(404).json({ error: 'Order not found' });
      const text = buildCallout(order);
      const { audio } = await tts.synthesize(text);
      res.json({ text, audioBase64: Buffer.from(audio).toString('base64') });
    } catch (err) {
      next(err);
    }
  }

  return { postUtterance, postCallout };
}
```

- [ ] **Step 4: Run — expect PASS**

Run: `cd server && node --test src/controllers/__tests__/kdsVoice.controller.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Create the boot-safe instance**

```js
// server/src/controllers/kdsVoice.instance.js
import Order from '../models/Order.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { createSarvamTtsProvider } from '../services/voice/providers/sarvamTts.js';
import { makeKdsVoiceController } from './kdsVoice.controller.js';

const ACTIVE = ['received', 'preparing', 'ready', 'out_for_delivery'];
const loadOrder = (rid, oid) =>
  Order.findOne({ _id: oid, restaurantId: rid, status: { $in: ACTIVE } })
    .select('tableNumber tokenNumber orderNumber items')
    .lean();

let controller;
try {
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'codemix' });
  const tts = createSarvamTtsProvider();
  controller = makeKdsVoiceController({ stt, tts, loadOrder });
} catch (err) {
  // No SARVAM_API_KEY → degrade to 503 so the server still boots.
  console.warn('[kds-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCallout: unavailable };
}
export default controller;
```

- [ ] **Step 6: Add `settings.kds.voice` to the Restaurant model** — in `server/src/models/Restaurant.js`, inside the `kds: { ... }` subdoc (after `targets`), add:

```js
        voice: {
          enabled: { type: Boolean, default: false },
          speaker: { type: String, enum: ['rohan', 'priya'], default: 'rohan' },
        },
```

- [ ] **Step 7: Mount the routes** — in `server/src/routes/order.routes.js`, add the import near the other controller imports:

```js
import kdsVoice from '../controllers/kdsVoice.instance.js';
```

and add these two routes just above `export default router;` (note `express` is already imported at the top of the file):

```js
router.post(
  '/:restaurantId/kds/voice/utterance',
  requireKitchen,
  requireActivePlan,
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  kdsVoice.postUtterance
);
router.post(
  '/:restaurantId/kds/voice/callout',
  requireKitchen,
  requireActivePlan,
  express.json({ limit: '256kb' }),
  kdsVoice.postCallout
);
```

- [ ] **Step 8: Verify boot + routes**

Run: `cd server && node --check src/controllers/kdsVoice.controller.js && node --check src/controllers/kdsVoice.instance.js && node --check src/routes/order.routes.js && node --check src/models/Restaurant.js`
Expected: no output.

Then (server running via `npm run dev:prod-db`, kitchen JWT in `$TOKEN`, restaurant `$RID` in smart mode):
Run: `curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"orderId":"000000000000000000000000"}' "http://localhost:8000/api/v1/restaurants/$RID/kds/voice/callout"`
Expected: `404` (route reached, order not found) — or `200` if that id is an active order. A `503` means `SARVAM_API_KEY` isn't set.

- [ ] **Step 9: Commit**

```bash
git add server/src/controllers/kdsVoice.controller.js server/src/controllers/kdsVoice.instance.js server/src/controllers/__tests__/kdsVoice.controller.test.js server/src/models/Restaurant.js server/src/routes/order.routes.js
git commit -m "feat(kds): voice endpoints — utterance (STT+intent) + callout (Bulbul TTS)"
```

---

## Task 5: Client voice hook + KDS wiring

**Files:**
- Create: `client/src/pages/kitchen/voice/pcmToWav.js`
- Create: `client/src/pages/kitchen/voice/useKdsVoice.js`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`
- Test: `client/src/pages/kitchen/__tests__/pcmToWav.test.js`, `client/src/pages/kitchen/__tests__/useKdsVoice.test.jsx`

**Interfaces:**
- Consumes: the two server endpoints (Task 4); `getNextStatus`/`updateStatus` (existing).
- Produces:
  - `pcmToWav(float32, sampleRate) -> Blob` (WAV, 16-bit mono).
  - `useKdsVoice({ restaurantId, plan, enabled, onCommand, createVad, postUtterance, fetchCallout, playAudio }) -> { voiceOn, muted, lastHeard, toggleMute, start }` (all I/O deps injectable for testing; real defaults use `@ricky0123/vad-web` + `axios`).

- [ ] **Step 1: Install the VAD dependency** (client `node_modules` is a symlink to the main repo — install there so the symlink resolves it)

```bash
npm --prefix /Users/dashdub/Documents/SaaS/restrobomb.nosync/client install @ricky0123/vad-web onnxruntime-web
```
Expected: installs cleanly; `client/node_modules/@ricky0123/vad-web` resolves from the worktree via the symlink.

- [ ] **Step 2: Write the failing pcmToWav test**

```js
// client/src/pages/kitchen/__tests__/pcmToWav.test.js
import { describe, it, expect } from 'vitest';
import { pcmToWav } from '../voice/pcmToWav.js';

describe('pcmToWav', () => {
  it('wraps float PCM in a RIFF/WAVE header of the right size', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const blob = pcmToWav(samples, 16000);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const tag = String.fromCharCode(...buf.slice(0, 4));
    const fmt = String.fromCharCode(...buf.slice(8, 12));
    expect(tag).toBe('RIFF');
    expect(fmt).toBe('WAVE');
    // 44-byte header + 2 bytes per sample
    expect(buf.length).toBe(44 + samples.length * 2);
  });
});
```

- [ ] **Step 3: Run — expect FAIL**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/pcmToWav.test.js`
Expected: FAIL — cannot resolve `../voice/pcmToWav.js`.

- [ ] **Step 4: Implement pcmToWav**

```js
// client/src/pages/kitchen/voice/pcmToWav.js
/** Encode mono Float32 PCM [-1,1] as a 16-bit PCM WAV Blob. Pure. */
export function pcmToWav(float32, sampleRate = 16000) {
  const n = float32.length;
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);      // PCM chunk size
  view.setUint16(20, 1, true);       // PCM format
  view.setUint16(22, 1, true);       // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true);       // block align
  view.setUint16(34, 16, true);      // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);

  let off = 44;
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}
```

- [ ] **Step 5: Run — expect PASS**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/pcmToWav.test.js`
Expected: PASS.

- [ ] **Step 6: Write the failing hook test**

```jsx
// client/src/pages/kitchen/__tests__/useKdsVoice.test.jsx
import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import useKdsVoice from '../voice/useKdsVoice.js';

function fakeVadFactory() {
  let cb = null;
  const ctrl = { start: vi.fn(), pause: vi.fn(), destroy: vi.fn(), emit: (audio) => cb(audio) };
  return { create: async ({ onSpeechEnd }) => { cb = onSpeechEnd; return ctrl; }, ctrl };
}

describe('useKdsVoice', () => {
  it('start() wires VAD; an utterance posts audio and dispatches the command', async () => {
    const vad = fakeVadFactory();
    const postUtterance = vi.fn(async () => ({ transcript: 'ho gaya', kind: 'command', intent: 'done' }));
    const onCommand = vi.fn();
    const { result } = renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan: null, enabled: true, onCommand,
        createVad: vad.create, postUtterance, fetchCallout: vi.fn(), playAudio: vi.fn() })
    );
    await act(async () => { await result.current.start(); });
    expect(result.current.voiceOn).toBe(true);
    await act(async () => { await vad.ctrl.emit(new Float32Array([0.1, -0.1])); });
    expect(postUtterance).toHaveBeenCalledWith('r1', expect.any(Blob));
    expect(onCommand).toHaveBeenCalledWith('done');
    expect(result.current.lastHeard).toBe('ho gaya');
  });

  it('mute suppresses dispatch', async () => {
    const vad = fakeVadFactory();
    const postUtterance = vi.fn(async () => ({ transcript: 'x', kind: 'unknown' }));
    const onCommand = vi.fn();
    const { result } = renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan: null, enabled: true, onCommand,
        createVad: vad.create, postUtterance, fetchCallout: vi.fn(), playAudio: vi.fn() })
    );
    await act(async () => { await result.current.start(); });
    act(() => { result.current.toggleMute(); });
    await act(async () => { await vad.ctrl.emit(new Float32Array([0.1])); });
    expect(postUtterance).not.toHaveBeenCalled();
  });

  it('fires a callout when the cook-next order changes', async () => {
    const vad = fakeVadFactory();
    const fetchCallout = vi.fn(async () => ({ text: 'Next', audioBase64: 'AAA=' }));
    const playAudio = vi.fn();
    const plan = { lanes: [{ tickets: [{ id: 'o9', isNext: true }] }] };
    renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan, enabled: true, onCommand: vi.fn(),
        createVad: vad.create, postUtterance: vi.fn(), fetchCallout, playAudio, autoStart: true })
    );
    await waitFor(() => expect(fetchCallout).toHaveBeenCalledWith('r1', 'o9'));
    expect(playAudio).toHaveBeenCalledWith('AAA=');
  });
});
```

- [ ] **Step 7: Run — expect FAIL**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/useKdsVoice.test.jsx`
Expected: FAIL — cannot resolve `../voice/useKdsVoice.js`.

- [ ] **Step 8: Implement the hook**

```js
// client/src/pages/kitchen/voice/useKdsVoice.js
import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from './pcmToWav.js';

// Default real deps (overridable in tests).
async function defaultCreateVad({ onSpeechEnd }) {
  const { MicVAD } = await import('@ricky0123/vad-web');
  const vad = await MicVAD.new({ onSpeechEnd });
  vad.start();
  return { start: () => vad.start(), pause: () => vad.pause(), destroy: () => vad.destroy() };
}
async function defaultPostUtterance(restaurantId, wavBlob) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/kds/voice/utterance`, wavBlob, {
    headers: { 'Content-Type': 'audio/wav' },
  });
  return data;
}
async function defaultFetchCallout(restaurantId, orderId) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/kds/voice/callout`, { orderId });
  return data;
}
function defaultPlayAudio(audioBase64) {
  const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
  audio.play().catch(() => {});
}

function nextTicketId(plan) {
  for (const lane of plan?.lanes || []) {
    for (const t of lane.tickets || []) if (t.isNext) return t.id;
  }
  return null;
}

export default function useKdsVoice({
  restaurantId,
  plan,
  enabled,
  onCommand,
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  fetchCallout = defaultFetchCallout,
  playAudio = defaultPlayAudio,
  autoStart = false,
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const mutedRef = useRef(false);
  const lastNextRef = useRef(null);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    try {
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);
      if (res?.transcript) setLastHeard(res.transcript);
      if (res?.kind === 'command' && res.intent) onCommand(res.intent);
    } catch (_) { /* drop this utterance, keep listening */ }
  }, [restaurantId, postUtterance, onCommand]);

  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;
    vadRef.current = await createVad({ onSpeechEnd });
    setVoiceOn(true);
  }, [enabled, createVad, onSpeechEnd]);

  useEffect(() => {
    if (autoStart) start();
    return () => { vadRef.current?.destroy?.(); vadRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Speak a callout when the cook-next order changes.
  useEffect(() => {
    if (!enabled || (!voiceOn && !autoStart)) return;
    const nextId = nextTicketId(plan);
    if (nextId && nextId !== lastNextRef.current) {
      lastNextRef.current = nextId;
      fetchCallout(restaurantId, nextId).then((r) => r?.audioBase64 && playAudio(r.audioBase64)).catch(() => {});
    }
  }, [plan, enabled, voiceOn, autoStart, restaurantId, fetchCallout, playAudio]);

  return { voiceOn, muted, lastHeard, toggleMute: () => setMuted((m) => !m), start };
}
```

- [ ] **Step 9: Run — expect PASS**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/useKdsVoice.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 10: Wire into `KitchenDisplay`** — in `client/src/pages/kitchen/KitchenDisplay.jsx`, add the import and hook. Add near the other imports:

```jsx
import useKdsVoice from './voice/useKdsVoice.js';
import { getNextStatus } from './kitchenUtils.js';
```

Inside the component, after `const { updateStatus } = useKitchenActions(...)`, add:

```jsx
  const voiceEnabled = restaurant?.settings?.kds?.mode === 'smart' && !!restaurant?.settings?.kds?.voice?.enabled;
  const onVoiceCommand = useCallback((intent) => {
    if (intent !== 'done') return; // v1: only 'done' mutates; next/skip re-rank on refetch
    let nextTicket = null;
    for (const lane of plan?.lanes || []) { for (const t of lane.tickets || []) if (t.isNext) nextTicket = t; }
    if (!nextTicket) return;
    const ns = getNextStatus(nextTicket.status, nextTicket.orderType);
    if (ns) updateStatus(nextTicket.id, ns);
  }, [plan, updateStatus]);
  const { voiceOn, muted, lastHeard, toggleMute, start } = useKdsVoice({
    restaurantId, plan, enabled: voiceEnabled, onCommand: onVoiceCommand,
  });
```

Then add a voice control strip just inside the returned fragment (before `<KdsBoard …>`):

```jsx
      {voiceEnabled && (
        <div className="mb-3 flex items-center gap-3 text-sm">
          {!voiceOn ? (
            <button type="button" onClick={start} className="rounded-lg bg-primary-600 px-3 py-1.5 font-semibold text-white">
              Start voice
            </button>
          ) : (
            <button type="button" onClick={toggleMute} className={`rounded-lg px-3 py-1.5 font-semibold ${muted ? 'bg-gray-200 text-gray-600' : 'bg-green-100 text-green-700'}`}>
              {muted ? 'Muted' : 'Listening…'}
            </button>
          )}
          {lastHeard && <span className="text-gray-500">heard: “{lastHeard}”</span>}
        </div>
      )}
```

- [ ] **Step 11: Verify build + full kitchen suite**

Run: `cd client && npx vitest run src/pages/kitchen && npm run build`
Expected: all kitchen tests PASS; build succeeds.

- [ ] **Step 12: Manual smoke (browser audio can't be unit-tested)**

With a smart-mode restaurant that has `settings.kds.voice.enabled = true` and an active order: open `/kitchen`, click **Start voice**, grant the mic. Confirm (a) a spoken callout plays when a MAKE-NEXT order appears, (b) saying "ho gaya" marks that order ready and advances, (c) "heard: …" shows the transcript, (d) Mute stops capture. Mic-denied must leave the board fully usable by tap.

- [ ] **Step 13: Commit**

```bash
git add client/src/pages/kitchen/voice/ client/src/pages/kitchen/__tests__/pcmToWav.test.js client/src/pages/kitchen/__tests__/useKdsVoice.test.jsx client/src/pages/kitchen/KitchenDisplay.jsx
git commit -m "feat(kds): client voice loop — VAD utterances + spoken callouts (smart mode)"
```

---

## Self-Review

**Spec coverage:**
- Callouts (§1, §4) → Task 4 `postCallout` + Task 5 hook callout effect.
- Hands-free done/next (§1, §5) → Task 4 `postUtterance` + Task 5 hook dispatch → `onVoiceCommand` → `updateStatus`.
- Cook-next queue on cards (§3) → Task 1 (`sequence`/`rank`) + Task 2 (`queueRank`) + Task 3 (`#N` chip; MAKE NEXT kept).
- Always-on VAD, raw-WAV transport (§2, Global Constraints) → Task 5 `createVad`; Task 4 `express.raw`.
- Settings gating (§6) → Task 4 model field; Task 5 `voiceEnabled`.
- Safety: command only on current next order (§7) → `onVoiceCommand` uses the `isNext` ticket; negation guard already in the grammar. Mic/Sarvam errors fall back to tap (§8) → hook `catch` + `voiceEnabled` gate.
- Boot-safe without key (Global Constraints) → Task 4 Step 5 try/catch stub.
- Testing (§9) → controller (fakes), cook-next/queueRank (pure), pcmToWav (pure), hook (mocked fetch + fake VAD). Browser audio is manual (Task 5 Step 12).

**Placeholder scan:** none — every code step is complete; every run step has an exact command + expected result.

**Type consistency:** `computeCookNext` returns `{ byOrderId, batches, nextOrderId, sequence }` with `byOrderId[id] = { isNext, rank, batchLabel }` (Task 1) → `buildKdsPlan` reads `cook.rank` → `queueRank` (Task 2) → `KdsTicket` reads `ticket.queueRank`/`ticket.isNext` (Task 3). Endpoints return `{ transcript, kind, intent }` and `{ text, audioBase64 }` (Task 4) consumed by `postUtterance`/`fetchCallout` in the hook (Task 5). `onCommand(intent)` is a string intent throughout.

**Out of scope (later phases, per spec §11):** Sling asking "ho gaya kya / kitna time", station state/memory, multi-station dispatch, WebSocket streaming, offline Piper fallback, voice-cost cap.
