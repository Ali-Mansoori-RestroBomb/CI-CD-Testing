# Phase B.1 — Floor Voice on Fast POS (build & punch) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a hands-free voice loop to the Fast POS page that builds the cart and punches — add items, change quantity, read the total, punch (with spoken read-back + confirm) — reusing the Phase A pure engine, gated Pro+, logging misses from day one.

**Architecture:** Browser mic → `@ricky0123/vad-web` VAD → WAV → `POST /pos/voice/utterance`. The server runs the pure engine (`routeUtterance(surface:'floor')` → `menuIndex.resolve` → `intentToAction`) in **translit** STT mode and returns a resolved **action descriptor** (not just an intent). A new client hook `useSlingPosVoice` forwards each action to `QsrPosPage`, which calls the page's existing `addToCart` / `updateQty` / `placeOrder` handlers. Misses/ambiguities are logged to a `VoiceMiss` collection (the learning-loop seed). Voice is the **ears of the existing Sling floor bubble**: TTS-out reuses the bubble's `speakLine`, the cart is shared, and a spoken **"haan"** accepts the bubble's pending upsell suggestion via `slingCoachStore.addHandler` (the "samose ke saath chai" loop). Same app + different login means same voice, powers inherited from the login's role.

**Tech Stack:** Node/Express ESM (server, `node --test`), React/Vite (client, **vitest+jsdom** — run under nvm node 22 per repo toolchain note). Mongoose. `@ricky0123/vad-web` (already a client dep, used by KDS). Sarvam STT/TTS via the existing providers.

## Global Constraints

- **ESM everywhere** on the server (`import`/`export`); the repo is `"type":"module"`.
- **STT mode is `translit`, never `codemix`** — Phase A measured codemix returns native script that the romanized grammar/menu cannot match.
- **Voice is a Pro+ feature** gated by a new `posVoice` plan-feature key (server route + client UI).
- **Live testing on Sip & Kush ONLY** — never punch a real order on any other live store.
- **UI icons are inline SVG, never emoji.** The client has no icon library.
- **Pure modules take injectable dependencies** (STT, VAD, fetch, audio) so they unit-test with mocks and no network — mirror `kdsVoice.controller.js` / `useKdsVoice.js`.
- **Do not push to origin** — commit to the `sling-kds-voice` branch only.
- **Server tests using MongoMemoryServer** need `MONGOMS_ARCH=arm64` on this Mac (do not bake into the repo test script).
- **Reuse `client/src/pages/kitchen/voice/pcmToWav.js`** — do not duplicate the WAV encoder.

---

## File Structure

**Server (new):**
- `server/src/models/VoiceMiss.js` — the miss/correction log collection.
- `server/src/controllers/posVoice.controller.js` — `makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss })` factory (pure of I/O; deps injected).
- `server/src/controllers/posVoice.instance.js` — wires Sarvam (translit) + real Mongo loaders + `VoiceMiss` logger; degrades to 503 without a key.

