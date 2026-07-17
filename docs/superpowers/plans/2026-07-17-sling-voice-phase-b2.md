# Sling Voice Phase B.2 — Order Lifecycle by Voice — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add voice control for settle, print bill, apply offer, cancel (single + full), and add-note to the counter Fast POS OrderScreen, wiring into existing handlers so a whole counter order runs start-to-finish by voice.

**Architecture:** Deterministic Hinglish grammar on the server (`commandGrammar.js`) produces intents → `voiceRouter.js` carries parametric fields → `posVoice.controller.js` maps to action descriptors via `intentToAction.js`. The client `OrderScreen.jsx` `handleVoiceAction` dispatches actions into existing handlers (`payAndPunch`, `setSelectedOfferId`, `setLineNote`, `setCart`, `removeLine`). Money and destructive actions use an armed read-back + "haan/na" confirm mirroring the existing armed-punch pattern. All new dispatch decision logic lives in pure, unit-tested helpers in `posVoiceLogic.js`.

**Tech Stack:** Node.js ES modules + `node --test` (server); React + Vitest/happy-dom (client). No new dependencies.

## Global Constraints

- **ES modules** server-side (`import`/`export`); `"type": "module"`.
- **Pilot store: Sip & Kush ONLY.** Never punch/settle/cancel a real order on any other live store — read-only diagnosis elsewhere is fine.
- **No emoji in UI** — inline SVG only (not relevant to this plan; no new UI chrome).
- **Deterministic grammar only** for these intents — no LLM fallback path.
- **The counter SettleSheet is counter-only** (`!target.tableId`). Dine-in settle is out of scope.
- Server tests run: `cd server && node --test src/services/voice/__tests__/<file>` (or `npm test` for all).
- Client tests run under **Node 22 (x64)** via nvm (per repo toolchain), not the default brew Node: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`. If the default node errors on arch, `nvm use 22` first.
- Match existing code style: small focused pure helpers, whole-word/token matching, no regex-fishing of numbers out of long speech.

## Data flow for any new parametric field

A new field on a command (e.g. `method`, `note`, `target`) must be threaded through **four** places, or it arrives `undefined` at the client:
1. `commandGrammar.matchCommand` — **produce** it on the returned object.
2. `voiceRouter.toCommand` — **carry** it into the routed command.
3. `posVoice.controller.resolveRoute` — **pass** it into the `intentToAction` ctx.
4. `intentToAction` — **emit** it on the action descriptor.

## File Structure

**Server (modify):**
- `server/src/services/voice/commandGrammar.js` — new detections: settle-with-method, `cancel_order`, bare/last remove (`remove_item` + `target:'last'`), `apply_offer`, `add_note`. New helper `indexOfSeq`.
- `server/src/services/voice/voiceRouter.js` — `toCommand` carries `method`, `note`, `target`.
- `server/src/services/voice/intentToAction.js` — `settle` carries `method`; `remove_item` honors `target:'last'`; new `apply_offer`, `cancel_order`, `add_note`.
- `server/src/controllers/posVoice.controller.js` — pass `method`, `note`, `target` into the `intentToAction` ctx.

**Server (test):**
- `server/src/services/voice/__tests__/commandGrammar.test.js`
- `server/src/services/voice/__tests__/intentToAction.test.js`

**Client (modify):**
- `client/src/pages/owner/voice/posVoiceLogic.js` — new pure helpers: `parsePaymentMethod`, `settleTurn`, `resolveOfferFromSpeech`, `resolveCartLineByPhrase`.
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — `handleVoiceAction` armed-settle + armed-cancel refs and new `case`s; `handlersRef` additions.

**Client (test):**
- `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

---

## Task 1: Settle with payment method (grammar → action)

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Modify: `server/src/services/voice/voiceRouter.js`
- Modify: `server/src/services/voice/intentToAction.js`
- Modify: `server/src/controllers/posVoice.controller.js`
- Test: `server/src/services/voice/__tests__/commandGrammar.test.js`, `.../intentToAction.test.js`

**Interfaces:**
- Produces: `matchCommand('cash se settle karo', {surface:'floor'})` → `{ intent:'settle', method:'cash' }`; bare `matchCommand('settle karo', {surface:'floor'})` → `{ intent:'settle' }` (no `method`). `intentToAction('settle', { method:'cash' })` → `{ action:'confirm_settle', method:'cash' }`; `intentToAction('settle', {})` → `{ action:'confirm_settle' }`.

- [ ] **Step 1: Write the failing grammar test**

Add to `server/src/services/voice/__tests__/commandGrammar.test.js`:

```javascript
describe('settle with payment method (B.2)', () => {
  it('captures an explicit method before/around a settle keyword', () => {
    assert.deepEqual(matchCommand('cash se settle karo', { surface: 'floor' }), { intent: 'settle', method: 'cash' });
    assert.deepEqual(matchCommand('UPI se bill settle karo', { surface: 'floor' }), { intent: 'settle', method: 'upi' });
    assert.deepEqual(matchCommand('card pe bill de do', { surface: 'floor' }), { intent: 'settle', method: 'card' });
  });
  it('bare settle carries no method (client will ask)', () => {
    assert.equal(matchCommand('settle karo', { surface: 'floor' }).intent, 'settle');
    assert.equal(matchCommand('settle karo', { surface: 'floor' }).method, undefined);
    assert.equal(matchCommand('bill nikaalo', { surface: 'floor' }).intent, 'print');
  });
  it('a plain method word without a settle keyword is NOT a settle', () => {
    assert.notEqual(matchCommand('cash counter khol do', { surface: 'floor' }).intent, 'settle');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js`
Expected: FAIL — the method-capture cases error (bare settle still passes).

- [ ] **Step 3: Add the settle-with-method pre-check + helpers in `commandGrammar.js`**

Near the top-level helpers (after `endsWithSeq`, ~line 130), add a generic subsequence finder:

```javascript
// Index of the first occurrence of `seq` as a contiguous run in `toks`, else -1.
function indexOfSeq(toks, seq) {
  for (let i = 0; i + seq.length <= toks.length; i++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) { if (toks[i + j] !== seq[j]) { ok = false; break; } }
    if (ok) return i;
  }
  return -1;
}
```

Above `matchCommand`, add the method parser and keyword sets:

```javascript
// Spoken payment method → canonical token. Hinglish + wallet brand names.
const METHOD_WORDS = {
  cash: 'cash', nakad: 'cash', nagad: 'cash', nakat: 'cash',
  upi: 'upi', gpay: 'upi', googlepay: 'upi', phonepe: 'upi', paytm: 'upi', bhim: 'upi', 'scan': 'upi', qr: 'upi',
  card: 'card', kaard: 'card', swipe: 'card', debit: 'card', credit: 'card',
};
function parseSpokenMethod(toks) {
  for (const t of toks) { if (METHOD_WORDS[t]) return METHOD_WORDS[t]; }
  return null;
}
// A settle keyword marks that a method-bearing utterance is a settle (not e.g. "cash counter").
const SETTLE_KEYWORDS = new Set(['settle', 'bill', 'print', 'payment', 'paid', 'pay']);
```

Inside `matchCommand`, in the `if (surface === 'floor')` block that already holds the question-tail checks (right after the `CATEGORY_QUESTION_TAILS` loop, ~line 269), add the pre-check BEFORE the fixed-command loops:

```javascript
    // Settle WITH an explicit payment method ("cash se settle karo", "UPI pe bill de do").
    // Bare settle/print (no method) is left to the fixed-command grammar below.
    const spokenMethod = parseSpokenMethod(ftoks);
    if (spokenMethod && ftoks.some((t) => SETTLE_KEYWORDS.has(t))) {
      return { intent: 'settle', method: spokenMethod };
    }
```

- [ ] **Step 4: Carry `method` in `voiceRouter.toCommand`**

In `server/src/services/voice/voiceRouter.js`, inside `toCommand`, add after the `thenText` line:

```javascript
  if (cmd.method != null) out.method = cmd.method;
```

- [ ] **Step 5: Emit `method` in `intentToAction` + pass it in the controller**

In `server/src/services/voice/intentToAction.js`, replace the `settle` case:

```javascript
    case 'settle':
      return ctx.method
        ? { action: 'confirm_settle', method: ctx.method } // money → read-back + confirm (parent §4.3)
        : { action: 'confirm_settle' };
```

In `server/src/controllers/posVoice.controller.js`, extend the default `intentToAction` ctx (the call near line 86) to forward the new field:

```javascript
        const act = intentToAction(r.intent, { qty: r.qty, resolved, itemPhrase: r.itemPhrase, table: r.table, name: r.name, phone: r.phone, method: r.method });
```

- [ ] **Step 6: Add the intentToAction test**

Add to `server/src/services/voice/__tests__/intentToAction.test.js`:

```javascript
test('settle carries an explicit method through confirm_settle', () => {
  assert.deepEqual(intentToAction('settle', { method: 'cash' }), { action: 'confirm_settle', method: 'cash' });
});
test('bare settle is confirm_settle with no method (client asks)', () => {
  assert.deepEqual(intentToAction('settle', {}), { action: 'confirm_settle' });
});
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js src/services/voice/__tests__/intentToAction.test.js`
Expected: PASS (all, including existing regression cases).

- [ ] **Step 8: Commit**

```bash
git add server/src/services/voice/commandGrammar.js server/src/services/voice/voiceRouter.js server/src/services/voice/intentToAction.js server/src/controllers/posVoice.controller.js server/src/services/voice/__tests__/commandGrammar.test.js server/src/services/voice/__tests__/intentToAction.test.js
git commit -m "feat(voice): settle captures spoken payment method → confirm_settle"
```

---

## Task 2: Cancel disambiguation — single item, last item, full order

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Modify: `server/src/services/voice/voiceRouter.js`
- Modify: `server/src/services/voice/intentToAction.js`
- Modify: `server/src/controllers/posVoice.controller.js`
- Test: `server/src/services/voice/__tests__/commandGrammar.test.js`, `.../intentToAction.test.js`

**Interfaces:**
- Produces: full-order → `{ intent:'cancel_order' }`; bare/last → `{ intent:'remove_item', target:'last' }`; item-named → `{ intent:'remove_item', qty, itemPhrase }` (existing). `intentToAction('cancel_order', {})` → `{ action:'cancel_order' }`. `intentToAction('remove_item', { target:'last' })` → `{ action:'remove_line', target:'last' }`.

- [ ] **Step 1: Write the failing grammar test**

Add to `commandGrammar.test.js`:

```javascript
describe('cancel disambiguation (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('full-order cue → cancel_order', () => {
    assert.equal(floor('poora order cancel karo').intent, 'cancel_order');
    assert.equal(floor('saara order hata do').intent, 'cancel_order');
    assert.equal(floor('sab hata do').intent, 'cancel_order');
    assert.equal(floor('cart clear karo').intent, 'cancel_order');
  });
  it('item-named cancel → remove_item for that item (existing behaviour kept)', () => {
    const r = floor('cappuccino cancel karo');
    assert.equal(r.intent, 'remove_item');
    assert.equal(r.itemPhrase, 'cappuccino');
    assert.equal(r.target, undefined);
  });
  it('bare / this-item cancel → remove last-added line', () => {
    for (const t of ['cancel karo', 'hata do', 'ye cancel karo', 'last item hata do', 'aakhri item nikaal do']) {
      assert.deepEqual(floor(t), { intent: 'remove_item', target: 'last' }, t);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js`
Expected: FAIL — `cancel_order` unknown; bare "cancel karo" currently falls through to add.

- [ ] **Step 3: Add cancel detections in `commandGrammar.js`**

Above `matchCommand`, add the word sets and bare-remove phrase set:

```javascript
// Whole-order cancel cue words — with an order/cart noun (or "cart clear/khaali") they
// mean "wipe the cart", not "remove one line".
const FULL_ORDER_WORDS = new Set(['poora', 'pura', 'puura', 'pooora', 'saara', 'sara', 'saari', 'sab', 'sabkuch', 'complete', 'entire', 'whole']);
const ORDER_NOUNS = new Set(['order', 'cart', 'bill']);
const CANCEL_VERBS = new Set(['cancel', 'hata', 'hatao', 'nikaal', 'nikal', 'clear', 'khaali', 'delete', 'remove']);
// Bare "remove the last thing" phrasings (no item named) → remove the last-added line.
const BARE_REMOVE = new Set([
  'cancel', 'cancel karo', 'cancel kar do', 'hata do', 'hatao', 'hata de',
  'nikaal do', 'nikaalo', 'nikal do', 'nikalo', 'remove', 'remove karo', 'delete karo',
]);
const LAST_REF = /\b(ye|yeh|is|isko|last|aakhri|aakhiri|akhri|pichla|pichhla|abhi)\b/;
```

Inside `matchCommand`'s floor block, place these BEFORE the fixed-command loops, immediately after the settle-with-method pre-check from Task 1:

```javascript
    // Full-order cancel: a whole-order cue + a cancel verb, or an explicit "cart clear".
    const hasCancelVerb = ftoks.some((t) => CANCEL_VERBS.has(t)) || endsWithSeq(ftoks, ['hata', 'do']);
    const hasFullCue = ftoks.some((t) => FULL_ORDER_WORDS.has(t));
    const cartClear = indexOfSeq(ftoks, ['cart', 'clear']) >= 0 || indexOfSeq(ftoks, ['cart', 'khaali']) >= 0;
    if ((hasFullCue && hasCancelVerb) || cartClear) return { intent: 'cancel_order' };
```

And add the bare/last remove check LATER in the floor block — AFTER the existing `REMOVE_TRAILERS` loop (so a named item like "cappuccino cancel karo" still resolves to that item first), just before `parseMultiAdd`:

```javascript
    // Bare / "this item" cancel with no item named → remove the last-added line.
    if (BARE_REMOVE.has(ftext) || (LAST_REF.test(ftext) && ftoks.some((t) => CANCEL_VERBS.has(t)) && ftoks.length <= 5)) {
      return { intent: 'remove_item', target: 'last' };
    }
```

- [ ] **Step 4: Carry `target` in `voiceRouter.toCommand`**

In `voiceRouter.js` `toCommand`, add:

```javascript
  if (cmd.target != null) out.target = cmd.target;
```

- [ ] **Step 5: Emit the actions in `intentToAction.js` + pass `target` in the controller**

In `intentToAction.js`, at the top of the `remove_item` case add the `target` short-circuit, and add a `cancel_order` case:

```javascript
    case 'remove_item':
      if (ctx.target === 'last') return { action: 'remove_line', target: 'last' };
      if (resolved && resolved.itemId) {
        return { action: 'remove_line', itemId: resolved.itemId, qty: qty || 1 };
      }
      if (resolved && resolved.ambiguous) {
        return { action: 'clarify', reason: 'ambiguous_item', candidates: resolved.candidates || [], phrase: itemPhrase || '' };
      }
      return { action: 'clarify', reason: 'unresolved_item', phrase: itemPhrase || '' };
    case 'cancel_order':
      return { action: 'cancel_order' };
```

