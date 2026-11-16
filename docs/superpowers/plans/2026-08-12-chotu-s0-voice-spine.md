# Chotu S0 — Person-Centric Voice Spine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Chotu from a mic attached to a screen into an agent that addresses individual staff by name, speaks first, and manages open questions until answered or escalated.

**Architecture:** A staff member's phone registers a `StaffVoiceSession` and joins socket room `staff:${staffId}`. A pure `dialogMachine` decides when to ask, re-ask, and escalate; a persistence layer (`OpenQuestion`) and a scheduler drive it. A whisper service renders each line either as an on-device template id or server TTS audio and emits it to the person's room. The kitchen is the first consumer, deliberately thin.

**Tech Stack:** Node 22 ESM, Express, Mongoose, Socket.IO, `node:test` + `node:assert/strict`, existing `services/voice/*` engine, Python/PyTorch for the wake-training augmentation.

## Global Constraints

- **ES modules throughout the server** (`"type": "module"`) — use `import`/`export`, never `require`.
- **Server tests use `node:test`** (`import { describe, it } from 'node:test'` + `node:assert/strict`). Files importing `node:test` are picked up by `npm run test:node`; everything else goes to `test:vitest`. Put new server tests in `node:test` style.
- **Controllers use the injected-dependency factory pattern** — `export function makeXController({ dep1, dep2 })` returning handlers. Follow `kdsVoice.controller.js`. This is what makes them testable without a DB.
- **Every controller checks tenancy** — `String(req.user?.restaurantId) !== String(req.params.restaurantId)` → 403. Copy `assertTenant` from `kdsVoice.controller.js`.
- **New Restaurant schema fields MUST be declared** — Mongoose strict mode silently drops `$set` on undeclared paths. This exact bug cost a live debugging session on `flags.posVoiceWakeWord`.
- **New features ship OFF everywhere.** Gate on `flags.posVoiceSpine`, default `false`. Enable per store with a script, Sip & Kush first.
- **Never mutate `Ingredient.currentStock` directly** — always `updateIngredientStock` from `stockMutator.service.js`.
- **No emoji in UI** — inline `<svg>` only.
- **Timezone-aware date math** uses `dateRangeInTZ`.
- Run server tests from `server/`: `node --test <files>`.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/services/voice/dialog/dialogMachine.js` | **Pure** state machine: `(state, event, now) → { state, actions }`. No I/O. |
| `server/src/services/voice/dialog/dialogMachine.test.js` | Machine tests with a fake clock. |
| `server/src/models/OpenQuestion.js` | Persistence for an in-flight question. |
| `server/src/models/StaffVoiceSession.js` | Who is connected, on which device, with what status. |
| `server/src/services/voice/whisper.service.js` | Render a line (template id or TTS audio) and emit it to one person's room. |
| `server/src/services/voice/dialog/dialogRunner.js` | Impure driver: loads due questions, applies the machine, performs actions. |
| `server/src/services/voice/lines.js` | The template catalogue shared by server and app. |
| `server/src/sockets/voiceSession.socket.js` | `voice:register` / `voice:status` / disconnect → session lifecycle. |
| `server/src/controllers/voiceSession.controller.js` | REST: list sessions, set status. |
| `server/src/services/kitchen/kitchenConsumer.js` | The thin consumer: ticket → ask a chef → apply reply. |
| `tools/wakeword/gen_data.py` | Add band-limit augmentation. |

---

## Task 1: The dialog machine (pure)

The heart of S0. Everything else is plumbing around this. It is pure so the whole policy — three re-asks on widening gaps, escalate on the fourth, never write without a matching question — is testable with a fake clock and no sockets.

**Files:**
- Create: `server/src/services/voice/dialog/dialogMachine.js`
- Test: `server/src/services/voice/dialog/dialogMachine.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `createQuestion({ id, askedOf, about, expecting, escalateTo, firstAskAt, baseGapSec, replyWindowSec })` → `State`
  - `step(state, event, now)` → `{ state, actions }`
  - `nextGapSec(asksUsed, baseGapSec)` → `number`
  - `State` = `{ id, askedOf, about: { orderId, itemId }, expecting, phase: 'pending'|'asked'|'answered'|'escalated'|'cancelled', asksUsed, maxAsks, nextAskAt, escalateTo, baseGapSec, replyWindowSec, replyOpenUntil }`
  - `Event` = `{ type: 'ASK_DUE' } | { type: 'REPLY', from, intent, woken } | { type: 'CANCEL' } | { type: 'SESSION_LOST' }`
  - `Action` = `{ type: 'WHISPER', to, lineId, params }` | `{ type: 'ESCALATE', to, lineId, params }` | `{ type: 'WRITE', intent, about }` | `{ type: 'SCHEDULE', at }`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/dialog/dialogMachine.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createQuestion, step, nextGapSec } from './dialogMachine.js';

const T0 = 1_000_000;
const base = () => createQuestion({
  id: 'q1', askedOf: 'chef1', about: { orderId: 'o1', itemId: 'i1' },
  expecting: 'item_ready', escalateTo: 'head1', firstAskAt: T0, baseGapSec: 60,
});

describe('nextGapSec — gaps widen so asks spread across cook time', () => {
  for (const [asksUsed, expected] of [[1, 60], [2, 120], [3, 240]]) {
    it(`after ask ${asksUsed} waits ${expected}s`, () => {
      assert.equal(nextGapSec(asksUsed, 60), expected);
    });
  }
});

describe('asking', () => {
  it('first ASK_DUE whispers and schedules the next ask', () => {
    const { state, actions } = step(base(), { type: 'ASK_DUE' }, T0);
    assert.equal(state.phase, 'asked');
    assert.equal(state.asksUsed, 1);
    assert.equal(state.nextAskAt, T0 + 60_000);
    assert.deepEqual(actions.find((a) => a.type === 'WHISPER'), {
      type: 'WHISPER', to: 'chef1', lineId: 'ask_item_ready', params: { orderId: 'o1', itemId: 'i1' },
    });
  });

  it('escalates once 4 asks (1 + 3 re-asks) are spent, leaving status unknown', () => {
    let s = base();
    for (let i = 0; i < 4; i++) s = step(s, { type: 'ASK_DUE' }, T0 + i * 600_000).state;
    const { state, actions } = step(s, { type: 'ASK_DUE' }, T0 + 5_000_000);
    assert.equal(state.phase, 'escalated');
    assert.equal(actions.some((a) => a.type === 'ESCALATE' && a.to === 'head1'), true);
    assert.equal(actions.some((a) => a.type === 'WRITE'), false, 'never writes a status it was not told');
  });
});

describe('the reply window — answering a question Chotu just asked needs no wake word', () => {
  it('an un-woken reply inside the window is accepted', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: false }, T0 + 10_000);
    assert.equal(state.phase, 'answered', 'making him say "suno chotu" to answer would be absurd');
  });

  it('an un-woken reply AFTER the window closes is ignored', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const late = T0 + 91_000; // default window is 90s
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: false }, late);
    assert.equal(state.phase, 'asked');
    assert.equal(actions.some((a) => a.type === 'WRITE'), false, 'ambient talk must not write once the window shuts');
  });

  it('a WOKEN reply is accepted at any time, window or not', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 600_000);
    assert.equal(state.phase, 'answered');
  });

  it('each re-ask reopens the window', () => {
    let s = step(base(), { type: 'ASK_DUE' }, T0).state;
    s = step(s, { type: 'ASK_DUE' }, T0 + 200_000).state;
    assert.equal(s.replyOpenUntil, T0 + 200_000 + 90_000);
  });
});