**Server (modified):**
- `server/src/routes/order.routes.js` — mount `POST /:rid/pos/voice/utterance`, `/correction` (TTS-out reuses the bubble's `/floor/voice/speak`).
- `server/src/config/plans.js` + `client/src/config/plans.js` — add `posVoice`.
- `server/src/controllers/kdsVoice.instance.js` — the one-line `codemix → translit` fix (Phase A lesson).

**Client (new):**
- `client/src/pages/owner/voice/posVoiceLogic.js` — pure helpers: `isAffirmative`, `isNegative`, `resolveAddAction(menuItems, action)`.
- `client/src/pages/owner/voice/earcon.js` — short WebAudio chime.
- `client/src/pages/owner/voice/useSlingPosVoice.js` — the mic→STT→action hook (clone of `useKdsVoice`).

**Client (modified):**
- `client/src/pages/owner/QsrPosPage.jsx` — mic button (SVG), gating, mount the hook, dispatch actions, punch-confirm, correction posting.

---

## Task 1: `posVoice` plan feature (Pro+ gate)

**Files:**
- Modify: `server/src/config/plans.js` (the `ALL_FALSE` block, ~line 43; Pro/QSR overrides)
- Modify: `client/src/config/plans.js` (`ALL_FALSE` ~line 42; `FEATURE_KEYS_QSR` ~line 526; `FEATURE_LABELS` ~line 564; `PLAN_PRICES_INR`/`FEATURE_PRICES_INR`)
- Test: `server/src/config/__tests__/posVoiceFeature.test.js`

**Interfaces:**
- Produces: plan-feature key `posVoice` (boolean), true on Pro/Enterprise/QSR-Pro/cafe_growth. Checked via `hasPlanFeature(restaurant, 'posVoice')` (client) and `requirePlanFeature('posVoice')` (server).

- [ ] **Step 1: Write the failing test**

```js
// server/src/config/__tests__/posVoiceFeature.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_FEATURES } from '../plans.js';

test('posVoice exists and defaults OFF on starter', () => {
  assert.equal(PLAN_FEATURES.starter.posVoice, false);
});
test('posVoice is a known feature key (present on every tier object)', () => {
  for (const [tier, feats] of Object.entries(PLAN_FEATURES)) {
    assert.ok('posVoice' in feats, `posVoice missing from ${tier}`);
  }
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `cd server && node --test src/config/__tests__/posVoiceFeature.test.js`
Expected: FAIL (`posVoice` undefined).

- [ ] **Step 3: Add the key**

In `server/src/config/plans.js`, add to the `ALL_FALSE` object (after `fastPos: false,`):
```js
  posVoice: false,
```
Enable it wherever `fastPos: true` also represents a Pro-grade bundle (search the `QSR_PRO`/`pro`/`enterprise`/`cafe_growth` override objects and add `posVoice: true` alongside their `fastPos: true`). Leave Growth/Starter false.

Mirror the exact same edits in `client/src/config/plans.js` (`ALL_FALSE` + the same override objects). Then in `client/src/config/plans.js` also:
- add `'posVoice'` to the `FEATURE_KEYS_QSR` array (so it shows in the superadmin plan builder),
- add a `FEATURE_LABELS.posVoice = 'Voice ordering (Sling)'` entry,
- add a price entry in `FEATURE_PRICES_INR` (mirror an existing premium key's shape; value is a product decision — use the same value as `fastPos` as a placeholder and leave a `// TODO(pricing)` comment).

- [ ] **Step 4: Run the test — expect PASS**

Run: `cd server && node --test src/config/__tests__/posVoiceFeature.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/config/plans.js client/src/config/plans.js server/src/config/__tests__/posVoiceFeature.test.js
git commit -m "feat(voice): posVoice Pro+ plan feature"
```

---

## Task 2: `VoiceMiss` model (learning-loop seed)

**Files:**
- Create: `server/src/models/VoiceMiss.js`
- Test: `server/src/models/__tests__/voiceMiss.test.js`

**Interfaces:**
- Produces: `VoiceMiss` Mongoose model. Doc shape: `{ restaurantId: ObjectId, surface: String, transcript: String, itemPhrase: String, outcome: 'miss'|'ambiguous'|'wrong'|'corrected', candidates: [{ itemId, name }], chosenItemId: ObjectId?, createdAt: Date }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/__tests__/voiceMiss.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import VoiceMiss from '../VoiceMiss.js';

test('VoiceMiss validates a minimal miss doc', () => {
  const doc = new VoiceMiss({ restaurantId: '507f1f77bcf86cd799439011', surface: 'floor', transcript: 'ek dosa', outcome: 'miss' });
  const err = doc.validateSync();
  assert.equal(err, undefined);
});
test('VoiceMiss rejects an unknown outcome', () => {
  const doc = new VoiceMiss({ restaurantId: '507f1f77bcf86cd799439011', surface: 'floor', transcript: 'x', outcome: 'banana' });
  const err = doc.validateSync();
  assert.ok(err && err.errors.outcome);
});
```

- [ ] **Step 2: Run it — expect FAIL** (`Cannot find module '../VoiceMiss.js'`)

Run: `cd server && node --test src/models/__tests__/voiceMiss.test.js`

- [ ] **Step 3: Create the model**

```js
// server/src/models/VoiceMiss.js
import mongoose from 'mongoose';

const voiceMissSchema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  surface: { type: String, required: true },              // 'floor' for POS
  transcript: { type: String, required: true },
  itemPhrase: { type: String, default: '' },
  outcome: { type: String, enum: ['miss', 'ambiguous', 'wrong', 'corrected'], required: true },
  candidates: [{ itemId: mongoose.Schema.Types.ObjectId, name: String, _id: false }],
  chosenItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' },
}, { timestamps: { createdAt: true, updatedAt: false } });

export default mongoose.models.VoiceMiss || mongoose.model('VoiceMiss', voiceMissSchema);
```

- [ ] **Step 4: Run the test — expect PASS**

Run: `cd server && node --test src/models/__tests__/voiceMiss.test.js`

- [ ] **Step 5: Commit**

```bash
git add server/src/models/VoiceMiss.js server/src/models/__tests__/voiceMiss.test.js
git commit -m "feat(voice): VoiceMiss model — miss/correction log"
```

---

## Task 3: `makePosVoiceController` (STT → resolved action)

**Files:**
- Create: `server/src/controllers/posVoice.controller.js`
- Test: `server/src/controllers/__tests__/posVoice.controller.test.js`

**Interfaces:**
- Consumes: `routeUtterance` (`services/voice/voiceRouter.js`), `buildMenuIndex` (`services/voice/menuIndex.js`), `intentToAction` (`services/voice/intentToAction.js`).
- Produces: `makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss })` → `{ postUtterance, postCorrection }`. TTS-out reuses the bubble's `speakLine` (`/floor/voice/speak`), so there is no callout endpoint here.
  - `postUtterance` response JSON: `{ transcript, action }` where `action` is the `intentToAction` descriptor (e.g. `{ action:'add_line', itemId, qty }`, `{ action:'clarify', reason, candidates }`, `{ action:'punch' }`, `{ action:'speak_total' }`).
  - Calls `logMiss(rid, { transcript, itemPhrase, outcome, candidates })` when `action.action === 'clarify'`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/posVoice.controller.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosVoiceController } from '../posVoice.controller.js';