In `posVoice.controller.js`, extend the ctx to forward `target` (building on Task 1's edit):

```javascript
        const act = intentToAction(r.intent, { qty: r.qty, resolved, itemPhrase: r.itemPhrase, table: r.table, name: r.name, phone: r.phone, method: r.method, target: r.target });
```

- [ ] **Step 6: Add the intentToAction test**

Add to `intentToAction.test.js`:

```javascript
test('cancel_order → cancel_order action', () => {
  assert.deepEqual(intentToAction('cancel_order', {}), { action: 'cancel_order' });
});
test('remove_item with target:last → remove_line target last (no itemId needed)', () => {
  assert.deepEqual(intentToAction('remove_item', { target: 'last' }), { action: 'remove_line', target: 'last' });
});
test('remove_item with a resolved item is unchanged (regression)', () => {
  assert.deepEqual(intentToAction('remove_item', { qty: 1, resolved: { itemId: 'a1', name: 'Chai' } }), { action: 'remove_line', itemId: 'a1', qty: 1 });
});
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js src/services/voice/__tests__/intentToAction.test.js`
Expected: PASS (including the existing remove-trailer tests).

- [ ] **Step 8: Commit**

```bash
git add server/src/services/voice/commandGrammar.js server/src/services/voice/voiceRouter.js server/src/services/voice/intentToAction.js server/src/controllers/posVoice.controller.js server/src/services/voice/__tests__/commandGrammar.test.js server/src/services/voice/__tests__/intentToAction.test.js
git commit -m "feat(voice): cancel disambiguation — single item, last line, full-order cancel"
```

---

## Task 3: Apply offer by voice (grammar → action)

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Modify: `server/src/services/voice/intentToAction.js`
- Test: `server/src/services/voice/__tests__/commandGrammar.test.js`, `.../intentToAction.test.js`

**Interfaces:**
- Produces: `{ intent:'apply_offer', itemPhrase:'flat 10' }`. `intentToAction('apply_offer', { itemPhrase:'flat 10' })` → `{ action:'apply_offer', phrase:'flat 10' }`. `itemPhrase` is already carried by `toCommand`, so no `voiceRouter` change is needed.

- [ ] **Step 1: Write the failing grammar test**

Add to `commandGrammar.test.js`:

```javascript
describe('apply offer (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('offer keyword → apply_offer with the name phrase (offer/discount noun stripped)', () => {
    assert.deepEqual(floor('flat 10 offer laga do'), { intent: 'apply_offer', itemPhrase: 'flat 10' });
    assert.deepEqual(floor('weekend offer lagao'), { intent: 'apply_offer', itemPhrase: 'weekend' });
    assert.deepEqual(floor('discount laga do'), { intent: 'apply_offer', itemPhrase: '' });
  });
  it('bare "apply karo" is an offer apply even without the word offer', () => {
    assert.deepEqual(floor('flat 10 apply karo'), { intent: 'apply_offer', itemPhrase: 'flat 10' });
  });
  it('does NOT hijack a plain punch ("order laga do" stays punch)', () => {
    assert.equal(floor('order laga do').intent, 'punch');
    assert.equal(floor('laga do').intent, 'punch');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js`
Expected: FAIL — `apply_offer` unknown; "flat 10 offer laga do" currently mis-routes.

- [ ] **Step 3: Add the apply_offer pre-check in `commandGrammar.js`**

Above `matchCommand`, add:

```javascript
// Offer-apply verbs stripped from the tail to leave the offer NAME phrase. "laga do" /
// "lagao" alone are PUNCH (see grammar) — apply_offer only fires with an offer/discount
// keyword OR an unambiguous "apply" verb, so a plain punch is never hijacked.
const OFFER_APPLY_TAILS = [
  ['apply', 'kar', 'do'], ['apply', 'karo'], ['apply'],
  ['laga', 'do'], ['laga', 'dena'], ['lagao'], ['lagana'], ['lga', 'do'],
];
const OFFER_NOUNS = new Set(['offer', 'offers', 'discount', 'deal', 'scheme']);
const OFFER_STOPWORDS = new Set(['offer', 'offers', 'discount', 'deal', 'scheme', 'wala', 'wale', 'wali', 'ka', 'ke', 'ki', 'ye', 'yeh', 'is']);
```

Inside `matchCommand`'s floor block, place this BEFORE the fixed-command loops, after the cancel pre-check (Task 2) — so the offer keyword wins over the `punch` fixed match of "laga do":

```javascript
    // Apply an offer by name. Requires an offer/discount noun, or an unambiguous "apply"
    // tail — otherwise "laga do" is a punch, not an offer.
    const endsApply = OFFER_APPLY_TAILS.some((v) => (v[0] === 'apply' ? endsWithSeq(ftoks, v) : false)) || ftoks[ftoks.length - 1] === 'apply';
    const hasOfferNoun = ftoks.some((t) => OFFER_NOUNS.has(t));
    if (hasOfferNoun || endsApply) {
      let toks2 = ftoks.slice();
      for (const v of OFFER_APPLY_TAILS) { if (endsWithSeq(toks2, v)) { toks2 = toks2.slice(0, -v.length); break; } }
      const phrase = toks2.filter((t) => !OFFER_STOPWORDS.has(t)).join(' ').trim();
      return { intent: 'apply_offer', itemPhrase: phrase };
    }
```

- [ ] **Step 4: Emit the action in `intentToAction.js`**

Add the case (the `itemPhrase` is already forwarded to ctx from the Task 1/2 controller edit):

```javascript
    case 'apply_offer':
      return { action: 'apply_offer', phrase: ctx.itemPhrase || '' };
```

- [ ] **Step 5: Add the intentToAction test**

Add to `intentToAction.test.js`:

```javascript
test('apply_offer → apply_offer action carrying the spoken phrase', () => {
  assert.deepEqual(intentToAction('apply_offer', { itemPhrase: 'flat 10' }), { action: 'apply_offer', phrase: 'flat 10' });
  assert.deepEqual(intentToAction('apply_offer', {}), { action: 'apply_offer', phrase: '' });
});
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js src/services/voice/__tests__/intentToAction.test.js`
Expected: PASS (punch regression cases green).

- [ ] **Step 7: Commit**

```bash
git add server/src/services/voice/commandGrammar.js server/src/services/voice/intentToAction.js server/src/services/voice/__tests__/commandGrammar.test.js server/src/services/voice/__tests__/intentToAction.test.js
git commit -m "feat(voice): apply offer by name (offer/discount keyword, punch-safe)"
```

---

## Task 4: Add note by voice (grammar → action)

**Files:**
- Modify: `server/src/services/voice/commandGrammar.js`
- Modify: `server/src/services/voice/voiceRouter.js`
- Modify: `server/src/services/voice/intentToAction.js`
- Modify: `server/src/controllers/posVoice.controller.js`
- Test: `server/src/services/voice/__tests__/commandGrammar.test.js`, `.../intentToAction.test.js`

**Interfaces:**
- Produces: `{ intent:'add_note', itemPhrase:'pizza', note:'pyaaz mat daalo' }`; bare `{ intent:'add_note', itemPhrase:'', note:'kam teekha' }`. `intentToAction('add_note', { itemPhrase, note })` → `{ action:'add_note', itemPhrase, note }`.

- [ ] **Step 1: Write the failing grammar test**

Add to `commandGrammar.test.js`:

```javascript
describe('add note (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('"<item> mein <instruction-with-cue>" → add_note on that item', () => {
    assert.deepEqual(floor('pizza mein pyaaz mat daalo'), { intent: 'add_note', itemPhrase: 'pizza', note: 'pyaaz mat daalo' });
    assert.deepEqual(floor('coffee mein kam sugar'), { intent: 'add_note', itemPhrase: 'coffee', note: 'kam sugar' });
  });
  it('bare "note <text>" → add_note on the last line (empty itemPhrase)', () => {
    assert.deepEqual(floor('note kam teekha'), { intent: 'add_note', itemPhrase: '', note: 'kam teekha' });
  });
  it('"<item> mein <thing>" with NO cue word is NOT a note (falls through to add)', () => {
    assert.notEqual(floor('chai mein adrak').intent, 'add_note');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/voice/__tests__/commandGrammar.test.js`
Expected: FAIL — `add_note` unknown.

- [ ] **Step 3: Add note detection in `commandGrammar.js`**

Above `matchCommand`, add:

```javascript
// Kitchen-note cue words. A "<item> mein <…cue…>" utterance is an instruction, not an add.
const NOTE_CUES = new Set(['mat', 'bina', 'kam', 'zyada', 'zada', 'extra', 'no', 'without', 'halka', 'tez', 'less', 'more', 'naram', 'sukha', 'sookha', 'spicy', 'teekha', 'tikha']);
const NOTE_LEAD = new Set(['note', 'instruction', 'likho', 'likh']);
const NOTE_SEPS = [['ke', 'saath'], ['mein'], ['me'], ['pe'], ['par']];
```

Inside `matchCommand`'s floor block, place BEFORE the fixed-command loops, after the apply_offer pre-check (Task 3):

```javascript
    // Kitchen note. Bare "note <text>", or "<item> mein <instruction>" where the tail
    // carries a cue word (so a normal add like "chai mein adrak" is untouched).
    if (NOTE_LEAD.has(ftoks[0]) && ftoks.length > 1) {
      return { intent: 'add_note', itemPhrase: '', note: ftoks.slice(1).join(' ') };
    }
    for (const sep of NOTE_SEPS) {
      const idx = indexOfSeq(ftoks, sep);
      if (idx > 0 && idx + sep.length < ftoks.length) {
        const after = ftoks.slice(idx + sep.length);
        if (after.some((t) => NOTE_CUES.has(t))) {
          return { intent: 'add_note', itemPhrase: ftoks.slice(0, idx).join(' '), note: after.join(' ') };
        }
      }
    }
```

- [ ] **Step 4: Carry `note` in `voiceRouter.toCommand`**

In `voiceRouter.js` `toCommand`, add:

```javascript
  if (cmd.note != null) out.note = cmd.note;
```

- [ ] **Step 5: Emit the action + pass `note` in the controller**

In `intentToAction.js`, add:

```javascript
    case 'add_note':
      return { action: 'add_note', itemPhrase: ctx.itemPhrase || '', note: ctx.note || '' };
```

In `posVoice.controller.js`, extend the ctx to forward `note` (building on Tasks 1–2):

```javascript
        const act = intentToAction(r.intent, { qty: r.qty, resolved, itemPhrase: r.itemPhrase, table: r.table, name: r.name, phone: r.phone, method: r.method, target: r.target, note: r.note });
```

- [ ] **Step 6: Add the intentToAction test**

Add to `intentToAction.test.js`:

```javascript
test('add_note → add_note action carrying itemPhrase + note', () => {
  assert.deepEqual(intentToAction('add_note', { itemPhrase: 'pizza', note: 'pyaaz mat daalo' }), { action: 'add_note', itemPhrase: 'pizza', note: 'pyaaz mat daalo' });
  assert.deepEqual(intentToAction('add_note', { note: 'kam teekha' }), { action: 'add_note', itemPhrase: '', note: 'kam teekha' });
});
```

- [ ] **Step 7: Run the full server voice suite**

Run: `cd server && node --test src/services/voice/__tests__/`
Expected: PASS (all files, including `commandGrammar`, `intentToAction`, `arbitration`, `menuIndex`, `variants.corpus`).

- [ ] **Step 8: Commit**

```bash
git add server/src/services/voice/commandGrammar.js server/src/services/voice/voiceRouter.js server/src/services/voice/intentToAction.js server/src/controllers/posVoice.controller.js server/src/services/voice/__tests__/commandGrammar.test.js server/src/services/voice/__tests__/intentToAction.test.js
git commit -m "feat(voice): add kitchen note by voice (item-scoped or last line)"
```

---

## Task 5: Client pure helpers — payment method, settle turn, offer + note resolution

**Files:**
- Modify: `client/src/pages/owner/voice/posVoiceLogic.js`
- Test: `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

**Interfaces:**
- Produces (consumed by Task 6):
  - `parsePaymentMethod(transcript) → 'cash' | 'upi' | 'card' | null`
  - `settleTurn(state, transcript, { total, methodFromAction }) → { state, say, settle?, openSheet?, done? }` where `state` is `null | { step:'method'|'confirm', method?, tries }` and `settle` is `{ paymentMethod }`.
  - `resolveOfferFromSpeech(offers, phrase) → { offer } | { ambiguous, candidates } | { none, offers }` — `offers` items shaped `{ _id, name, label?, code? }`.
  - `resolveCartLineByPhrase(cart, phrase) → cartLine | null` — `cart` items shaped `{ menuItemId, name, ... }`.

- [ ] **Step 1: Write the failing helper tests**

Append to `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`:

```javascript
import { parsePaymentMethod, settleTurn, resolveOfferFromSpeech, resolveCartLineByPhrase } from '../posVoiceLogic.js';

describe('parsePaymentMethod', () => {
  it('maps Hinglish + wallets to canonical methods', () => {
    assert.equal(parsePaymentMethod('cash'), 'cash');
    assert.equal(parsePaymentMethod('nakad se'), 'cash');
    assert.equal(parsePaymentMethod('gpay kar do'), 'upi');
    assert.equal(parsePaymentMethod('phonepe'), 'upi');
    assert.equal(parsePaymentMethod('card pe'), 'card');
  });
  it('returns null when no method is present', () => {
    assert.equal(parsePaymentMethod('haan theek hai'), null);
  });
});

describe('settleTurn (armed settle state machine)', () => {
  it('entry with a method → jumps to confirm', () => {
    const r = settleTurn(null, 'settle karo', { total: 340, methodFromAction: 'cash' });
    assert.equal(r.state.step, 'confirm');
    assert.equal(r.state.method, 'cash');
    assert.match(r.say, /settle kar doon/i);
  });
  it('entry with no method → asks for method', () => {
    const r = settleTurn(null, 'settle karo', { total: 340 });
    assert.equal(r.state.step, 'method');
    assert.match(r.say, /cash.*upi.*card/i);
  });
  it('method step parses the spoken method → confirm', () => {
    const r = settleTurn({ step: 'method', tries: 0 }, 'UPI', { total: 340 });
    assert.equal(r.state.step, 'confirm');
    assert.equal(r.state.method, 'upi');
  });
  it('confirm + haan → fires settle and disarms', () => {
    const r = settleTurn({ step: 'confirm', method: 'cash', tries: 0 }, 'haan', { total: 340 });
    assert.deepEqual(r.settle, { paymentMethod: 'cash' });
    assert.equal(r.state, null);
    assert.equal(r.done, true);
  });
  it('any step + na → cancels and disarms', () => {
    const r = settleTurn({ step: 'confirm', method: 'cash', tries: 0 }, 'nahi', { total: 340 });
    assert.equal(r.state, null);
    assert.equal(r.settle, undefined);
    assert.match(r.say, /cancel/i);
  });
  it('method step: second unrecognized try → falls back to the sheet', () => {
    const r1 = settleTurn({ step: 'method', tries: 0 }, 'kya bola', { total: 340 });
    assert.equal(r1.state.step, 'method');
    assert.equal(r1.state.tries, 1);
    const r2 = settleTurn(r1.state, 'kya bola', { total: 340 });
    assert.equal(r2.state, null);
    assert.equal(r2.openSheet, true);
  });
});

describe('resolveOfferFromSpeech', () => {
  const OFFERS = [
    { _id: 'o1', name: 'Flat 10%', code: 'FLAT10' },
    { _id: 'o2', name: 'Weekend Special', code: 'WKND' },
  ];
  it('matches by name tokens', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, 'flat 10').offer._id, 'o1');
    assert.equal(resolveOfferFromSpeech(OFFERS, 'weekend').offer._id, 'o2');
  });
  it('matches by code', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, 'flat10').offer._id, 'o1');
  });
  it('no match → none with the offer list for read-back', () => {
    const r = resolveOfferFromSpeech(OFFERS, 'biryani');
    assert.equal(r.none, true);
    assert.equal(r.offers.length, 2);
  });
  it('empty phrase → none', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, '').none, true);
  });
});