describe('replies', () => {
  it('a reply from the asked person satisfies the question and writes', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 5_000);
    assert.equal(state.phase, 'answered');
    assert.deepEqual(actions.find((a) => a.type === 'WRITE'), {
      type: 'WRITE', intent: 'done', about: { orderId: 'o1', itemId: 'i1' },
    });
  });

  it('a reply from someone else does NOT satisfy it', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef2', intent: 'done', woken: true }, T0 + 5_000);
    assert.equal(state.phase, 'asked', 'still waiting on the person actually asked');
    assert.equal(actions.length, 0);
  });

  it('a reply to a question that was never asked writes nothing', () => {
    const { state, actions } = step(base(), { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0);
    assert.equal(state.phase, 'pending');
    assert.equal(actions.some((a) => a.type === 'WRITE'), false);
  });

  it('an answered question ignores further replies (idempotent)', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const answered = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 1).state;
    const { actions } = step(answered, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 2);
    assert.equal(actions.length, 0);
  });
});

describe('session loss', () => {
  it('losing the session escalates rather than hanging forever', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'SESSION_LOST' }, T0 + 10_000);
    assert.equal(state.phase, 'escalated');
    assert.equal(actions.some((a) => a.type === 'ESCALATE'), true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/dialog/dialogMachine.test.js`
Expected: FAIL — cannot find module `./dialogMachine.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/voice/dialog/dialogMachine.js
/**
 * Chotu's open-question policy, as a pure function.
 *
 * Chotu is the first thing in this codebase that SPEAKS FIRST, which means a
 * question can hang. The rules that keep that safe live here and nowhere else:
 * a reply only counts from the person actually asked, a status is only written
 * in response to a question we asked, and an unanswered question always ends at
 * a human rather than silently rotting.
 *
 * Pure on purpose: (state, event, now) -> { state, actions }. No sockets, no
 * clock of its own, no DB. The caller performs the actions.
 */

/** 1 initial ask + 3 re-asks. The 5th due tick escalates. */
export const MAX_ASKS = 4;

/**
 * Gaps double so the asks spread across the dish's remaining cook time instead
 * of landing inside one minute. At the 60s default: 60s, 120s, 240s.
 */
export function nextGapSec(asksUsed, baseGapSec) {
  return baseGapSec * Math.pow(2, Math.max(0, asksUsed - 1));
}

/**
 * How long after Chotu asks a question the answer may arrive WITHOUT a wake
 * word. The 2026-07-18 addendum used ~8s for a floor conversation; a chef with
 * his hands in a tandoor does not answer in eight seconds, so it is a
 * per-question parameter rather than a global constant.
 */
export const DEFAULT_REPLY_WINDOW_SEC = 90;

export function createQuestion({
  id, askedOf, about, expecting, escalateTo = null, firstAskAt, baseGapSec = 60,
  replyWindowSec = DEFAULT_REPLY_WINDOW_SEC,
}) {
  return {
    id,
    askedOf: String(askedOf),
    about,
    expecting,
    phase: 'pending',
    asksUsed: 0,
    maxAsks: MAX_ASKS,
    nextAskAt: firstAskAt,
    escalateTo: escalateTo ? String(escalateTo) : null,
    baseGapSec,
    replyWindowSec,
    replyOpenUntil: 0,
  };
}

const OPEN = new Set(['pending', 'asked']);

function escalate(state, lineId) {
  const actions = [];
  if (state.escalateTo) {
    actions.push({
      type: 'ESCALATE', to: state.escalateTo, lineId, params: { ...state.about },
    });
  }
  return { state: { ...state, phase: 'escalated' }, actions };
}

export function step(state, event, now) {
  if (!OPEN.has(state.phase)) return { state, actions: [] };

  switch (event.type) {
    case 'ASK_DUE': {
      if (state.asksUsed >= state.maxAsks) return escalate(state, 'escalate_no_answer');
      const asksUsed = state.asksUsed + 1;
      const nextAskAt = now + nextGapSec(asksUsed, state.baseGapSec) * 1000;
      // Asking opens (or reopens) the window in which an answer needs no wake word.
      const replyOpenUntil = now + state.replyWindowSec * 1000;
      return {
        state: { ...state, phase: 'asked', asksUsed, nextAskAt, replyOpenUntil },
        actions: [
          { type: 'WHISPER', to: state.askedOf, lineId: `ask_${state.expecting}`, params: { ...state.about } },
          { type: 'SCHEDULE', at: nextAskAt },
        ],
      };
    }

    case 'REPLY': {
      // Only the person we asked can answer, and only a question we actually
      // asked can be answered. Ambient "ho gaya" must never write.
      if (String(event.from) !== state.askedOf) return { state, actions: [] };
      if (state.phase !== 'asked') return { state, actions: [] };
      // Chotu just asked, so the addressee is unambiguous and no wake word is
      // needed — but only until the window shuts. After that, answering late is
      // an ordinary command and takes the wake word like any other.
      if (!event.woken && now > state.replyOpenUntil) return { state, actions: [] };
      return {
        state: { ...state, phase: 'answered' },
        actions: [{ type: 'WRITE', intent: event.intent, about: { ...state.about } }],
      };
    }

    case 'SESSION_LOST':
      return escalate(state, 'escalate_session_lost');

    case 'CANCEL':
      return { state: { ...state, phase: 'cancelled' }, actions: [] };

    default:
      return { state, actions: [] };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/dialog/dialogMachine.test.js`
Expected: PASS, 10 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/dialog/dialogMachine.js server/src/services/voice/dialog/dialogMachine.test.js
git commit -m "feat(voice): dialog machine — Chotu's open-question policy as a pure function"
```

---

## Task 2: Persistence — OpenQuestion and StaffVoiceSession

**Files:**
- Create: `server/src/models/OpenQuestion.js`
- Create: `server/src/models/StaffVoiceSession.js`
- Test: `server/src/models/__tests__/voiceSpineModels.test.js`

**Interfaces:**
- Consumes: `State` shape from Task 1.
- Produces: `OpenQuestion` (default export), `StaffVoiceSession` (default export), `SESSION_STATUSES = ['free','busy','break','away']`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/__tests__/voiceSpineModels.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import OpenQuestion from '../OpenQuestion.js';
import StaffVoiceSession, { SESSION_STATUSES } from '../StaffVoiceSession.js';

let mem;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

describe('OpenQuestion', () => {
  it('round-trips the machine state fields', async () => {
    const rid = new mongoose.Types.ObjectId();
    const q = await OpenQuestion.create({
      restaurantId: rid, askedOf: new mongoose.Types.ObjectId(),
      about: { orderId: new mongoose.Types.ObjectId() },
      expecting: 'item_ready', phase: 'asked', asksUsed: 1,
      nextAskAt: new Date(), baseGapSec: 60,
    });
    const found = await OpenQuestion.findById(q._id).lean();
    assert.equal(found.phase, 'asked');
    assert.equal(found.asksUsed, 1);
    assert.equal(found.baseGapSec, 60);
  });
});

describe('StaffVoiceSession', () => {
  it('defaults status to free and rejects an unknown status', async () => {
    const s = await StaffVoiceSession.create({
      restaurantId: new mongoose.Types.ObjectId(),
      staffId: new mongoose.Types.ObjectId(),
      deviceId: 'dev-1',
    });
    assert.equal(s.status, 'free');
    assert.equal(SESSION_STATUSES.includes('break'), true);
    await assert.rejects(
      StaffVoiceSession.create({
        restaurantId: new mongoose.Types.ObjectId(),
        staffId: new mongoose.Types.ObjectId(),
        deviceId: 'dev-2', status: 'dancing',
      }),
      /validation/i,
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/__tests__/voiceSpineModels.test.js`
Expected: FAIL — cannot find module `../OpenQuestion.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/models/OpenQuestion.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One question Chotu has put to one person and is still waiting on.
 *
 * Lives server-side so a dropped socket in a basement kitchen loses no state:
 * the phone reconnecting re-states the pending question rather than the thread
 * silently dying.
 */
const OpenQuestionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  askedOf: { type: Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
  about: {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    itemId: { type: Schema.Types.ObjectId },
  },
  expecting: { type: String, required: true },
  phase: {
    type: String,
    enum: ['pending', 'asked', 'answered', 'escalated', 'cancelled'],
    default: 'pending',
    index: true,
  },
  asksUsed: { type: Number, default: 0 },
  maxAsks: { type: Number, default: 4 },
  nextAskAt: { type: Date, required: true },
  escalateTo: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
  baseGapSec: { type: Number, default: 60 },
}, { timestamps: true });

// The runner's hot query: everything due, still open.
OpenQuestionSchema.index({ phase: 1, nextAskAt: 1 });
// Questions are operational, not history — drop them after a day.
OpenQuestionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export default mongoose.models.OpenQuestion || mongoose.model('OpenQuestion', OpenQuestionSchema);
```

```js
// server/src/models/StaffVoiceSession.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SESSION_STATUSES = ['free', 'busy', 'break', 'away'];

/**
 * One person, on their own phone, wearing an earpiece — the unit Chotu speaks
 * to. Presence is the socket; declared status lives here so it survives a
 * reconnect and is visible to other workers in cluster mode.
 */
const StaffVoiceSessionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  deviceId: { type: String, required: true },
  status: { type: String, enum: SESSION_STATUSES, default: 'free' },
  stationName: { type: String, default: null },
  lastHeardAt: { type: Date, default: null },
  connectedAt: { type: Date, default: Date.now },
  disconnectedAt: { type: Date, default: null },
}, { timestamps: true });

// One live session per staff member per device.
StaffVoiceSessionSchema.index({ staffId: 1, deviceId: 1 }, { unique: true });

export default mongoose.models.StaffVoiceSession
  || mongoose.model('StaffVoiceSession', StaffVoiceSessionSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/__tests__/voiceSpineModels.test.js`
Expected: PASS, 2 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/OpenQuestion.js server/src/models/StaffVoiceSession.js server/src/models/__tests__/voiceSpineModels.test.js
git commit -m "feat(voice): OpenQuestion + StaffVoiceSession — the spine's two new records"
```

---

## Task 3: The line catalogue

Splitting lines into on-device templates vs server TTS is the cost lever: the kitchen loop asks "ready hai kya?" several times per dish, and paying Bulbul for each would dwarf today's whole bill.

**Files:**
- Create: `server/src/services/voice/lines.js`
- Test: `server/src/services/voice/__tests__/lines.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `LINES` (map of `lineId → { device: boolean, text(params) }`), `renderLine(lineId, params)` → `{ mode: 'device', lineId, params } | { mode: 'tts', text }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/__tests__/lines.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderLine, LINES } from '../lines.js';

describe('renderLine', () => {
  it('fixed phrases render on-device (free, instant, offline-safe)', () => {
    const out = renderLine('ask_item_ready', { itemName: 'Naan' });
    assert.equal(out.mode, 'device');
    assert.equal(out.lineId, 'ask_item_ready');
  });

  it('lines carrying real content go to server TTS', () => {
    const out = renderLine('delay_notice', { itemName: 'Naan', minutes: 5 });
    assert.equal(out.mode, 'tts');
    assert.match(out.text, /Naan/);
    assert.match(out.text, /5/);
  });

  it('an unknown line id throws rather than whispering nothing', () => {
    assert.throws(() => renderLine('nope', {}), /unknown line/i);
  });

  it('every device line is parameter-free in its text so the app can pre-render it', () => {
    for (const [id, def] of Object.entries(LINES)) {
      if (!def.device) continue;
      assert.equal(typeof def.text({}), 'string', `${id} must render with no params`);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/lines.test.js`
Expected: FAIL — cannot find module `../lines.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/voice/lines.js
/**
 * Everything Chotu can say, split by where it is rendered.
 *
 * `device: true` lines are fixed phrases rendered ONCE with Bulbul and bundled
 * with the app: free at the point of use, instant, and they still work when the
 * kitchen wifi drops. Bundled Bulbul rather than the device's own TTS engine on
 * purpose — the cost is identical but system TTS is a different, more robotic
 * voice on exactly the lines staff hear most, and "no quality regression" is a
 * first-class requirement (2026-07-18 spec).
 *
 * Only lines carrying real content (item names, totals, delays) cost a live TTS
 * call. The kitchen loop asks the same handful of questions all service, so this
 * split is the difference between affordable and not.
 */
export const LINES = {
  ask_item_ready:      { device: true,  text: () => 'Ready hai kya?' },
  ask_ack_start:       { device: true,  text: () => 'Shuru karo.' },
  ack_ok:              { device: true,  text: () => 'Theek hai.' },
  ack_not_understood:  { device: true,  text: () => 'Samajh nahi aaya.' },
  escalate_no_answer:  { device: true,  text: () => 'Jawab nahi mila.' },
  escalate_session_lost:{ device: true, text: () => 'Connection chala gaya.' },

  new_ticket:   { device: false, text: (p) => `${p.itemName} banao, table ${p.tableNumber}.` },
  delay_notice: { device: false, text: (p) => `${p.itemName} ${p.minutes} minute late hai.` },
  order_ready:  { device: false, text: (p) => `Table ${p.tableNumber} ka ${p.itemName} ready hai.` },
  eta_answer:   { device: false, text: (p) => `${p.itemName} ${p.minutes} minute mein.` },
};

export function renderLine(lineId, params = {}) {
  const def = LINES[lineId];
  if (!def) throw new Error(`unknown line: ${lineId}`);
  if (def.device) return { mode: 'device', lineId, params };
  return { mode: 'tts', text: def.text(params) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/__tests__/lines.test.js`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/lines.js server/src/services/voice/__tests__/lines.test.js
git commit -m "feat(voice): line catalogue — device templates vs server TTS"
```

---

## Task 4: TTS provider seam

`providers/piper.js` is a complete self-hosted provider that is never selected, because `tts.instance.js` hardcodes Sarvam. Making it selectable is what lets a self-hosted voice replace Bulbul later by config alone.

**Files:**
- Modify: `server/src/services/voice/tts.instance.js`
- Test: `server/src/services/voice/__tests__/ttsProviderSelect.test.js`

**Interfaces:**
- Consumes: `createSarvamTtsProvider`, `createPiperProvider`.
- Produces: `selectTtsProvider(env)` → `{ name, create }`; existing `getTts()` / `synthesizeCached(text)` unchanged for callers.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/__tests__/ttsProviderSelect.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { selectTtsProvider } from '../tts.instance.js';

describe('selectTtsProvider', () => {
  it('defaults to sarvam so today behaviour is unchanged', () => {
    assert.equal(selectTtsProvider({ SARVAM_API_KEY: 'k' }).name, 'sarvam');
  });

  it('uses piper when VOICE_TTS_PROVIDER says so', () => {
    assert.equal(selectTtsProvider({ VOICE_TTS_PROVIDER: 'piper', PIPER_VOICE: '/v.onnx' }).name, 'piper');
  });

  it('rejects an unknown provider name loudly rather than falling back silently', () => {
    assert.throws(() => selectTtsProvider({ VOICE_TTS_PROVIDER: 'robot' }), /unknown TTS provider/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/ttsProviderSelect.test.js`
Expected: FAIL — `selectTtsProvider` is not exported

- [ ] **Step 3: Write minimal implementation**

Add to `server/src/services/voice/tts.instance.js`, above `getTts`, and change `getTts` to use it:

```js
import { createPiperProvider } from './providers/piper.js';

/**
 * Which voice Chotu speaks in. Sarvam (Bulbul) is the default; piper is
 * self-hosted and is the seam a cloned voice will drop into — at that point
 * this becomes a config change, not a code change.
 */
export function selectTtsProvider(env = process.env) {
  const name = (env.VOICE_TTS_PROVIDER || 'sarvam').toLowerCase();
  if (name === 'sarvam') return { name, create: () => createSarvamTtsProvider() };
  if (name === 'piper') return { name, create: () => createPiperProvider() };
  throw new Error(`unknown TTS provider: ${name}`);
}
```

Then in `getTts()`, replace `_tts = createSarvamTtsProvider();` with:

```js
    const { name, create } = selectTtsProvider();
    _tts = create();
    console.log(`[sling-voice] TTS provider: ${name}`);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/__tests__/ttsProviderSelect.test.js`
Expected: PASS, 3 tests

Also confirm nothing regressed: `node --test src/services/voice/__tests__/*.test.js` → all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/tts.instance.js server/src/services/voice/__tests__/ttsProviderSelect.test.js
git commit -m "feat(voice): selectable TTS provider — piper is now reachable by config"
```

---

## Task 5: Whisper service — priority and deferral

The failure most likely to get an earpiece pulled out is Chotu talking over a captain mid-sentence with a guest. Routine lines defer while that person is speaking; urgent ones interrupt.

**Files:**
- Create: `server/src/services/voice/whisper.service.js`
- Test: `server/src/services/voice/__tests__/whisper.service.test.js`

**Interfaces:**
- Consumes: `renderLine` (Task 3), `synthesizeCached` (Task 4).
- Produces: `createWhisperService({ io, synthesize, now })` → `{ whisper({ staffId, lineId, params, priority }), flushDeferred(staffId), markSpeaking(staffId, forMs) }`. `priority` is `'routine' | 'urgent'`, default `'routine'`. `whisper` resolves to `{ deferred: boolean }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/__tests__/whisper.service.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWhisperService } from '../whisper.service.js';

function fakeIo() {
  const sent = [];
  return { sent, to: (room) => ({ emit: (ev, payload) => sent.push({ room, ev, payload }) }) };
}
const synthesize = async () => 'BASE64AUDIO';

describe('whisper service', () => {
  it('emits a device-template line to that one person\'s room', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ restaurantId: 'r1', staffId: 's1', lineId: 'ask_item_ready', params: {} });
    assert.equal(io.sent.length, 1);
    assert.equal(io.sent[0].room, 'staff:s1');
    assert.equal(io.sent[0].ev, 'voice:whisper');
    assert.equal(io.sent[0].payload.mode, 'device');
  });

  it('attaches synthesized audio for content-carrying lines', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ restaurantId: 'r1', staffId: 's1', lineId: 'delay_notice', params: { itemName: 'Naan', minutes: 5 } });
    assert.equal(io.sent[0].payload.mode, 'tts');
    assert.equal(io.sent[0].payload.audio, 'BASE64AUDIO');
  });

  it('defers a routine line while that person is speaking', async () => {
    const io = fakeIo();
    let t = 0;
    const w = createWhisperService({ io, synthesize, now: () => t });
    w.markSpeaking('s1', 5_000);
    await w.whisper({ restaurantId: 'r1', staffId: 's1', lineId: 'ask_item_ready', params: {}, priority: 'routine' });
    assert.equal(io.sent.length, 0, 'must not talk over them');

    t = 6_000;
    await w.flushDeferred('s1');
    assert.equal(io.sent.length, 1, 'deferred lines queue, they do not vanish');
  });

  it('an urgent line interrupts anyway', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    w.markSpeaking('s1', 5_000);
    await w.whisper({ restaurantId: 'r1', staffId: 's1', lineId: 'order_ready', params: { itemName: 'Naan', tableNumber: 4 }, priority: 'urgent' });
    assert.equal(io.sent.length, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/whisper.service.test.js`
Expected: FAIL — cannot find module `../whisper.service.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/voice/whisper.service.js
import { renderLine } from './lines.js';

/**
 * Speaks one line into one person's ear.
 *
 * The deferral rule exists because the fastest way to lose this product is for
 * Chotu to talk over a captain mid-sentence with a guest. Routine lines wait
 * until they stop speaking; only genuinely urgent ones (order ready, guest
 * waiting) interrupt. Deferred lines queue — they never silently vanish.
 */
export function createWhisperService({ io, synthesize, now = () => Date.now() }) {
  const speakingUntil = new Map(); // staffId -> epoch ms
  const deferred = new Map();      // staffId -> queued payloads

  function isSpeaking(staffId) {
    return (speakingUntil.get(String(staffId)) || 0) > now();
  }

  function markSpeaking(staffId, forMs) {
    speakingUntil.set(String(staffId), now() + forMs);
  }

  async function build(lineId, params) {
    const rendered = renderLine(lineId, params);
    if (rendered.mode === 'device') return { mode: 'device', lineId, params };
    const audio = await synthesize(rendered.text);
    return { mode: 'tts', text: rendered.text, audio };
  }

  function emit(staffId, payload) {
    io.to(`staff:${staffId}`).emit('voice:whisper', payload);
  }

  async function whisper({ staffId, lineId, params = {}, priority = 'routine' }) {
    const payload = await build(lineId, params);
    if (priority !== 'urgent' && isSpeaking(staffId)) {
      const q = deferred.get(String(staffId)) || [];
      q.push(payload);
      deferred.set(String(staffId), q);
      return { deferred: true };
    }
    emit(staffId, payload);
    return { deferred: false };
  }

  async function flushDeferred(staffId) {
    const key = String(staffId);
    if (isSpeaking(key)) return 0;
    const q = deferred.get(key) || [];
    deferred.delete(key);
    for (const payload of q) emit(key, payload);
    return q.length;
  }

  return { whisper, flushDeferred, markSpeaking };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/__tests__/whisper.service.test.js`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/whisper.service.js server/src/services/voice/__tests__/whisper.service.test.js
git commit -m "feat(voice): directed whisper with priority and deferral"
```

---

## Task 6: Schema additions — flag, station chefs, enrollment channel

Mongoose strict mode silently drops writes to undeclared paths. This exact bug already cost a live debugging session on `flags.posVoiceWakeWord`, so every new path is declared here before anything writes to it.

**Files:**
- Modify: `server/src/models/Restaurant.js` (flags block at ~line 695; stations block at ~line 183; `voiceEnrollments` at ~line 733)
- Test: `server/src/models/__tests__/voiceSpineSchema.test.js`

**Interfaces:**
- Produces: `flags.posVoiceSpine` (Boolean, default false); `settings.kitchen.stations[].staffIds` (`[ObjectId]`); `voiceEnrollments[].channel` (String).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/__tests__/voiceSpineSchema.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../Restaurant.js';

let mem;
before(async () => { mem = await MongoMemoryServer.create(); await mongoose.connect(mem.getUri()); });
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('voice spine schema', () => {
  it('posVoiceSpine defaults false and persists when set', async () => {
    const r = await Restaurant.create({ name: 'T1' });
    assert.equal(r.flags.posVoiceSpine, false);
    r.flags.posVoiceSpine = true;
    await r.save();
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceSpine, true);
  });

  it('a station carries named chefs, not just a count', async () => {
    const chef = new mongoose.Types.ObjectId();
    const r = await Restaurant.create({
      name: 'T2',
      settings: { kitchen: { stations: [{ name: 'Tandoor', staffIds: [chef] }] } },
    });
    const found = await Restaurant.findById(r._id).lean();
    assert.equal(String(found.settings.kitchen.stations[0].staffIds[0]), String(chef));
  });

  it('an enrollment records the channel it was captured on', async () => {
    const r = await Restaurant.create({
      name: 'T3',
      voiceEnrollments: [{ label: 'Ramesh headset', vector: [0.1, 0.2], dim: 2, channel: 'sco16k' }],
    });
    assert.equal((await Restaurant.findById(r._id).lean()).voiceEnrollments[0].channel, 'sco16k');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/__tests__/voiceSpineSchema.test.js`
Expected: FAIL — `flags.posVoiceSpine` undefined, `staffIds` and `channel` dropped by strict mode

- [ ] **Step 3: Write minimal implementation**

In `server/src/models/Restaurant.js`, inside the `flags` block:

```js
      /**
       * Chotu's person-centric voice spine (S0): per-staff voice sessions,
       * directed whisper, the dialog manager. OFF everywhere — a store without
       * this behaves exactly as it does today.
       */
      posVoiceSpine: { type: Boolean, default: false },
```

Inside the `stations` sub-schema, after `chefCount`:

```js
            /**
             * The chefs actually on this station. `chefCount` is a capacity
             * number for ETA maths; this is identity — it is what lets Chotu
             * whisper a tandoor ticket to Ramesh rather than to a screen.
             */
            staffIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Staff' }], default: [] },
```

Inside the `voiceEnrollments` sub-document:

```js
      /**
       * Which audio channel this voiceprint was captured on. Speaker verification
       * fails on MISMATCH, not on bandwidth: a print taken on a clean 16 kHz phone
       * mic will false-reject when verified over an 8 kHz Bluetooth SCO link. Storing
       * the channel lets one person hold a print per headset and be matched against
       * the right one.
       */
      channel: { type: String, default: 'unknown' },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/__tests__/voiceSpineSchema.test.js`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/__tests__/voiceSpineSchema.test.js
git commit -m "feat(voice): declare spine schema — flag, station chefs, enrollment channel"
```

---

## Task 7: Socket session lifecycle

**Files:**
- Create: `server/src/sockets/voiceSession.socket.js`
- Modify: `server/src/sockets/order.socket.js` (call the attach helper inside the authenticated staff handler, after `socket.join(\`restaurant:${rid}\`)` at ~line 118)
- Test: `server/src/sockets/__tests__/voiceSession.socket.test.js`

**Interfaces:**
- Consumes: `StaffVoiceSession` (Task 2).
- Produces: `attachVoiceSession(socket, { staffId, restaurantId, sessions })` where `sessions` is an injectable store `{ upsert, setStatus, markDisconnected }`. Socket events in: `voice:register` `{ deviceId, stationName }`, `voice:status` `{ status }`, `voice:speaking` `{ forMs }`. Room joined: `staff:${staffId}`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/sockets/__tests__/voiceSession.socket.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachVoiceSession } from '../voiceSession.socket.js';

function fakeSocket() {
  const handlers = new Map();
  return {
    joined: [],
    join(room) { this.joined.push(room); },
    on(ev, fn) { handlers.set(ev, fn); },
    fire(ev, payload) { return handlers.get(ev)?.(payload); },
    has(ev) { return handlers.has(ev); },
  };
}
function fakeStore() {
  return { calls: [], async upsert(a) { this.calls.push(['upsert', a]); },
    async setStatus(a) { this.calls.push(['setStatus', a]); },
    async markDisconnected(a) { this.calls.push(['markDisconnected', a]); } };
}

describe('attachVoiceSession', () => {
  it('registering joins that person\'s own room and records the session', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:register', { deviceId: 'dev1', stationName: 'Tandoor' });
    assert.equal(socket.joined.includes('staff:s1'), true);
    assert.equal(sessions.calls[0][0], 'upsert');
    assert.equal(sessions.calls[0][1].deviceId, 'dev1');
  });

  it('a status change is recorded', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:status', { status: 'break' });
    assert.deepEqual(sessions.calls.at(-1), ['setStatus', { restaurantId: 'r1', staffId: 's1', status: 'break' }]);
  });

  it('an invalid status is ignored rather than stored', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:status', { status: 'dancing' });
    assert.equal(sessions.calls.length, 0);
  });

  it('disconnect marks the session gone', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('disconnect');
    assert.equal(sessions.calls.at(-1)[0], 'markDisconnected');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/sockets/__tests__/voiceSession.socket.test.js`
Expected: FAIL — cannot find module `../voiceSession.socket.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/sockets/voiceSession.socket.js
import { SESSION_STATUSES } from '../models/StaffVoiceSession.js';

/**
 * Turns an authenticated staff socket into an addressable voice session.
 *
 * `staff:${staffId}` is the address Chotu whispers to — the unit is a PERSON,
 * not a browser tab, which is the whole point of the spine.
 */
export function attachVoiceSession(socket, { staffId, restaurantId, sessions }) {
  socket.on('voice:register', async ({ deviceId, stationName = null } = {}) => {
    if (!deviceId) return;
    socket.join(`staff:${staffId}`);
    await sessions.upsert({ restaurantId, staffId, deviceId, stationName });
  });

  socket.on('voice:status', async ({ status } = {}) => {
    if (!SESSION_STATUSES.includes(status)) return;
    await sessions.setStatus({ restaurantId, staffId, status });
  });

  socket.on('disconnect', async () => {
    await sessions.markDisconnected({ restaurantId, staffId });
  });
}
```

Then in `order.socket.js`, inside the authenticated staff branch after the `restaurant:${rid}` join:

```js
      attachVoiceSession(socket, {
        staffId: decoded.id,
        restaurantId: rid,
        sessions: voiceSessionStore,
      });
```

with `import { attachVoiceSession } from './voiceSession.socket.js';` at the top, and a `voiceSessionStore` built on `StaffVoiceSession` (`upsert` = `findOneAndUpdate({staffId,deviceId},{...,disconnectedAt:null},{upsert:true})`, `setStatus` = `updateMany({staffId},{status})`, `markDisconnected` = `updateMany({staffId},{disconnectedAt:new Date(),status:'away'})`).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/sockets/__tests__/voiceSession.socket.test.js`
Expected: PASS, 4 tests

Regression check: `node --test src/sockets/*.test.js` → all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/voiceSession.socket.js server/src/sockets/order.socket.js server/src/sockets/__tests__/voiceSession.socket.test.js
git commit -m "feat(voice): staff voice sessions over sockets — a person is now addressable"
```

---

## Task 8: The dialog runner

The impure driver that ties Tasks 1, 2 and 5 together: load due questions, apply the machine, perform the actions.

**Files:**
- Create: `server/src/services/voice/dialog/dialogRunner.js`
- Test: `server/src/services/voice/dialog/dialogRunner.test.js`

**Interfaces:**
- Consumes: `step`, `createQuestion` (Task 1); whisper service (Task 5).
- Produces: `createDialogRunner({ store, whisperer, applyWrite, now })` → `{ ask(params), onReply({ from, intent, woken }), tick() }`. `store` is `{ findDue(now), findOpenFor(staffId), save(state), create(state) }`. `woken` says whether the utterance carried a wake word; the machine uses it to enforce the reply window.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/dialog/dialogRunner.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDialogRunner } from './dialogRunner.js';
import { createQuestion } from './dialogMachine.js';

const T0 = 1_000_000;

function harness({ questions = [] } = {}) {
  const saved = [];
  const whispers = [];
  const writes = [];
  const store = {
    async findDue() { return questions.filter((q) => q.phase !== 'answered'); },
    async findOpenFor(staffId) { return questions.find((q) => q.askedOf === String(staffId) && q.phase === 'asked') || null; },
    async save(s) { saved.push(s); const i = questions.findIndex((q) => q.id === s.id); if (i >= 0) questions[i] = s; },
    async create(s) { questions.push(s); return s; },
  };
  const whisperer = { whisper: async (a) => { whispers.push(a); } };
  const applyWrite = async (a) => { writes.push(a); };
  return { runner: createDialogRunner({ store, whisperer, applyWrite, now: () => T0 }), saved, whispers, writes, questions };
}

describe('dialog runner', () => {
  it('a due question whispers to the person asked', async () => {
    const q = createQuestion({ id: 'q1', askedOf: 's1', about: { orderId: 'o1' }, expecting: 'item_ready', escalateTo: 'h1', firstAskAt: T0 });
    const h = harness({ questions: [q] });
    await h.runner.tick();
    assert.equal(h.whispers.length, 1);
    assert.equal(h.whispers[0].staffId, 's1');
    assert.equal(h.whispers[0].lineId, 'ask_item_ready');
  });

  it('a reply from the asked person applies the write', async () => {
    const q = {
      ...createQuestion({ id: 'q1', askedOf: 's1', about: { orderId: 'o1' }, expecting: 'item_ready', firstAskAt: T0 }),
      phase: 'asked', asksUsed: 1, replyOpenUntil: T0 + 90_000,
    };
    const h = harness({ questions: [q] });
    await h.runner.onReply({ from: 's1', intent: 'done', woken: false });
    assert.equal(h.writes.length, 1);
    assert.deepEqual(h.writes[0].about, { orderId: 'o1' });
  });

  it('a reply with no open question writes nothing', async () => {
    const h = harness({ questions: [] });
    await h.runner.onReply({ from: 's1', intent: 'done', woken: true });
    assert.equal(h.writes.length, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/dialog/dialogRunner.test.js`
Expected: FAIL — cannot find module `./dialogRunner.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/voice/dialog/dialogRunner.js
import { step, createQuestion } from './dialogMachine.js';

/**
 * The impure half of the dialog: loads due questions, runs the pure machine,
 * and performs whatever it says to do. All policy lives in dialogMachine.js —
 * if you are tempted to add an `if` about WHEN to re-ask here, it belongs there.
 */
export function createDialogRunner({ store, whisperer, applyWrite, now = () => Date.now() }) {
  async function perform(actions) {
    for (const a of actions) {
      if (a.type === 'WHISPER') {
        await whisperer.whisper({ staffId: a.to, lineId: a.lineId, params: a.params, priority: 'routine' });
      } else if (a.type === 'ESCALATE') {
        await whisperer.whisper({ staffId: a.to, lineId: a.lineId, params: a.params, priority: 'urgent' });
      } else if (a.type === 'WRITE') {
        await applyWrite(a);
      }
    }
  }

  async function ask(params) {
    // restaurantId is not part of the machine's state (the machine is tenant-blind)
    // but OpenQuestion requires it, so it rides alongside.
    const q = {
      ...createQuestion({ ...params, firstAskAt: params.firstAskAt ?? now() }),
      restaurantId: params.restaurantId,
    };
    await store.create(q);
    return q;
  }

  async function tick() {
    const due = await store.findDue(now());
    for (const q of due) {
      const { state, actions } = step(q, { type: 'ASK_DUE' }, now());
      await store.save(state);
      await perform(actions);
    }
  }

  async function onReply({ from, intent, woken = false }) {
    const q = await store.findOpenFor(from);
    if (!q) return null; // ambient speech with no open question never writes
    const { state, actions } = step(q, { type: 'REPLY', from, intent, woken }, now());
    await store.save(state);
    await perform(actions);
    return state;
  }

  return { ask, tick, onReply };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/dialog/dialogRunner.test.js`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/dialog/dialogRunner.js server/src/services/voice/dialog/dialogRunner.test.js
git commit -m "feat(voice): dialog runner — drives the machine against sessions and whispers"
```

---

## Task 9: The thin kitchen consumer

One station, one question, one status write, one escalation — enough to prove the whole loop end to end without pulling in S3's rostering.

**Files:**
- Create: `server/src/services/kitchen/kitchenConsumer.js`
- Test: `server/src/services/kitchen/__tests__/kitchenConsumer.test.js`

**Interfaces:**
- Consumes: dialog runner (Task 8).
- Produces: `createKitchenConsumer({ runner, findStationChefs, findSessionStatus, predictRemainingSec, now })` → `{ onTicket({ restaurantId, orderId, itemId, stationName, headChefId }), pickChef(restaurantId, stationName) }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/kitchenConsumer.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createKitchenConsumer } from '../kitchenConsumer.js';

function harness({ chefs = ['c1', 'c2'], statuses = { c1: 'free', c2: 'busy' } } = {}) {
  const asked = [];
  const runner = { ask: async (p) => { asked.push(p); return p; } };
  const consumer = createKitchenConsumer({
    runner,
    findStationChefs: async () => chefs,
    findSessionStatus: async (id) => statuses[id] || 'away',
    predictRemainingSec: async () => 600,
  });
  return { consumer, asked };
}

describe('kitchen consumer', () => {
  it('asks the free chef on the station, not a busy one', async () => {
    const h = harness();
    await h.consumer.onTicket({ restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1' });
    assert.equal(h.asked.length, 1);
    assert.equal(h.asked[0].askedOf, 'c1');
    assert.equal(h.asked[0].escalateTo, 'h1');
  });

  it('schedules the first ask for when the dish should be ready, not immediately', async () => {
    const h = harness();
    const before = Date.now();
    await h.consumer.onTicket({ restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1' });
    assert.ok(h.asked[0].firstAskAt >= before + 600_000, 'must not nag before the food could plausibly be done');
  });

  it('with nobody free it escalates to the head chef rather than asking a chef on break', async () => {
    const h = harness({ statuses: { c1: 'break', c2: 'away' } });
    await h.consumer.onTicket({ restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1' });
    assert.equal(h.asked[0].askedOf, 'h1');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/kitchenConsumer.test.js`
Expected: FAIL — cannot find module `../kitchenConsumer.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/kitchenConsumer.js
/**
 * The first consumer of the dialog spine, deliberately thin.
 *
 * A ticket lands, we pick a chef who is actually free on that station, and we
 * ask them once the dish could plausibly BE ready — asking at punch time would
 * just teach them to ignore Chotu. Full station rostering and load-aware
 * routing are S3; this is only enough to prove the loop.
 */
export function createKitchenConsumer({
  runner, findStationChefs, findSessionStatus, predictRemainingSec, now = () => Date.now(),
}) {
  async function pickChef(restaurantId, stationName) {
    const chefs = await findStationChefs(restaurantId, stationName);
    for (const id of chefs) {
      if ((await findSessionStatus(id)) === 'free') return id;
    }
    return null;
  }

  async function onTicket({ restaurantId, orderId, itemId, stationName, headChefId }) {
    const chef = await pickChef(restaurantId, stationName);
    const remainingSec = await predictRemainingSec({ restaurantId, orderId, itemId });
    return runner.ask({
      id: `${orderId}:${itemId}`,
      restaurantId,
      askedOf: chef || headChefId,
      about: { orderId, itemId },
      expecting: 'item_ready',
      escalateTo: headChefId,
      firstAskAt: now() + remainingSec * 1000,
    });
  }

  return { onTicket, pickChef };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/kitchenConsumer.test.js`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/kitchenConsumer.js server/src/services/kitchen/__tests__/kitchenConsumer.test.js
git commit -m "feat(voice): thin kitchen consumer — ticket to the right chef's ear"
```

---

## Task 10: Availability by voice

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Test: `server/src/services/voice/__tests__/availabilityGrammar.test.js`

**Interfaces:**
- Consumes: existing `matchCommand`.
- Produces: `parseAvailability(transcript)` → `{ status: 'break' | 'free' } | null`; `effectiveStatus(declared, openQuestionCount)` → `'free' | 'busy' | 'break' | 'away'`.

The spec has two halves here: breaks are **declared** by voice, busy is **derived**. `effectiveStatus` is the derived half — a chef with questions in flight is busy without anyone saying so.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/__tests__/availabilityGrammar.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAvailability, effectiveStatus } from '../commandGrammar.js';

describe('parseAvailability', () => {
  const cases = [
    ['break pe ja raha hoon', 'break'],
    ['break le raha hoon', 'break'],
    ['chai peene ja raha hoon', 'break'],
    ['wapas aa gaya', 'free'],
    ['wapas aagaya', 'free'],
    ['main free hoon', 'free'],
  ];
  for (const [text, status] of cases) {
    it(`"${text}" -> ${status}`, () => {
      assert.equal(parseAvailability(text)?.status, status);
    });
  }

  it('ordinary kitchen talk is not a status change', () => {
    assert.equal(parseAvailability('do naan bana do'), null);
    assert.equal(parseAvailability('ho gaya'), null);
  });
});

describe('effectiveStatus — busy is derived, break is declared', () => {
  it('a declared break wins over having work in flight', () => {
    assert.equal(effectiveStatus('break', 3), 'break');
  });
  it('away wins too — a disconnected phone is not assignable', () => {
    assert.equal(effectiveStatus('away', 3), 'away');
  });
  it('free with questions in flight is busy without anyone saying so', () => {
    assert.equal(effectiveStatus('free', 1), 'busy');
  });
  it('free with nothing in flight stays free', () => {
    assert.equal(effectiveStatus('free', 0), 'free');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/availabilityGrammar.test.js`
Expected: FAIL — `parseAvailability` is not exported

- [ ] **Step 3: Write minimal implementation**

Append to `server/src/services/voice/commandGrammar.js`:

```js
const BREAK_RE = /\b(break|chai|khana|lunch)\b.*\b(ja|le|pe|peene)\b|\bbreak\b/i;
const BACK_RE = /\b(wapas|wapis)\s*(aa\s*)?gaya\b|\bmain\s+free\s+hoon\b|\bfree\s+hoon\b/i;

/**
 * Staff declare their own breaks — in a hot kitchen nobody walks to a screen to
 * tick a box. Busy is derived from tickets in progress; only break/back are
 * spoken, so this stays deliberately narrow to avoid swallowing ordinary talk.
 */
export function parseAvailability(transcript) {
  const t = String(transcript || '').toLowerCase();
  if (BACK_RE.test(t)) return { status: 'free' };
  if (BREAK_RE.test(t)) return { status: 'break' };
  return null;
}

/**
 * The derived half of availability. A chef with questions in flight is busy
 * whether or not anyone said so — but a DECLARED break or a disconnected phone
 * always wins, because routing a ticket to someone who has stepped out is the
 * failure that makes staff distrust the whole thing.
 */
export function effectiveStatus(declared, openQuestionCount = 0) {
  if (declared === 'break' || declared === 'away') return declared;
  return openQuestionCount > 0 ? 'busy' : 'free';
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/__tests__/availabilityGrammar.test.js`
Expected: PASS, 8 tests

Regression: `node --test src/services/voice/__tests__/commandGrammar.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/commandGrammar.js server/src/services/voice/__tests__/availabilityGrammar.test.js
git commit -m "feat(voice): staff declare breaks by voice"
```

---

## Task 11: Band-limit augmentation for the wake model

Speaker verification is protected by enrolling over the headset (Task 6's `channel`). The wake model needs the other half: learn both bandwidths so a narrowband headset degrades rather than fails.

**Files:**
- Modify: `tools/wakeword/gen_data.py`
- Test: `tools/wakeword/tests/test_bandlimit.py`

**Interfaces:**
- Produces: `band_limit(wav, sr, cutoff_hz=4000)` → `np.ndarray` of the same length and sample rate.

- [ ] **Step 1: Write the failing test**

```python
# tools/wakeword/tests/test_bandlimit.py
import numpy as np
from gen_data import band_limit


def test_band_limit_preserves_shape_and_rate():
    sr = 16000
    wav = np.random.randn(sr).astype(np.float32)
    out = band_limit(wav, sr)
    assert out.shape == wav.shape
    assert out.dtype == np.float32


def test_band_limit_removes_energy_above_cutoff():
    sr = 16000
    t = np.arange(sr) / sr
    high = np.sin(2 * np.pi * 6000 * t).astype(np.float32)   # above a 4 kHz cutoff
    low = np.sin(2 * np.pi * 1000 * t).astype(np.float32)    # well below it
    assert np.abs(band_limit(high, sr)).mean() < 0.2 * np.abs(high).mean()
    assert np.abs(band_limit(low, sr)).mean() > 0.7 * np.abs(low).mean()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd tools/wakeword && python3 -m pytest tests/test_bandlimit.py -v`
Expected: FAIL — `ImportError: cannot import name 'band_limit'`

- [ ] **Step 3: Write minimal implementation**

Add to `tools/wakeword/gen_data.py`:

```python
from scipy.signal import butter, sosfilt, resample_poly


def band_limit(wav, sr, cutoff_hz=4000):
    """Simulate a narrowband Bluetooth HFP (CVSD) link.

    When Android uses a headset mic it switches to the Hands-Free Profile, and
    classic HFP is 8 kHz — so the wake model can be handed audio with nothing
    above 4 kHz. Training on both the clean and the band-limited version teaches
    it to stop caring which link it got, which turns a narrowband headset from a
    failure into a mild degradation.
    """
    sos = butter(8, cutoff_hz / (sr / 2), btype="low", output="sos")
    filtered = sosfilt(sos, wav.astype(np.float32))
    # Round-trip through 8 kHz so the decimation artefacts are learned too.
    down = resample_poly(filtered, 8000, sr)
    up = resample_poly(down, sr, 8000)
    return np.asarray(up[: len(wav)], dtype=np.float32)
```

Then wire it into generation. `gen_data.py` writes manifest rows carrying a `source` tag (added in `a32a92f0` so real recordings go entirely to val). For every clip written — positive and negative alike — also write a band-limited copy with **the same `source` value** and `aug=bandlimit`. Reusing the source tag is what keeps a clip and its band-limited twin on the same side of the holdout split; if they land on opposite sides the eval leaks and the numbers become meaningless again.

- [ ] **Step 3b: Verify the split did not leak**

Run: `cd tools/wakeword && python3 diag_by_source.py`
Expected: every `source` appears in exactly one of train/val — never both.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd tools/wakeword && python3 -m pytest tests/test_bandlimit.py -v`
Expected: PASS, 2 tests

- [ ] **Step 5: Commit**

```bash
git add tools/wakeword/gen_data.py tools/wakeword/tests/test_bandlimit.py
git commit -m "feat(wakeword): band-limit augmentation — survive narrowband Bluetooth"
```

---

## Task 12: 1-to-1 verify against the session's own voiceprint

Today `bestMatch` searches every enrollment on the restaurant (1-to-N identify). With own-phone/own-login the session already answers *who*, so this becomes "is this really them" — far more accurate at the same threshold, and it must prefer a print captured on the same channel.

**Files:**
- Modify: `client/src/pages/owner/voice/speakerEmbed.js`
- Test: `client/src/pages/owner/voice/__tests__/verifySpeaker.test.js`

**Interfaces:**
- Consumes: existing `cosine`, `bestMatch`.
- Produces: `verifyOwner(vec, enrollments, { staffId, channel, threshold })` → `{ ok: boolean, score: number, matchedChannel: string | null }`.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/voice/__tests__/verifySpeaker.test.js
import { describe, it, expect } from 'vitest';
import { verifyOwner } from '../speakerEmbed.js';

const me = 'staff1';
const other = 'staff2';
const v = (x) => [x, Math.sqrt(1 - x * x)];

describe('verifyOwner', () => {
  it('only considers this staff member\'s own enrollments', () => {
    const enrollments = [
      { staffId: other, label: 'Other', vector: v(1), channel: 'sco16k' },
      { staffId: me, label: 'Mine', vector: v(0), channel: 'sco16k' },
    ];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(false); // the perfect match belongs to someone else
  });

  it('accepts the owner on a matching channel', () => {
    const enrollments = [{ staffId: me, label: 'Mine', vector: v(1), channel: 'sco16k' }];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
    expect(r.matchedChannel).toBe('sco16k');
  });

  it('prefers a same-channel print over a different-channel one', () => {
    const enrollments = [
      { staffId: me, label: 'phone', vector: v(1), channel: 'mic16k' },
      { staffId: me, label: 'headset', vector: v(0.95), channel: 'sco16k' },
    ];
    const r = verifyOwner(v(0.95), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.matchedChannel).toBe('sco16k');
  });

  it('with no enrollment for this person it does not block (L1 still applies)', () => {
    const r = verifyOwner(v(1), [], { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
    expect(r.matchedChannel).toBe(null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/verifySpeaker.test.js`
Expected: FAIL — `verifyOwner` is not exported

- [ ] **Step 3: Write minimal implementation**

Append to `client/src/pages/owner/voice/speakerEmbed.js`:

```js
/**
 * "Is this really the person logged into this phone?" — a 1-to-1 verify.
 *
 * With own-phone/own-login the SESSION already says who this is, so searching
 * every voiceprint in the restaurant only adds false-accept risk. Same-channel
 * prints win because speaker verification fails on channel MISMATCH: a print
 * taken on a clean phone mic scores badly against audio arriving over an 8 kHz
 * Bluetooth SCO link, even for the same person.
 *
 * No enrollment for this person → ok:true. They are not blocked from working;
 * the wake word (L1) is still in force, and the print is a hardening step.
 */
export function verifyOwner(vec, enrollments, { staffId, channel, threshold }) {
  const mine = (enrollments || []).filter(
    (e) => e?.vector?.length && String(e.staffId) === String(staffId),
  );
  if (!mine.length) return { ok: true, score: 1, matchedChannel: null };

  const sameChannel = mine.filter((e) => e.channel === channel);
  const pool = sameChannel.length ? sameChannel : mine;

  let best = null;
  for (const e of pool) {
    const score = cosine(vec, e.vector);
    if (!best || score > best.score) best = { score, matchedChannel: e.channel ?? null };
  }
  return { ok: best.score >= threshold, score: best.score, matchedChannel: best.matchedChannel };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/verifySpeaker.test.js`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/voice/speakerEmbed.js client/src/pages/owner/voice/__tests__/verifySpeaker.test.js
git commit -m "feat(voice): 1-to-1 speaker verify against the session's own, same-channel print"
```

---

## Task 13: Captain asks where an order is

The read side of the spine, and the flow that most directly saves walking: "table 4 ka order kahan hai, kitna time lagega". The knowledge already exists in `predictEta` — this is wiring.

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Create: `server/src/services/voice/orderStatusAnswer.js`
- Test: `server/src/services/voice/__tests__/orderStatusAnswer.test.js`

**Interfaces:**
- Consumes: `LINES` / `renderLine` (Task 3).
- Produces: `parseOrderStatusQuery(transcript)` → `{ tableNumber: number } | null`; `answerOrderStatus({ order, remainingSec })` → `{ lineId, params }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/__tests__/orderStatusAnswer.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrderStatusQuery, answerOrderStatus } from '../orderStatusAnswer.js';

describe('parseOrderStatusQuery', () => {
  const yes = [
    ['table 4 ka order kahan hai', 4],
    ['table number 4 ka order kitna time lagega', 4],
    ['table 12 kitna time', 12],
  ];
  for (const [text, table] of yes) {
    it(`"${text}" -> table ${table}`, () => {
      assert.equal(parseOrderStatusQuery(text)?.tableNumber, table);
    });
  }

  it('an order-taking command is not a status query', () => {
    assert.equal(parseOrderStatusQuery('table 4 ka order lena hai'), null);
  });
});

describe('answerOrderStatus', () => {
  it('reports remaining minutes, rounded up so we never promise early', () => {
    const out = answerOrderStatus({
      order: { items: [{ name: 'Naan' }] }, remainingSec: 310,
    });
    assert.equal(out.lineId, 'eta_answer');
    assert.equal(out.params.minutes, 6);
  });

  it('a finished order says ready rather than a time', () => {
    const out = answerOrderStatus({
      order: { items: [{ name: 'Naan' }], status: 'ready', tableNumber: 4 }, remainingSec: 0,
    });
    assert.equal(out.lineId, 'order_ready');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/orderStatusAnswer.test.js`
Expected: FAIL — cannot find module `../orderStatusAnswer.js`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/voice/orderStatusAnswer.js
/**
 * "Table 4 ka order kahan hai, kitna time lagega."
 *
 * The captain walking to the pass to find this out is one of the most common
 * wasted trips in service. All the knowledge already exists (kdsPlan, predictEta,
 * prepStats) — this only parses the question and shapes the answer.
 */

// Deliberately narrow: "order lena hai" is the ORDER-TAKING command and must not
// be swallowed here, so a question word is required.
const QUERY_RE = /\btable\s*(?:number\s*|no\.?\s*)?(\d{1,3})\b.*\b(kahan|kitna|kab|status|ready)\b/i;

export function parseOrderStatusQuery(transcript) {
  const m = QUERY_RE.exec(String(transcript || ''));
  if (!m) return null;
  return { tableNumber: Number(m[1]) };
}

export function answerOrderStatus({ order, remainingSec }) {
  const itemName = order?.items?.[0]?.name || 'Order';
  if (order?.status === 'ready' || remainingSec <= 0) {
    return { lineId: 'order_ready', params: { itemName, tableNumber: order?.tableNumber } };
  }
  // Round UP: promising early is worse than promising late.
  return { lineId: 'eta_answer', params: { itemName, minutes: Math.ceil(remainingSec / 60) } };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/voice/__tests__/orderStatusAnswer.test.js`
Expected: PASS, 6 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/orderStatusAnswer.js server/src/services/voice/__tests__/orderStatusAnswer.test.js
git commit -m "feat(voice): captain asks where an order is and how long it needs"
```

---

## Task 14: Enable script + full-suite regression

**Files:**
- Create: `server/src/scripts/enable-voice-spine.js`
- Modify: `tools/wakeword/metrics.md`

- [ ] **Step 1: Write the enable script**

```js
// server/src/scripts/enable-voice-spine.js
/**
 * Arm Chotu's person-centric voice spine for one restaurant by name.
 *
 *   node src/scripts/enable-voice-spine.js "<name substring>"          # dry run
 *   node src/scripts/enable-voice-spine.js "<name substring>" --apply  # write
 *
 * Sets flags.posVoiceSpine = true. Staff phones can then register a voice session
 * and Chotu can whisper to individuals. With no station staffIds configured nothing
 * routes, so this is safe to arm before the roster exists. Idempotent.
 * Pilot on Sip & Kush ONLY.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!name) {
  console.error('Usage: node src/scripts/enable-voice-spine.js "<name>" [--apply]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI required (server/.env)'); process.exit(1); }

await mongoose.connect(uri);
const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const matches = await Restaurant.find({ name: rx }).select('name flags settings.kitchen.stations').lean();

if (!matches.length) { console.log('NOT FOUND matching:', name); await mongoose.disconnect(); process.exit(1); }
if (matches.length > 1) {
  console.log(`Multiple matches (${matches.length}) — refine the name:`);
  matches.forEach((m) => console.log(`  - ${m.name}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}

const r = matches[0];
const stations = r.settings?.kitchen?.stations || [];
const withChefs = stations.filter((s) => (s.staffIds || []).length).length;
console.log(`Found: ${r.name}  | id: ${r._id}`);
console.log(`  current: posVoiceSpine = ${r.flags?.posVoiceSpine} | posVoiceWakeWord = ${r.flags?.posVoiceWakeWord}`);
console.log(`  stations: ${stations.length} total, ${withChefs} with named chefs`);
if (!withChefs) {
  console.log('  NOTE: no station has staffIds — nothing will route until chefs are assigned.');
}

if (!apply) {
  console.log('\n(dry run — re-run with --apply to set flags.posVoiceSpine = true)');
} else {
  await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceSpine': true } });
  console.log(`\nAPPLIED: voice spine armed for ${r.name}.`);
}
await mongoose.disconnect();
```

- [ ] **Step 2: Correct the stale metrics doc**

`tools/wakeword/metrics.md` documents the 57 KB baseline while the shipped model is 1.1 MB after three retrains. Replace the interpretation section with a note that the table is superseded, the numbers must be regenerated after the band-limit retrain, and the eval needs real kitchen negatives plus a held-out speaker before any threshold is trusted.

- [ ] **Step 3: Run the full server suite**

Run: `cd server && npm test`
Expected: PASS. If anything fails, check it against `origin/main` before assuming this plan caused it — that branch has pre-existing failures.

- [ ] **Step 4: Commit**

```bash
git add server/src/scripts/enable-voice-spine.js tools/wakeword/metrics.md
git commit -m "chore(voice): spine enable script + correct the stale wake metrics"
```

---

## Live verification (cannot be automated)

Unit tests prove the policy, not the product. Before calling S0 done, run on **Sip & Kush only**:

1. Two staff, own phones, own logins, enrolled **over the headset**.
2. Punch a tandoor item; confirm the ticket reaches the free chef's ear and not the busy one.
3. Answer it — confirm the order advances and the KDS screen shows it.
4. Ignore it — confirm three re-asks on widening gaps, then escalation to the head chef, with status left unknown.
5. Reply from the *wrong* chef — confirm nothing is written.
6. Speak continuously while a routine whisper is due — confirm it defers, then arrives.
7. Kill wifi mid-question, restore — confirm the pending question is re-stated, not lost.
8. Record wake false-accepts per hour at the pass and at the tandoor, and battery level at hour 6.