const MENU = [{ _id: 'm1', name: 'Cold Coffee' }, { _id: 'm8', name: 'Filter Coffee' }, { _id: 'm3', name: 'Masala Chai', aliases: ['cutting'] }];
function mk(transcript, missSink = []) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    tts: { synthesize: async () => ({ audio: Buffer.from('') }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async (rid, m) => { missSink.push(m); },
  });
}
const reqres = (body = Buffer.from('x')) => {
  const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body };
  let payload, code = 200;
  const res = { status(c) { code = c; return this; }, json(p) { payload = p; return this; } };
  return { req, res, get: () => ({ code, payload }) };
};

test('add_item resolves an alias to add_line', async () => {
  const ctrl = mk('do cutting');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
  assert.equal(get().payload.action.itemId, 'm3');
  assert.equal(get().payload.action.qty, 2);
});

test('ambiguous "coffee" clarifies AND logs a miss', async () => {
  const sink = [];
  const ctrl = mk('coffee', sink);
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'clarify');
  assert.equal(get().payload.action.reason, 'ambiguous_item');
  assert.equal(sink.length, 1);
  assert.equal(sink[0].outcome, 'ambiguous');
});

test('punch returns a punch action', async () => {
  const ctrl = mk('punch karo');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'punch');
});

test('cross-tenant request is forbidden', async () => {
  const ctrl = mk('do cutting');
  const req = { params: { restaurantId: 'r2' }, user: { restaurantId: 'r1' }, body: Buffer.from('x') };
  let code = 200; const res = { status(c) { code = c; return this; }, json() { return this; } };
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(code, 403);
});
```

- [ ] **Step 2: Run it — expect FAIL** (module missing)

Run: `cd server && node --test src/controllers/__tests__/posVoice.controller.test.js`

- [ ] **Step 3: Implement the controller**

```js
// server/src/controllers/posVoice.controller.js
import { routeUtterance } from '../services/voice/voiceRouter.js';
import { buildMenuIndex } from '../services/voice/menuIndex.js';
import { intentToAction } from '../services/voice/intentToAction.js';

/**
 * POS floor voice. STT → deterministic route (surface:'floor') → menu resolution →
 * action descriptor. The CLIENT applies the action via the existing cart/punch handlers.
 * Misses/ambiguities are logged for the per-restaurant learning loop.
 */
export function makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss }) {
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
      const settings = await loadVoiceSettings(req.params.restaurantId);
      if (settings && settings.enabled === false) return res.status(403).json({ error: 'Voice disabled' });
      const audio = req.body;
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });

      const { transcript } = await stt.transcribe(audio, { filename: 'utt.wav', contentType: 'audio/wav' });
      const route = routeUtterance(transcript, { surface: 'floor' });

      let action = { action: 'none', reason: 'unrecognized' };
      if (route.kind === 'command') {
        const menu = await loadMenu(req.params.restaurantId);
        const index = buildMenuIndex(menu);
        const resolved = route.intent === 'add_item' && route.itemPhrase ? index.resolve(route.itemPhrase) : undefined;
        action = intentToAction(route.intent, { qty: route.qty, resolved, itemPhrase: route.itemPhrase });
        if (resolved) {
          action.resolvedName = resolved.name; // for TTS read-back / cart label
        }
      }

      if (action.action === 'clarify') {
        await logMiss(req.params.restaurantId, {
          transcript,
          itemPhrase: action.phrase || route.itemPhrase || '',
          outcome: action.reason === 'ambiguous_item' ? 'ambiguous' : 'miss',
          candidates: action.candidates || [],
        }).catch(() => {});
      }

      // "Sling, <question>" already routes to kind:'question' — forward the text so the
      // client hands it to the SAME brain ask flow that powers the floor bubble.
      res.json({ transcript, kind: route.kind, action, question: route.kind === 'question' ? route.question : undefined });
    } catch (err) { next(err); }
  }

  async function postCorrection(req, res, next) {
    try {
      if (!assertTenant(req, res)) return;
      const { transcript = '', itemPhrase = '', chosenItemId } = req.body || {};
      await logMiss(req.params.restaurantId, { transcript, itemPhrase, outcome: 'corrected', chosenItemId }).catch(() => {});
      res.json({ ok: true });
    } catch (err) { next(err); }
  }

  return { postUtterance, postCorrection };
}
```

- [ ] **Step 4: Run the test — expect PASS**

Run: `cd server && node --test src/controllers/__tests__/posVoice.controller.test.js`
Expected: 4/4 pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/posVoice.controller.js server/src/controllers/__tests__/posVoice.controller.test.js
git commit -m "feat(voice): makePosVoiceController — STT to resolved cart action"
```