describe('resolveCartLineByPhrase', () => {
  const CART = [
    { menuItemId: 'a', name: 'Margherita Pizza' },
    { menuItemId: 'b', name: 'Cold Coffee' },
  ];
  it('finds a line by a name token', () => {
    assert.equal(resolveCartLineByPhrase(CART, 'pizza').menuItemId, 'a');
    assert.equal(resolveCartLineByPhrase(CART, 'coffee').menuItemId, 'b');
  });
  it('returns null when nothing matches', () => {
    assert.equal(resolveCartLineByPhrase(CART, 'noodles'), null);
    assert.equal(resolveCartLineByPhrase(CART, ''), null);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`
Expected: FAIL — helpers not exported (use Node 22 x64 via nvm if the default node errors on arch).

- [ ] **Step 3: Implement the helpers in `posVoiceLogic.js`**

Append to `client/src/pages/owner/voice/posVoiceLogic.js` (reuses the module-local `norm`):

```javascript
// ─── B.2 order-lifecycle helpers ──────────────────────────────────────────────

const PAY_METHOD_WORDS = {
  cash: 'cash', nakad: 'cash', nagad: 'cash', nakat: 'cash',
  upi: 'upi', gpay: 'upi', googlepay: 'upi', phonepe: 'upi', paytm: 'upi', bhim: 'upi', scan: 'upi', qr: 'upi',
  card: 'card', kaard: 'card', swipe: 'card', debit: 'card', credit: 'card',
};
const METHOD_LABEL = { cash: 'cash', upi: 'UPI', card: 'card' };

/** First spoken payment method in the utterance → 'cash' | 'upi' | 'card' | null. */
export function parsePaymentMethod(transcript) {
  for (const t of norm(transcript).split(' ')) { if (PAY_METHOD_WORDS[t]) return PAY_METHOD_WORDS[t]; }
  return null;
}

const rup = (n) => Math.round(Number(n) || 0);

/**
 * Armed settle state machine (money-safe). Pure — the caller holds `state` in a ref and
 * performs the side-effects named in the return (`settle`, `openSheet`).
 *   state: null | { step: 'method' | 'confirm', method?, tries }
 *   return: { state, say, settle?: { paymentMethod }, openSheet?: true, done?: true }
 */
export function settleTurn(state, transcript, { total = 0, methodFromAction = null } = {}) {
  if (!state) {
    if (methodFromAction) {
      return { state: { step: 'confirm', method: methodFromAction, tries: 0 }, say: `${rup(total)} rupees ${METHOD_LABEL[methodFromAction]} — settle kar doon? Haan ya na` };
    }
    return { state: { step: 'method', tries: 0 }, say: `Total ${rup(total)} rupees. Cash, UPI ya card?` };
  }
  if (isNegative(transcript)) return { state: null, say: 'Theek hai, cancel', done: true };
  if (state.step === 'method') {
    const m = parsePaymentMethod(transcript);
    if (m) return { state: { step: 'confirm', method: m, tries: 0 }, say: `${rup(total)} rupees ${METHOD_LABEL[m]} — settle kar doon? Haan ya na` };
    if ((state.tries || 0) >= 1) return { state: null, say: 'Screen pe payment select karo', openSheet: true, done: true };
    return { state: { ...state, tries: (state.tries || 0) + 1 }, say: 'Cash, UPI ya card — boliye' };
  }
  // confirm step
  if (isAffirmative(transcript)) return { state: null, say: 'Settle ho gaya', settle: { paymentMethod: state.method }, done: true };
  return { state, say: 'Haan ya na boliye' };
}

/** Match a spoken phrase against active offers by name/label/code. */
export function resolveOfferFromSpeech(offers, phrase) {
  const p = norm(phrase);
  const list = (offers || []).filter((o) => o && (o.name || o.label || o.code));
  if (!p || !list.length) return { none: true, offers: list };
  const toks = p.split(' ').filter((t) => t.length >= 2);
  const scored = [];
  for (const o of list) {
    const hay = norm(`${o.name || ''} ${o.label || ''} ${o.code || ''}`);
    if (!hay) continue;
    if (hay.includes(p)) { scored.push({ o, s: 100 }); continue; }
    const hits = toks.filter((t) => hay.includes(t)).length;
    if (hits) scored.push({ o, s: hits });
  }
  if (!scored.length) return { none: true, offers: list };
  scored.sort((a, b) => b.s - a.s);
  if (scored.length > 1 && scored[1].s === scored[0].s) {
    return { ambiguous: true, candidates: scored.filter((x) => x.s === scored[0].s).map((x) => x.o) };
  }
  return { offer: scored[0].o };
}

/** Find the cart line best matching a spoken item phrase, or null. */
export function resolveCartLineByPhrase(cart, phrase) {
  const p = norm(phrase);
  if (!p || !cart || !cart.length) return null;
  const toks = p.split(' ').filter((t) => t.length >= 3);
  let best = null; let bestHits = 0;
  for (const line of cart) {
    const name = norm(line.name || '');
    const hits = toks.filter((t) => name.includes(t)).length;
    if (hits > bestHits) { best = line; bestHits = hits; }
  }
  return bestHits > 0 ? best : null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`
Expected: PASS (existing tests in this file remain green).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/voice/posVoiceLogic.js client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
git commit -m "feat(voice): client helpers — payment method, settleTurn, offer/cart-line resolve"
```

---

## Task 6: Wire the new actions into OrderScreen

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Test: `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js` (behavioral coverage already lands in Task 5; this task is verified by the pure-helper suite + build + the live round-trip in Task 7)

**Interfaces:**
- Consumes: `settleTurn`, `parsePaymentMethod`, `resolveOfferFromSpeech`, `resolveCartLineByPhrase` (Task 5); `isAffirmative`, `isNegative`, `playEarcon`, `speak` (existing). Server actions `confirm_settle`/`print`/`apply_offer`/`cancel_order`/`add_note`/`remove_line{target}` (Tasks 1–4).
- Produces: nothing consumed downstream.

- [ ] **Step 1: Extend the imports from `posVoiceLogic.js`**

In `OrderScreen.jsx`, find the existing import from `../voice/posVoiceLogic.js` and add the new helpers:

```javascript
import { isAffirmative, isNegative, variantFromSpeech, isVariantQuestion, normSpeech, settleTurn, resolveOfferFromSpeech, resolveCartLineByPhrase } from '../voice/posVoiceLogic.js';
```

(Keep whatever else the existing import line already pulls in; only add the three resolve/turn helpers. `parsePaymentMethod` is used inside `settleTurn`, not directly here.)

- [ ] **Step 2: Add the two new armed refs**

Next to the existing `awaitingPunchRef` declaration, add:

```javascript
  const awaitingSettleRef = useRef(null);   // null | { step, method?, tries }
  const awaitingCancelRef = useRef(false);  // armed full-order cancel confirm
```

- [ ] **Step 3: Handle the armed states at the top of `handleVoiceAction`**

In `handleVoiceAction`, immediately AFTER the existing `awaitingPunchRef` block (before the pending-variant block), insert:

```javascript
    // Armed settle: the next utterances drive method → confirm → payAndPunch.
    if (awaitingSettleRef.current) {
      const h2 = handlersRef.current;
      const r = settleTurn(awaitingSettleRef.current, transcript, { total: h2.total });
      awaitingSettleRef.current = r.state;
      if (r.settle) h2.payAndPunch?.(r.settle, null, {});
      if (r.openSheet) h2.openSettle?.();
      speak(r.say);
      return;
    }
    // Armed full-order cancel confirm.
    if (awaitingCancelRef.current) {
      if (isAffirmative(transcript)) {
        awaitingCancelRef.current = false;
        const h2 = handlersRef.current;
        h2.setCart?.([]); h2.setCharges?.([]); h2.setSelectedOfferId?.(null);
        playEarcon(660);
        speak('Order cancel kar diya');
        return;
      }
      if (isNegative(transcript)) { awaitingCancelRef.current = false; speak('Theek hai'); return; }
      return;
    }
```

- [ ] **Step 4: Add the new `case`s in the action switch**

In the `switch (action.action)` block, extend the existing `remove_line` case for `target:'last'` and add the new cases. Replace the current `case 'remove_line'` with:

```javascript
      case 'remove_line': {
        const line = action.target === 'last'
          ? h.cart?.[h.cart.length - 1]
          : h.cart?.find((c) => String(c.menuItemId) === String(action.itemId));
        if (!line) { speak(action.target === 'last' ? 'Cart khaali hai' : `${action.resolvedName || 'Ye item'} cart mein nahi hai`); break; }
        h.removeLine?.(line.menuItemId);
        playEarcon(660);
        speak(`${line.name} hata diya`);
        break;
      }
```

Then add, alongside the other cases (e.g. after `case 'punch'`):

```javascript
      case 'print':
      case 'confirm_settle': {
        if (!h.isCounter) { speak('Table pe screen se settle karo'); break; }
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        const r = settleTurn(null, transcript, { total: h.total, methodFromAction: action.method });
        awaitingSettleRef.current = r.state;
        speak(r.say);
        break;
      }
      case 'cancel_order': {
        if (!h.cart?.length) { speak('Cart pehle se khaali hai'); break; }
        awaitingCancelRef.current = true;
        speak('Poora order cancel kar doon? Haan ya na');
        break;
      }
      case 'apply_offer': {
        const res = resolveOfferFromSpeech(h.offers, action.phrase);
        if (res.offer) {
          h.setSelectedOfferId?.(res.offer._id);
          playEarcon();
          speak(`${res.offer.name || res.offer.label || 'Offer'} laga diya`);
        } else if (res.ambiguous) {
          speak(`${res.candidates.map((o) => o.name || o.label).slice(0, 3).join(' ya ')} — kaunsa?`);
        } else {
          const names = (res.offers || []).map((o) => o.name || o.label).filter(Boolean).slice(0, 4);
          speak(names.length ? `Offers: ${names.join(', ')}` : 'Koi offer nahi hai');
        }
        break;
      }
      case 'add_note': {
        if (!h.cart?.length) { speak('Cart khaali hai'); break; }
        const line = (action.itemPhrase && resolveCartLineByPhrase(h.cart, action.itemPhrase)) || h.cart[h.cart.length - 1];
        if (!line) { speak('Woh item cart mein nahi hai'); break; }
        h.setLineNote?.(line, action.note || '');
        playEarcon();
        speak(`${line.name} pe note: ${action.note || ''}`);
        break;
      }
```

- [ ] **Step 5: Expose the new handlers on `handlersRef.current`**

Extend the `handlersRef.current = { … }` assignment (currently ~line 1281) with the fields the new cases read:

```javascript
  handlersRef.current = { shown, add: handleItemTap, punch, onHold, onBack, fastOrderMode, fastKeys, menu, favorites, view, q, rawAdd: add, menuById, restaurantId, lastCartItemId, cart, total, needsPicker, removeLine, addPickedLine, setPickerItem, addModifierToLine, hold, setIsTakeaway, setIsDelivery, setShowDeliveryModal, setCustomerName, setCustomerPhone,
    isCounter: !target.tableId, payAndPunch, openSettle: () => setShowSettleSheet(true), setSelectedOfferId, offers, setLineNote, setCart, setCharges };
```

- [ ] **Step 6: Re-run the client helper suite (guards against a broken import/build)**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/`
Expected: PASS.

- [ ] **Step 7: Build the client to confirm the JSX/wiring compiles**

Run: `cd client && npx vite build`
Expected: build completes with no errors. (If the local machine's arch blocks the rollup/vite build, note it and rely on the Task 7 live round-trip on the running dev server instead — do not skip verification silently.)

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/spotmap/OrderScreen.jsx
git commit -m "feat(voice): wire settle/print/offer/cancel/note into counter OrderScreen"
```

---

## Task 7: Live round-trip verification on Sip & Kush

**Files:** none (verification only).

This is the behavioral acceptance gate for the client wiring (Task 6), which is not covered by unit tests. Run the real mic loop against the running dev stack pointed at Sip & Kush.

- [ ] **Step 1: Start the stack**

```bash
# terminal 1
cd server && npm run dev
# terminal 2
cd client && npm run dev
# terminal 3 (brain, for the ask fallback bubble; not required for these deterministic intents)
cd sling-agentic-module && source .venv/bin/activate && uvicorn src.app:app --port 8080 --reload
```

Log in as Sip & Kush, open the counter Fast POS (`/qsr-pos` or the spot-map counter OrderScreen), enable the mic (say "chotu").

- [ ] **Step 2: Drive a full order by voice and confirm each read-back**

Verify each, listening for the exact TTS and watching the screen:
- "chotu do cappuccino add karo" → 2 Cappuccino added (existing).
- "chotu flat 10 offer laga do" → offer selected chip lights; hears "… laga diya". (Use a real active Sip & Kush offer name.)
- "chotu cappuccino mein kam sugar" → the Cappuccino line shows Note: kam sugar; hears "Cappuccino pe note: kam sugar".
- "chotu ek cappuccino cancel karo" → one line removed; hears "… hata diya".
- "chotu hata do" → last line removed; hears "… hata diya".
- "chotu settle karo" → hears "Total ₹X. Cash, UPI ya card?" → say "cash" → hears "₹X rupees cash — settle kar doon? Haan ya na" → say "haan" → order settles + prints; cart clears.
- Re-add items, then "chotu poora order cancel karo" → "Poora order cancel kar doon? Haan ya na" → "haan" → cart clears, nothing punched.
- One-shot: "chotu cash se settle karo" → skips straight to the confirm read-back.

- [ ] **Step 3: Confirm no false triggers**

- "chotu order laga do" (punch) still punches, is NOT treated as an offer.
- "chotu chai mein adrak" adds/asks for chai, is NOT logged as a note.

- [ ] **Step 4: Checkpoint commit + memory update**

Per the repo's checkpoint habit: push the branch to its own remote and update `project_sling_unified_voice.md` memory with B.2 status.

```bash
git push origin sling-kds-voice
```

---

## Self-Review

**Spec coverage:**
- Settle (voice-complete, method + armed confirm) → Task 1 (grammar/action) + Task 5 (`settleTurn`) + Task 6 (wiring). ✓
- Print = alias to settle → Task 6 `case 'print'` falls through to `confirm_settle`. ✓
- Apply offer (fuzzy name/code, ambiguous/none read-back, no confirm) → Task 3 + Task 5 (`resolveOfferFromSpeech`) + Task 6. ✓
- Cancel single item (existing), bare/last line, full-order (armed) with disambiguation ordering → Task 2 + Task 6. ✓
- Add note (item-scoped else last line, cue-gated) → Task 4 + Task 5 (`resolveCartLineByPhrase`) + Task 6. ✓
- Money/destructive armed confirm mirroring armed-punch → Task 5/6. ✓
- Guards (empty cart, dine-in fallback, method re-ask → sheet) → `settleTurn` + Task 6 cases. ✓
- Deterministic only, no LLM → new intents never enter the `detMissed && llm` path (not 'none'/'clarify'/'add_multi'). ✓
- Pilot Sip & Kush only → Task 7. ✓

**Placeholder scan:** No TBD/TODO; every code step shows full code; no "handle edge cases" hand-waves.

**Type consistency:** Field names threaded consistently — `method` (settle), `target:'last'` (remove), `phrase` (apply_offer action) vs `itemPhrase` (grammar/ctx), `note` + `itemPhrase` (add_note). `settleTurn` return keys (`state`/`say`/`settle`/`openSheet`/`done`) match Task 6 usage. `handlersRef` keys added (`isCounter`, `payAndPunch`, `openSettle`, `setSelectedOfferId`, `offers`, `setLineNote`, `setCart`, `setCharges`) all match the reads in the new cases. `resolveOfferFromSpeech` returns `{offer}|{ambiguous,candidates}|{none,offers}` — consumed exactly in Task 6 `apply_offer`.

**Note on `apply_offer` field name:** grammar/ctx use `itemPhrase`; `intentToAction` renames to `phrase` on the action; Task 6 reads `action.phrase`. Intentional and consistent.