---

## Task 4: POS voice instance + routes (+ correction/callout)

**Files:**
- Create: `server/src/controllers/posVoice.instance.js`
- Modify: `server/src/routes/order.routes.js` (import + three routes, mirror the KDS block at lines 156–169)
- Test: `server/src/controllers/__tests__/posVoice.instance.test.js`

**Interfaces:**
- Consumes: `makePosVoiceController` (Task 3), `createSarvamProvider`, `MenuItem`, `Restaurant`, `VoiceMiss` (Task 2). (No TTS provider — TTS-out reuses the bubble's `speakLine`.)
- Produces: default-export controller with `{ postUtterance, postCorrection }`; routes gated `requireOrdersTableMap` + `requireActivePlan` + `requirePlanFeature('posVoice')`.

**Multi-role note:** the utterance route only needs "can reach Fast POS" + the plan feature. It is NOT the security boundary for money/kitchen — voice returns an *action* the client executes via the existing `/orders/manual` (punch) and settle routes, which enforce role. So a waiter login cannot voice-punch/settle beyond what its role allows, structurally. Same app, different login → same voice, different powers.

- [ ] **Step 1: Write the failing test** (instance degrades to 503 without a key — assert the shape)

```js
// server/src/controllers/__tests__/posVoice.instance.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('posVoice instance exposes the controller surface', async () => {
  const mod = await import('../posVoice.instance.js');
  const ctrl = mod.default;
  assert.equal(typeof ctrl.postUtterance, 'function');
  assert.equal(typeof ctrl.postCorrection, 'function');
});
```

- [ ] **Step 2: Run it — expect FAIL** (module missing)

Run: `cd server && node --test src/controllers/__tests__/posVoice.instance.test.js`

- [ ] **Step 3: Create the instance**

```js
// server/src/controllers/posVoice.instance.js
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import VoiceMiss from '../models/VoiceMiss.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { makePosVoiceController } from './posVoice.controller.js';

const loadMenu = (rid) =>
  MenuItem.find({ restaurantId: rid }).select('_id name priceVariants aliases').lean();

const loadVoiceSettings = (rid) =>
  Restaurant.findById(rid).select('settings.fastPos').lean()
    .then((r) => ({ enabled: r?.settings?.fastPos?.voiceEnabled !== false }));

const logMiss = (rid, m) => VoiceMiss.create({ restaurantId: rid, surface: 'floor', ...m });

let controller;
try {
  // translit (NOT codemix) — Phase A: codemix returns native script the grammar can't match.
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  controller = makePosVoiceController({ stt, loadMenu, loadVoiceSettings, logMiss });
} catch (err) {
  console.warn('[pos-voice] disabled:', err.message);
  const unavailable = (req, res) => res.status(503).json({ error: 'Voice not configured (SARVAM_API_KEY missing)' });
  controller = { postUtterance: unavailable, postCorrection: unavailable };
}
export default controller;
```

- [ ] **Step 4: Mount the routes** in `server/src/routes/order.routes.js`

Add the import near the KDS one (line 16):
```js
import posVoice from '../controllers/posVoice.instance.js';
```
Add, right after the KDS voice routes (after line 169). `requireOrdersTableMap` and `requirePlanFeature` are already imported in this file (used elsewhere); confirm and reuse those imports:
```js
router.post(
  '/:restaurantId/pos/voice/utterance',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  posVoice.postUtterance
);
router.post(
  '/:restaurantId/pos/voice/correction',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  express.json({ limit: '64kb' }),
  posVoice.postCorrection
);
```
(TTS-out is NOT a POS route — it reuses the bubble's existing `POST /floor/voice/speak` via
`speakLine`. If `requirePlanFeature` is not yet imported in `order.routes.js`, add it from `../middleware/planFeatures.js`.)

- [ ] **Step 5: Run the instance test + boot check**

Run: `cd server && node --test src/controllers/__tests__/posVoice.instance.test.js` → PASS.
Run: `cd server && node -e "import('./src/app.js').then(()=>{console.log('app import ok');process.exit(0)}).catch(e=>{console.error(e);process.exit(1)})"` → prints `app import ok` (routes mount without throwing).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/posVoice.instance.js server/src/routes/order.routes.js server/src/controllers/__tests__/posVoice.instance.test.js
git commit -m "feat(voice): POS voice routes + instance (translit)"
```

---

## Task 5: Fix the KDS `codemix → translit` bug

**Files:**
- Modify: `server/src/controllers/kdsVoice.instance.js:17`

**Interfaces:** none changed — behavior fix only.

- [ ] **Step 1: Make the change**

In `server/src/controllers/kdsVoice.instance.js` line 17, change `mode: 'codemix'` to `mode: 'translit'` and add a comment:
```js
  // translit (NOT codemix) — codemix returns native script the romanized grammar can't match (Phase A, 2026-07-16).
  const stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
```

- [ ] **Step 2: Verify nothing else references codemix mode**

Run: `cd server && grep -rn "codemix" src/ | grep -v "__tests__\|\.md"` → expect no remaining production references (only the sarvam.js comment history / tests, if any).

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/kdsVoice.instance.js
git commit -m "fix(voice): KDS STT codemix -> translit (native-script bug)"
```

---

## Task 6: Client pure logic — confirm words + add resolution

**Files:**
- Create: `client/src/pages/owner/voice/posVoiceLogic.js`
- Test: `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

**Interfaces:**
- Produces:
  - `isAffirmative(transcript): boolean` — haan/yes/confirm/theek/kar do/ok.
  - `isNegative(transcript): boolean` — nahi/no/cancel/ruko/mat/rehne do.
  - `resolveAddAction(menuItems, action): { kind:'add', item, qty } | { kind:'variant', item, qty } | { kind:'clarify', candidates } | { kind:'miss' }` — turns a server `add_line`/`clarify` action into a cart operation, finding the menu item by `itemId` and detecting `priceVariants`.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isAffirmative, isNegative, resolveAddAction } from '../posVoiceLogic.js';

const MENU = [
  { _id: 'm3', name: 'Masala Chai' },
  { _id: 'm4', name: 'Veg Pizza', priceVariants: [{ key: 'reg', label: 'Regular', price: 100 }] },
];

describe('confirm words', () => {
  it('affirmatives', () => { for (const t of ['haan', 'haan ji', 'yes', 'confirm', 'theek hai', 'kar do']) assert.equal(isAffirmative(t), true, t); });
  it('negatives', () => { for (const t of ['nahi', 'no', 'cancel', 'ruko', 'rehne do']) assert.equal(isNegative(t), true, t); });
  it('neither for an item phrase', () => { assert.equal(isAffirmative('do cutting'), false); assert.equal(isNegative('do cutting'), false); });
});

describe('resolveAddAction', () => {
  it('add_line without variants → add', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm3', qty: 2 });
    assert.equal(r.kind, 'add'); assert.equal(r.item._id, 'm3'); assert.equal(r.qty, 2);
  });
  it('add_line WITH variants → variant (needs a tap)', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm4', qty: 1 });
    assert.equal(r.kind, 'variant'); assert.equal(r.item._id, 'm4');
  });
  it('clarify → clarify with candidates', () => {
    const r = resolveAddAction(MENU, { action: 'clarify', reason: 'ambiguous_item', candidates: [{ itemId: 'm3', name: 'Masala Chai' }] });
    assert.equal(r.kind, 'clarify'); assert.equal(r.candidates.length, 1);
  });
  it('unknown itemId → miss', () => {
    assert.equal(resolveAddAction(MENU, { action: 'add_line', itemId: 'zzz', qty: 1 }).kind, 'miss');
  });
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run (vitest under nvm node 22 per repo note): `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

- [ ] **Step 3: Implement**

```js
// client/src/pages/owner/voice/posVoiceLogic.js
const AFFIRM = new Set(['haan', 'haan ji', 'ha', 'haanji', 'yes', 'ok', 'okay', 'confirm', 'confirm karo', 'theek', 'theek hai', 'sahi', 'kar do', 'karo', 'done']);
const NEGATE = new Set(['nahi', 'nahin', 'nai', 'no', 'cancel', 'cancel karo', 'ruko', 'ruk', 'mat', 'mat karo', 'rehne do', 'rahne do', 'galat']);

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const anyTokenIn = (text, set) => { const t = norm(text); if (set.has(t)) return true; return t.split(' ').some((w) => set.has(w)); };

export function isAffirmative(transcript) { return anyTokenIn(transcript, AFFIRM) && !isNegativeRaw(transcript); }
function isNegativeRaw(transcript) { return anyTokenIn(transcript, NEGATE); }
export function isNegative(transcript) { return isNegativeRaw(transcript); }

export function resolveAddAction(menuItems, action) {
  if (!action) return { kind: 'miss' };
  if (action.action === 'clarify') return { kind: 'clarify', candidates: action.candidates || [], reason: action.reason };
  if (action.action === 'add_line') {
    const item = (menuItems || []).find((m) => String(m._id) === String(action.itemId));
    if (!item) return { kind: 'miss' };
    const qty = action.qty || 1;
    if (item.priceVariants && item.priceVariants.length > 0) return { kind: 'variant', item, qty };
    return { kind: 'add', item, qty };
  }
  return { kind: 'miss' };
}
```
(`isAffirmative` excludes negatives so "nahi kar do" never reads as yes.)

- [ ] **Step 4: Run the test — expect PASS**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/voice/posVoiceLogic.js client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
git commit -m "feat(voice): POS voice client logic — confirm words + add resolution"
```

---

## Task 7: `useSlingPosVoice` hook (+ earcon)

**Files:**
- Create: `client/src/pages/owner/voice/earcon.js`
- Create: `client/src/pages/owner/voice/useSlingPosVoice.js`
- Test: `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

**Interfaces:**
- Consumes: `pcmToWav` (`../../kitchen/voice/pcmToWav.js`), `posVoiceLogic` is used by the PAGE not the hook.
- Produces: `useSlingPosVoice({ restaurantId, enabled, onAction, createVad?, postUtterance?, autoStart? })` → `{ voiceOn, muted, lastHeard, toggleMute, start }`. Calls `onAction({ action, transcript, kind, question })` per utterance. TTS-out is the PAGE's job (via `speakLine`), not the hook.

- [ ] **Step 1: Write the failing test** (injected deps; no real mic/network)

```js
// client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHook, act } from '@testing-library/react';       // already a client dev dep (used elsewhere)
import useSlingPosVoice from '../useSlingPosVoice.js';

test('an utterance posts WAV and fires onAction with the action + transcript', async () => {
  let speechEnd;
  const actions = [];
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const postUtterance = async () => ({ transcript: 'do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } });
  const { result } = renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: (a) => actions.push(a),
    createVad, postUtterance, playAudio: () => {}, autoStart: true,
  }));
  await act(async () => { await Promise.resolve(); });         // let autoStart create the VAD
  await act(async () => { await speechEnd(new Float32Array(1600)); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action.action, 'add_line');
  assert.equal(actions[0].transcript, 'do cutting');
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

- [ ] **Step 3: Implement the earcon**

```js
// client/src/pages/owner/voice/earcon.js
/** Short confirmation blip via WebAudio. No asset, no network. Safe to call anywhere. */
export function playEarcon(freq = 880, ms = 90) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine'; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + ms / 1000 + 0.02);
    osc.onended = () => ctx.close().catch(() => {});
  } catch { /* audio not available — silent */ }
}
```

- [ ] **Step 4: Implement the hook** (clone of `useKdsVoice`, action-forwarding)

```js
// client/src/pages/owner/voice/useSlingPosVoice.js
import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { pcmToWav } from '../../kitchen/voice/pcmToWav.js';

async function defaultCreateVad({ onSpeechEnd }) {
  const { MicVAD } = await import('@ricky0123/vad-web');
  const vad = await MicVAD.new({ onSpeechEnd });
  vad.start();
  return { start: () => vad.start(), pause: () => vad.pause(), destroy: () => vad.destroy() };
}
async function defaultPostUtterance(restaurantId, wavBlob) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/pos/voice/utterance`, wavBlob, {
    headers: { 'Content-Type': 'audio/wav' },
  });
  return data;
}
function defaultPlayAudio(audioBase64) {
  const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
  audio.play().catch(() => {});
}

export default function useSlingPosVoice({
  restaurantId, enabled, onAction,
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  playAudio = defaultPlayAudio,
  autoStart = false,
}) {
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const vadRef = useRef(null);
  const mutedRef = useRef(false);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    try {
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);
      if (res?.transcript) setLastHeard(res.transcript);
      if (res) onAction({ action: res.action, transcript: res.transcript, kind: res.kind, question: res.question });
    } catch (_) { /* drop this utterance, keep listening */ }
  }, [restaurantId, postUtterance, onAction, playAudio]);

  const start = useCallback(async () => {
    if (vadRef.current || !enabled) return;
    vadRef.current = await createVad({ onSpeechEnd });
    setVoiceOn(true);
  }, [enabled, createVad, onSpeechEnd]);

  useEffect(() => {
    if (autoStart && enabled) start();
    return () => { vadRef.current?.destroy?.(); vadRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabled]);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  return { voiceOn, muted, lastHeard, toggleMute, start };
}
```

- [ ] **Step 5: Run the test — expect PASS**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/voice/earcon.js client/src/pages/owner/voice/useSlingPosVoice.js client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js
git commit -m "feat(voice): useSlingPosVoice hook + earcon"
```

---

## Task 8: Wire voice into `QsrPosPage` (mic UI, dispatch, punch-confirm, corrections)

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx`

**Interfaces:**
- Consumes: `useSlingPosVoice` (Task 7), `resolveAddAction`/`isAffirmative`/`isNegative` (Task 6), `playEarcon` (Task 7), existing page handlers `addToCart(item, variantKey, variantLabel, price)`, `updateQty`, `placeOrder`, `setVariantModal`, `menuItems`, `cart`, `cartCount`, `hasPlanFeature`.

- [ ] **Step 1: Add imports** (top of `QsrPosPage.jsx`, with the other imports)

```jsx
import useSlingPosVoice from './voice/useSlingPosVoice.js';
import { resolveAddAction, isAffirmative, isNegative } from './voice/posVoiceLogic.js';
import { playEarcon } from './voice/earcon.js';
import { useSlingCoachStore } from '../../store/slingCoachStore.js';
import { speakLine } from '../../api/brain.js';
```

- [ ] **Step 2: Add voice state + the action dispatcher** (inside the component, after `updateQty`)

```jsx
const voiceEnabled = hasPlanFeature(restaurant, 'posVoice');
const awaitingPunchRef = useRef(false);

const speak = useCallback((text) => {
  // One Sling voice — reuse the floor bubble's speak path (POST /floor/voice/speak).
  speakLine(restaurantId, text)
    .then((data) => { if (data?.audioBase64) new Audio(`data:audio/wav;base64,${data.audioBase64}`).play().catch(() => {}); })
    .catch(() => {});
}, [restaurantId]);

const logCorrection = useCallback((transcript, itemPhrase, chosenItemId) => {
  axios.post(`/restaurants/${restaurantId}/pos/voice/correction`, { transcript, itemPhrase, chosenItemId }).catch(() => {});
}, [restaurantId]);

const handleVoiceAction = useCallback(({ action, transcript }) => {
  // While armed for punch confirmation, the next utterance is a yes/no, not a new command.
  if (awaitingPunchRef.current) {
    if (isAffirmative(transcript)) { awaitingPunchRef.current = false; placeOrder(); return; }
    if (isNegative(transcript)) { awaitingPunchRef.current = false; speak('Theek hai, cancel'); return; }
    return; // ignore ambiguous speech while armed
  }
  // The upsell loop: Sling suggested "chai bhi", the staff asked the customer, the customer
  // said haan. A "haan" with a PENDING bubble suggestion accepts THAT suggestion — no need to
  // re-name the item. (Naming a different item falls through to normal add_item below.)
  const coach = useSlingCoachStore.getState().coach;
  const addSuggestion = useSlingCoachStore.getState().addHandler;
  if (coach?.suggestions?.length && addSuggestion && isAffirmative(transcript)) {
    addSuggestion(coach.suggestions[0]);
    playEarcon();
    logCorrection(transcript, '', coach.suggestions[0].menuItemId);
    return;
  }
  if (!action) return;
  switch (action.action) {
    case 'add_line': {
      const r = resolveAddAction(menuItems, action);
      if (r.kind === 'add') { for (let i = 0; i < r.qty; i++) addToCart(r.item); playEarcon(); }
      else if (r.kind === 'variant') { setVariantModal(r.item); speak(`${r.item.name} — kaunsa size?`); }
      else if (r.kind === 'clarify') { speak(r.candidates.map((c) => c.name).join(' ya ') + '?'); }
      else { speak('Samajh nahi aaya, dubara bolein'); }
      break;
    }
    case 'clarify':
      speak((action.candidates || []).map((c) => c.name).join(' ya ') + '?');
      break;
    case 'speak_total':
      speak(`Total ${Math.round(cartTotal)} rupees`);
      break;
    case 'speak_order':
      speak(cart.length ? cart.map((c) => `${c.quantity} ${c.name}`).join(', ') : 'Order khaali hai');
      break;
    case 'punch':
      if (!cart.length) { speak('Cart khaali hai'); break; }
      awaitingPunchRef.current = true;
      speak(`${cartCount} items, punch karun? Haan ya nahi bolein`);
      break;
    default:
      break;
  }
}, [menuItems, cart, cartCount, cartTotal, addToCart, placeOrder, speak]);

const { voiceOn, muted, lastHeard, toggleMute } = useSlingPosVoice({
  restaurantId,
  enabled: !!voiceEnabled,
  onAction: handleVoiceAction,
  autoStart: false,
});
```
(Note: `placeOrder` must be defined above this block — it already is in the page. If lint flags the dep order, wrap `handleVoiceAction` after `placeOrder`'s declaration.)

- [ ] **Step 3: Add the mic button to the header** (inline SVG, no emoji). Near the `PageHeader`/tabs, gated on `voiceEnabled`:

```jsx
{voiceEnabled && (
  <button
    type="button"
    onClick={toggleMute}
    aria-label={muted ? 'Voice muted' : (voiceOn ? 'Voice listening' : 'Start voice')}
    aria-pressed={voiceOn && !muted}
    className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold border transition-colors ${voiceOn && !muted ? 'bg-green-50 border-green-300 text-green-700' : 'bg-white border-gray-300 text-gray-600'}`}
    style={{ minHeight: 44 }}
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
      <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
      <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v3" />
    </svg>
    {voiceOn && !muted ? (lastHeard || 'Sunn raha…') : 'Voice'}
  </button>
)}
```
Because `autoStart:false`, add a first-tap start: on the button's first click, call the hook's `start()` (expose it and call it if `!voiceOn`, else `toggleMute`). Adjust `onClick` to: `if (!voiceOn) start(); else toggleMute();` and include `start` in the destructure.

- [ ] **Step 4: Log corrections from the variant modal + chip taps.** In the existing variant-modal confirm (`addToCart(variantModal, v.key, v.label, v.price)` path), when the modal was opened by voice (track with a `voiceItemPhraseRef` set in `handleVoiceAction`'s `variant` branch), call `logCorrection(lastHeard, voiceItemPhraseRef.current, variantModal._id)` after adding. This closes the miss→correction loop for variant picks.

- [ ] **Step 5: Manual verification (no unit test for the page wiring — verify by boot + lint)**

Run: `cd client && npx eslint src/pages/owner/QsrPosPage.jsx src/pages/owner/voice/` → no new errors.
(Full `npm run build` may fail on this Mac's rollup arch per the toolchain note; rely on eslint + the unit tests. A real device smoke test happens in the pilot, below.)

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/QsrPosPage.jsx
git commit -m "feat(voice): wire Sling voice into Fast POS (add/qty/total/punch + confirm)"
```

---

## Live pilot (manual, after the tasks — Sip & Kush ONLY)

Not a code task. On Sip & Kush (the only non-live store), with `SARVAM_API_KEY` set and `posVoice` enabled on its plan: open Fast POS, tap Voice, and exercise "do cutting", "ek samosa", "total kitna", "punch karo" → "haan". Confirm the earcon fires, the cart updates, ambiguous items re-prompt, and punch requires the spoken confirm. Feed any misheard phrasings into `server/src/services/voice/harness/variants.json` and re-run the corpus test. **Never punch on any other live store.**

---

## Self-Review notes (done by the planner)

- **Spec coverage:** add/qty/total/punch (§2 B.1) → Tasks 6–8; Pro+ gating (§6) → Task 1; miss-logging seam (§7) → Tasks 2–4, 8; translit + KDS fix (§11) → Tasks 4–5. Covered.
- **Type consistency:** the server action descriptor (`{ action, itemId, qty, candidates, reason }`) is produced by `intentToAction` (unchanged from Phase A) and consumed by `resolveAddAction` (Task 6) with matching field names. The hook forwards `{ action, transcript }`; the page reads both.
- **Out of B.1 (correctly deferred):** settle/print/offer/cancel/notes (B.2); on-device wake word, alias promotion, LLM fallback (later).
- **Voice Q&A ("Sling, aaj kitni sale?") is a fast-follow, not B.1.** The controller already returns `kind:'question'` + `question` (the seam), and the hook forwards it — but wiring the reply into the floor bubble's brain-ask/SSE flow is its own slice. B.1's client ignores `kind:'question'` for now (no half-built ask path). The upsell **accept-suggestion** loop IS in B.1 (Task 8).
