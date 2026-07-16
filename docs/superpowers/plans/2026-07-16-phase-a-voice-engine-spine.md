# Phase A — Voice Engine Spine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generalize the kitchen-only voice engine into a surface-tagged spine (kitchen + floor), add a real Sarvam streaming transport alongside batch, wire two real intents end-to-end (kitchen `done` + floor `add_item`), and build a measurement harness that reports real latency + cost + item-resolution accuracy.

**Architecture:** Everything sits behind the existing `voiceProvider` contract so the kitchen path never regresses and providers stay swappable. Pure, dependency-free units (`commandGrammar`, `menuIndex`, `arbitration`, `intentToAction`) are unit-tested against the mock provider in CI. The real Sarvam streaming provider + measurement harness run manually with the API key (not in CI).

**Tech Stack:** Node.js ESM (`"type": "module"`), `node --test` (built-in test runner), Sarvam AI STT (`saaras:v3` codemix, batch multipart + WebSocket streaming), `ws` for the WebSocket client.

## Global Constraints

- **ESM only** — `import`/`export`, never `require`. Server is `"type": "module"`.
- **Test runner:** `node --test`. Server tests needing MongoMemoryServer require `MONGOMS_ARCH=arm64` on this Mac — but every test in this plan is pure (no DB), so that env var is not needed here.
- **No LLM in Phase A resolution** — item resolution is exact + fuzzy string match only.
- **Kitchen regression is sacred** — the 39 existing voice tests in `server/src/services/voice/__tests__/` MUST stay green after every task.
- **Purity rule** — `commandGrammar.js`, `menuIndex.js`, `arbitration.js`, `intentToAction.js` stay pure (no I/O, no server imports) so they can later be exported to the client for local matching (parent spec §9a Lever 1).
- **Working dir** for all commands: `/Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/sling-kds-voice/server`
- **Commit style** — end messages with the standard Co-Authored-By trailer. Local commits only; NEVER push to origin (standing order).
- **Parent spec:** `docs/superpowers/specs/2026-07-16-phase-a-voice-engine-spine-design.md`.

---

### Task 0: Environment setup + baseline green

**Files:** none (setup only)

**Interfaces:**
- Consumes: nothing
- Produces: a working `.env` with `SARVAM_API_KEY`; a confirmed-green voice test baseline

- [ ] **Step 1: Copy the env file into this worktree**

The `sling-kds-voice` worktree has no `.env` (gitignored). Copy from the main repo:

```bash
cp /Users/dashdub/Documents/SaaS/restrobomb.nosync/server/.env /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/sling-kds-voice/server/.env
```

- [ ] **Step 2: Verify the Sarvam key is present (name only, not value)**

Run: `grep -c SARVAM_API_KEY /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/sling-kds-voice/server/.env`
Expected: `1`

- [ ] **Step 3: Run the existing voice tests to establish the green baseline**

Run: `node --test /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/sling-kds-voice/server/src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected:
```
# tests 39
# pass 39
# fail 0
```

- [ ] **Step 4: Commit (env is gitignored, so this is a no-op checkpoint — skip if nothing to add)**

No commit needed; this task only prepares the workspace.

---

### Task 1: Rename `voiceSession.js` → `intentToAction.js`

The file is misnamed — it contains the pure `intentToAction` mapper, not session logic. Rename it before adding the real session/arbitration concept, so `arbitration.js` (Task 6) can own the session word cleanly. Only the test file imports it; `voiceRouter.js` and `README.md` mention it in prose.

**Files:**
- Rename: `src/services/voice/voiceSession.js` → `src/services/voice/intentToAction.js`
- Rename: `src/services/voice/__tests__/voiceSession.test.js` → `src/services/voice/__tests__/intentToAction.test.js`
- Modify: `src/services/voice/__tests__/intentToAction.test.js:3` (import path)
- Modify: `src/services/voice/voiceRouter.js:7` (comment)
- Modify: `src/services/voice/README.md:27` (doc line)

**Interfaces:**
- Consumes: nothing
- Produces: `intentToAction(intent, ctx)` from `src/services/voice/intentToAction.js` — unchanged signature, new path.

- [ ] **Step 1: Move the two files with git**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/sling-kds-voice/server
git mv src/services/voice/voiceSession.js src/services/voice/intentToAction.js
git mv src/services/voice/__tests__/voiceSession.test.js src/services/voice/__tests__/intentToAction.test.js
```

- [ ] **Step 2: Fix the import in the test file**

In `src/services/voice/__tests__/intentToAction.test.js` line 3, change:
```js
import { intentToAction } from '../voiceSession.js';
```
to:
```js
import { intentToAction } from '../intentToAction.js';
```

- [ ] **Step 3: Fix the prose reference in voiceRouter.js**

In `src/services/voice/voiceRouter.js` line 7, change `voiceSession.intentToAction` to `intentToAction`.

- [ ] **Step 4: Fix the README line**

In `src/services/voice/README.md` line 27, change `` **`voiceSession.js`** `` to `` **`intentToAction.js`** ``.

- [ ] **Step 5: Run the renamed test to verify green**

Run: `node --test src/services/voice/__tests__/intentToAction.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass, 0 fail.

- [ ] **Step 6: Run the full voice suite to confirm no breakage**

Run: `node --test src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: `# tests 39 / # pass 39 / # fail 0`

- [ ] **Step 7: Commit**

```bash
git add -A src/services/voice
git commit -m "refactor(voice): rename voiceSession.js → intentToAction.js (it is the pure mapper)"
```

---

### Task 2: Surface-tag the command grammar

Generalize `matchCommand` to take a `surface` and only match that surface's intents. Kitchen intents get `surface:'kitchen'`. Add floor fixed-command intents (`query_total`, `punch`, `settle`, `print`, `query_order`) tagged `surface:'floor'`. `add_item` is parametric (not a fixed phrase) and handled as a floor fallback parse.

**Files:**
- Modify: `src/services/voice/commandGrammar.js`
- Test: `src/services/voice/__tests__/commandGrammar.test.js` (existing — add cases)

**Interfaces:**
- Consumes: nothing
- Produces:
  - `matchCommand(transcript, { surface = 'kitchen' } = {})` → `{ intent, matched }` | `{ intent: null }` | `{ intent: null, suppressed: 'negation' }` | for add_item: `{ intent: 'add_item', qty, itemPhrase }`
  - `parseAddItem(tokens)` → `{ qty, itemPhrase }` | `null` (exported for unit test)
  - `NUMBER_WORDS` map (exported for reuse/test)

- [ ] **Step 1: Write failing tests for surface-gating and add_item parse**

Add to `src/services/voice/__tests__/commandGrammar.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommand, parseAddItem } from '../commandGrammar.js';

test('kitchen intent matches under kitchen surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'kitchen' }).intent, 'done');
});

test('kitchen intent does NOT match under floor surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'floor' }).intent, null);
});

test('floor fixed command matches under floor surface only', () => {
  assert.equal(matchCommand('total kitna hua', { surface: 'floor' }).intent, 'query_total');
  assert.equal(matchCommand('total kitna hua', { surface: 'kitchen' }).intent, null);
});

test('default surface is kitchen (back-compat with existing callers)', () => {
  assert.equal(matchCommand('ho gaya').intent, 'done');
});

test('parseAddItem extracts leading Hindi number word + item phrase', () => {
  assert.deepEqual(parseAddItem(['do', 'cappuccino']), { qty: 2, itemPhrase: 'cappuccino' });
});

test('parseAddItem defaults qty to 1 when no number word', () => {
  assert.deepEqual(parseAddItem(['veg', 'pizza']), { qty: 1, itemPhrase: 'veg pizza' });
});

test('parseAddItem handles digit quantities', () => {
  assert.deepEqual(parseAddItem(['3', 'samosa']), { qty: 3, itemPhrase: 'samosa' });
});

test('parseAddItem returns null on empty tokens', () => {
  assert.equal(parseAddItem([]), null);
});

test('add_item is the floor fallback when no fixed command matches', () => {
  const r = matchCommand('do cappuccino', { surface: 'floor' });
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 2);
  assert.equal(r.itemPhrase, 'cappuccino');
});

test('add_item does NOT fire on kitchen surface', () => {
  assert.equal(matchCommand('do cappuccino', { surface: 'kitchen' }).intent, null);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/commandGrammar.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAILs (no `parseAddItem` export, `matchCommand` ignores surface).

- [ ] **Step 3: Rewrite `commandGrammar.js` with surface tags + add_item parse**

Replace the contents of `src/services/voice/commandGrammar.js` with:

```js
/**
 * Deterministic Hinglish command grammar — pure, no I/O, no LLM.
 * Surface-tagged: each intent belongs to one surface ('kitchen' | 'floor').
 * matchCommand(transcript, { surface }) matches only that surface's intents.
 * add_item is parametric (qty + item phrase), handled as a floor fallback.
 */
const GRAMMAR = [
  // Kitchen (existing — unchanged phrases)
  { intent: 'done', surface: 'kitchen', phrases: ['ho gaya', 'hogaya', 'ho gya', 'ban gaya', 'bangaya', 'bn gaya', 'tayyar', 'khatam', 'done', 'ready', 'complete'] },
  { intent: 'next', surface: 'kitchen', phrases: ['next karo', 'next', 'agla', 'aage', 'aagey'] },
  { intent: 'repeat', surface: 'kitchen', phrases: ['repeat karo', 'repeat', 'phir se', 'phirse', 'dobara', 'dubara', 'wapas bolo'] },
  { intent: 'hold', surface: 'kitchen', phrases: ['rok do', 'rokdo', 'ruk jao', 'ruko', 'hold', 'wait', 'thodi der'] },
  { intent: 'skip', surface: 'kitchen', phrases: ['skip karo', 'skip', 'chhod do', 'chod do', 'chhodo', 'rehne do'] },
  // Floor fixed commands (new — parametric add_item is handled separately below)
  { intent: 'query_total', surface: 'floor', phrases: ['total kitna hua', 'total kitna', 'kitne ka hua', 'kitna hua', 'total'] },
  { intent: 'query_order', surface: 'floor', phrases: ['kya hai order', 'order mein kya hai', 'kya kya hai'] },
  { intent: 'punch', surface: 'floor', phrases: ['punch karo', 'punch kar do', 'punch', 'kitchen bhejo', 'kitchen bhej do'] },
  { intent: 'settle', surface: 'floor', phrases: ['settle karo', 'settle', 'bill settle', 'payment le lo'] },
  { intent: 'print', surface: 'floor', phrases: ['bill nikaalo', 'bill nikaal', 'print karo', 'print', 'bill do'] },
];

const NEGATIONS = new Set(['nahi', 'nahin', 'nai', 'not', 'mat', 'incomplete']);

export const NUMBER_WORDS = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  che: 6, chah: 6, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
};

function normalize(transcript) {
  return String(transcript || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function phraseInTokens(phraseTokens, toks) {
  for (let i = 0; i + phraseTokens.length <= toks.length; i++) {
    let ok = true;
    for (let j = 0; j < phraseTokens.length; j++) {
      if (toks[i + j] !== phraseTokens[j]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Parse an add-item utterance: an optional leading quantity (Hindi number word
 * or digit), then the remaining tokens as the item phrase.
 * Returns { qty, itemPhrase } or null if there is nothing to add.
 */
export function parseAddItem(tokens) {
  if (!tokens || tokens.length === 0) return null;
  let qty = 1;
  let rest = tokens;
  const first = tokens[0];
  if (NUMBER_WORDS[first] != null) {
    qty = NUMBER_WORDS[first];
    rest = tokens.slice(1);
  } else if (/^\d+$/.test(first)) {
    qty = parseInt(first, 10);
    rest = tokens.slice(1);
  }
  const itemPhrase = rest.join(' ').trim();
  if (!itemPhrase) return null;
  return { qty, itemPhrase };
}

export function matchCommand(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { intent: null };
  const toks = text.split(' ');
  const negated = toks.some((t) => NEGATIONS.has(t));
  for (const { intent, surface: s, phrases } of GRAMMAR) {
    if (s !== surface) continue;
    for (const p of phrases) {
      if (phraseInTokens(p.split(' '), toks)) {
        if (intent === 'done' && negated) return { intent: null, suppressed: 'negation' };
        return { intent, matched: p };
      }
    }
  }
  // Floor-only parametric fallback: treat leftover speech as an item to add.
  if (surface === 'floor') {
    const parsed = parseAddItem(toks);
    if (parsed) return { intent: 'add_item', qty: parsed.qty, itemPhrase: parsed.itemPhrase };
  }
  return { intent: null };
}
```

- [ ] **Step 4: Run the grammar tests to verify pass**

Run: `node --test src/services/voice/__tests__/commandGrammar.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass, 0 fail.

- [ ] **Step 5: Run the full voice suite (kitchen regression)**

Run: `node --test src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: `# fail 0` (total count now higher than 39 due to new tests).

- [ ] **Step 6: Commit**

```bash
git add src/services/voice/commandGrammar.js src/services/voice/__tests__/commandGrammar.test.js
git commit -m "feat(voice): surface-tag command grammar + parametric add_item parse"
```

---

### Task 3: Make the router surface-aware

`routeUtterance` must accept a `surface`, pass it to `matchCommand`, and carry `add_item` parameters through. Kitchen behavior with no surface arg stays identical.

**Files:**
- Modify: `src/services/voice/voiceRouter.js`
- Test: `src/services/voice/__tests__/voiceRouter.test.js` (existing — add cases)

**Interfaces:**
- Consumes: `matchCommand(transcript, { surface })` from Task 2
- Produces: `routeUtterance(transcript, { surface = 'kitchen' } = {})` →
  - `{ kind: 'command', intent }` (fixed command; for add_item also `{ qty, itemPhrase }`)
  - `{ kind: 'question', question }` | `{ kind: 'wake' }` | `{ kind: 'unknown', text }` | `{ kind: 'none' }`

- [ ] **Step 1: Write failing tests**

Add to `src/services/voice/__tests__/voiceRouter.test.js`:

```js
test('router passes surface through to grammar (floor add_item)', () => {
  const r = routeUtterance('do cappuccino', { surface: 'floor' });
  assert.equal(r.kind, 'command');
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 2);
  assert.equal(r.itemPhrase, 'cappuccino');
});

test('router default surface is kitchen (back-compat)', () => {
  const r = routeUtterance('ho gaya');
  assert.equal(r.kind, 'command');
  assert.equal(r.intent, 'done');
});

test('floor unmatched-but-parseable speech becomes add_item, not unknown', () => {
  assert.equal(routeUtterance('paneer tikka', { surface: 'floor' }).intent, 'add_item');
});
```

(Ensure the file imports `routeUtterance`, `test`, and `assert` at the top — they already exist in this test file.)

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/voiceRouter.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (surface ignored; add_item params absent).

- [ ] **Step 3: Update `routeUtterance` to thread surface + params**

In `src/services/voice/voiceRouter.js`, replace the `routeUtterance` function with:

```js
export function routeUtterance(transcript, { surface = 'kitchen' } = {}) {
  const text = normalize(transcript);
  if (!text) return { kind: 'none' };

  const wake = WAKE_WORDS.find((w) => text === w || text.startsWith(`${w} `) || text.includes(` ${w} `));
  if (wake) {
    const question = text.replace(wake, '').replace(/\s+/g, ' ').trim();
    if (!question) return { kind: 'wake' };
    const inner = matchCommand(question, { surface });
    if (inner.intent) return { kind: 'command', ...inner };
    return { kind: 'question', question };
  }

  const cmd = matchCommand(text, { surface });
  if (cmd.intent) return { kind: 'command', ...cmd };
  return { kind: 'unknown', text };
}
```

(Spreading `...cmd` carries `intent`, and for add_item also `qty`/`itemPhrase`, into the result.)

- [ ] **Step 4: Run router tests to verify pass**

Run: `node --test src/services/voice/__tests__/voiceRouter.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 5: Full voice suite regression**

Run: `node --test src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: `# fail 0`.

- [ ] **Step 6: Commit**

```bash
git add src/services/voice/voiceRouter.js src/services/voice/__tests__/voiceRouter.test.js
git commit -m "feat(voice): make router surface-aware + carry add_item params"
```

---

### Task 4: Menu index (item resolution)

A pure module that builds a normalized name→item lookup from a restaurant's menu and resolves a spoken phrase to an item, exact-first then fuzzy. No LLM.

**Files:**
- Create: `src/services/voice/menuIndex.js`
- Test: `src/services/voice/__tests__/menuIndex.test.js`

**Interfaces:**
- Consumes: an array of menu items shaped `{ _id, name, priceVariants?: [{ key, label }] }`
- Produces:
  - `buildMenuIndex(items)` → `{ resolve(phrase) }`
  - `resolve(phrase)` → `{ itemId, name, score, variantKey? }` (score 1.0 exact, <1 fuzzy) | `{ miss: true, candidates }` when ambiguous/none

- [ ] **Step 1: Write failing tests**

Create `src/services/voice/__tests__/menuIndex.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuIndex } from '../menuIndex.js';

const ITEMS = [
  { _id: 'a1', name: 'Cappuccino' },
  { _id: 'a2', name: 'Veg Pizza', priceVariants: [{ key: 'reg', label: 'Regular' }, { key: 'lg', label: 'Large' }] },
  { _id: 'a3', name: 'Masala Chai' },
  { _id: 'a4', name: 'Cold Coffee' },
];

test('exact match resolves with score 1', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('cappuccino');
  assert.equal(r.itemId, 'a1');
  assert.equal(r.score, 1);
});

test('case/space-insensitive exact match', () => {
  const idx = buildMenuIndex(ITEMS);
  assert.equal(idx.resolve('  VEG   pizza ').itemId, 'a2');
});

test('fuzzy match resolves a near-miss transcript', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('capuchino'); // one-letter STT error
  assert.equal(r.itemId, 'a1');
  assert.ok(r.score < 1 && r.score >= 0.7);
});

test('unresolvable phrase returns a miss', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('biryani');
  assert.equal(r.miss, true);
});

test('empty phrase returns a miss', () => {
  const idx = buildMenuIndex(ITEMS);
  assert.equal(idx.resolve('').miss, true);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/menuIndex.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `menuIndex.js`**

Create `src/services/voice/menuIndex.js`:

```js
/**
 * Pure menu-item resolver for voice add_item. Exact match first, then fuzzy
 * (normalized Levenshtein). No LLM, no I/O. Fuzzy threshold is deliberately
 * conservative — a wrong item on a bill is worse than a miss (which re-prompts).
 */
const FUZZY_THRESHOLD = 0.7;

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j];
  }
  return prev[n];
}

function similarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

export function buildMenuIndex(items = []) {
  const entries = items
    .filter((it) => it && it.name)
    .map((it) => ({ itemId: it._id, name: it.name, norm: norm(it.name) }));
  const byNorm = new Map(entries.map((e) => [e.norm, e]));

  function resolve(phrase) {
    const p = norm(phrase);
    if (!p) return { miss: true, candidates: [] };
    const exact = byNorm.get(p);
    if (exact) return { itemId: exact.itemId, name: exact.name, score: 1 };
    let best = null;
    let bestScore = 0;
    for (const e of entries) {
      const s = similarity(p, e.norm);
      if (s > bestScore) { bestScore = s; best = e; }
    }
    if (best && bestScore >= FUZZY_THRESHOLD) {
      return { itemId: best.itemId, name: best.name, score: Number(bestScore.toFixed(3)) };
    }
    return { miss: true, candidates: best ? [{ name: best.name, score: Number(bestScore.toFixed(3)) }] : [] };
  }

  return { resolve };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test src/services/voice/__tests__/menuIndex.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/services/voice/menuIndex.js src/services/voice/__tests__/menuIndex.test.js
git commit -m "feat(voice): pure menu-index item resolver (exact + conservative fuzzy)"
```

---

### Task 5: Floor action descriptors in `intentToAction`

Extend the pure mapper with floor intents. `add_item` produces an `add_line` descriptor carrying the resolved item; a resolution miss produces a `clarify` descriptor (no silent wrong-item). Kitchen cases stay byte-identical.

**Files:**
- Modify: `src/services/voice/intentToAction.js`
- Test: `src/services/voice/__tests__/intentToAction.test.js` (add cases)

**Interfaces:**
- Consumes: router output `{ intent, qty, itemPhrase }`, a `resolve` function from Task 4, and `ctx`
- Produces: `intentToAction(intent, ctx)` unchanged for kitchen; new floor cases:
  - `add_item` (ctx `{ qty, resolved }`) → `{ action: 'add_line', itemId, qty }` or `{ action: 'clarify', reason: 'unresolved_item', phrase }`
  - `query_total` → `{ action: 'speak_total' }`
  - `query_order` → `{ action: 'speak_order' }`
  - `punch` → `{ action: 'punch' }`
  - `settle` → `{ action: 'confirm_settle' }` (money → confirm, per parent §4.3)
  - `print` → `{ action: 'print' }`

- [ ] **Step 1: Write failing tests**

Add to `src/services/voice/__tests__/intentToAction.test.js`:

```js
test('add_item with a resolved item → add_line', () => {
  const r = intentToAction('add_item', { qty: 2, resolved: { itemId: 'a1', name: 'Cappuccino', score: 1 } });
  assert.deepEqual(r, { action: 'add_line', itemId: 'a1', qty: 2 });
});

test('add_item with a miss → clarify (never a silent wrong item)', () => {
  const r = intentToAction('add_item', { qty: 1, resolved: { miss: true }, itemPhrase: 'biryani' });
  assert.equal(r.action, 'clarify');
  assert.equal(r.reason, 'unresolved_item');
});

test('settle is a money action → confirm_settle, not settle', () => {
  assert.equal(intentToAction('settle', {}).action, 'confirm_settle');
});

test('query_total → speak_total', () => {
  assert.equal(intentToAction('query_total', {}).action, 'speak_total');
});

test('kitchen done still maps to mark_ready (regression)', () => {
  assert.deepEqual(intentToAction('done', { currentOrderId: 'o1' }), { action: 'mark_ready', orderId: 'o1' });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/intentToAction.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (floor cases return `{ action: 'none', reason: 'unrecognized' }`).

- [ ] **Step 3: Add floor cases to `intentToAction.js`**

In `src/services/voice/intentToAction.js`, replace the `switch` with (keeping kitchen cases exactly as they are and adding floor cases before `default`):

```js
export function intentToAction(intent, ctx = {}) {
  const { currentOrderId, qty, resolved, itemPhrase } = ctx;
  switch (intent) {
    // Kitchen (unchanged)
    case 'done':
      return currentOrderId ? { action: 'mark_ready', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'next':
      return { action: 'callout_next' };
    case 'repeat':
      return { action: 'callout_repeat' };
    case 'hold':
      return currentOrderId ? { action: 'hold', orderId: currentOrderId } : { action: 'none', reason: 'no_current_order' };
    case 'skip':
      return { action: 'skip' };
    // Floor
    case 'add_item':
      if (resolved && !resolved.miss && resolved.itemId) {
        return { action: 'add_line', itemId: resolved.itemId, qty: qty || 1 };
      }
      return { action: 'clarify', reason: 'unresolved_item', phrase: itemPhrase || '' };
    case 'query_total':
      return { action: 'speak_total' };
    case 'query_order':
      return { action: 'speak_order' };
    case 'punch':
      return { action: 'punch' };
    case 'settle':
      return { action: 'confirm_settle' }; // money → read-back + confirm (parent §4.3)
    case 'print':
      return { action: 'print' };
    default:
      return { action: 'none', reason: 'unrecognized' };
  }
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test src/services/voice/__tests__/intentToAction.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 5: Full voice suite regression**

Run: `node --test src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: `# fail 0`.

- [ ] **Step 6: Commit**

```bash
git add src/services/voice/intentToAction.js src/services/voice/__tests__/intentToAction.test.js
git commit -m "feat(voice): floor action descriptors (add_line/clarify/confirm_settle/…)"
```

---

### Task 6: Per-device single-listener arbitration

A pure in-memory registry enforcing one active voice listener per device, keyed by `(restaurantId, deviceId)`, with the owning `surface` recorded. This is the §5 model. Live cross-device handoff testing is Phase B; here it is a unit-tested module.

**Files:**
- Create: `src/services/voice/arbitration.js`
- Test: `src/services/voice/__tests__/arbitration.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `createArbitrationRegistry()` → `{ acquire, release, isOwner, currentOwner }`
  - `acquire({ restaurantId, deviceId, surface })` → `{ ok: true }` | `{ ok: false, heldBy }`
  - `release({ restaurantId, deviceId, surface })` → `{ ok: true }` | `{ ok: false }`
  - `isOwner({ restaurantId, deviceId, surface })` → boolean
  - `currentOwner({ restaurantId, deviceId })` → surface | null

- [ ] **Step 1: Write failing tests**

Create `src/services/voice/__tests__/arbitration.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArbitrationRegistry } from '../arbitration.js';

const R = 'r1', D = 'dev1';

test('first acquire on a device succeeds and owns it', () => {
  const reg = createArbitrationRegistry();
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
  assert.equal(reg.isOwner({ restaurantId: R, deviceId: D, surface: 'floor' }), true);
});

test('a second surface cannot acquire the same device while held', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  const r = reg.acquire({ restaurantId: R, deviceId: D, surface: 'kitchen' });
  assert.equal(r.ok, false);
  assert.equal(r.heldBy, 'floor');
});

test('release frees the device for another surface', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.deepEqual(reg.release({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'kitchen' }), { ok: true });
});

test('a non-owner surface cannot release the device', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.equal(reg.release({ restaurantId: R, deviceId: D, surface: 'kitchen' }).ok, false);
});

test('re-acquire by the same surface is idempotent', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
});

test('different devices never contend', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: 'devA', surface: 'floor' });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: 'devB', surface: 'kitchen' }), { ok: true });
});

test('currentOwner reports the holding surface or null', () => {
  const reg = createArbitrationRegistry();
  assert.equal(reg.currentOwner({ restaurantId: R, deviceId: D }), null);
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.equal(reg.currentOwner({ restaurantId: R, deviceId: D }), 'floor');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/arbitration.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `arbitration.js`**

Create `src/services/voice/arbitration.js`:

```js
/**
 * Per-device single-listener arbitration (parent spec §5). Pure, in-memory.
 * One active voice listener per (restaurantId, deviceId); the owning surface is
 * recorded. Cross-device coordination is by socket events elsewhere — this
 * registry only guarantees a single owner per physical device.
 */
export function createArbitrationRegistry() {
  const owners = new Map(); // key `${restaurantId}::${deviceId}` -> surface

  const key = (restaurantId, deviceId) => `${restaurantId}::${deviceId}`;

  function acquire({ restaurantId, deviceId, surface }) {
    const k = key(restaurantId, deviceId);
    const held = owners.get(k);
    if (held && held !== surface) return { ok: false, heldBy: held };
    owners.set(k, surface);
    return { ok: true };
  }

  function release({ restaurantId, deviceId, surface }) {
    const k = key(restaurantId, deviceId);
    if (owners.get(k) !== surface) return { ok: false };
    owners.delete(k);
    return { ok: true };
  }

  function isOwner({ restaurantId, deviceId, surface }) {
    return owners.get(key(restaurantId, deviceId)) === surface;
  }

  function currentOwner({ restaurantId, deviceId }) {
    return owners.get(key(restaurantId, deviceId)) || null;
  }

  return { acquire, release, isOwner, currentOwner };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test src/services/voice/__tests__/arbitration.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/services/voice/arbitration.js src/services/voice/__tests__/arbitration.test.js
git commit -m "feat(voice): per-device single-listener arbitration registry (§5 model)"
```

---

### Task 7: Latency + cost metrics

A pure recorder for per-stage timings, with a `summarize()` that produces p50/p95 latency-from-end-of-speech and an estimated ₹/utterance from a configurable rate. Timestamps are injected (never `Date.now()` inside — keeps it testable and satisfies the workflow no-clock rule).

**Files:**
- Create: `src/services/voice/metrics/voiceLatency.js`
- Test: `src/services/voice/__tests__/voiceLatency.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `createLatencyRecorder({ sttRatePerHour = 30 } = {})` → `{ record, summarize, rows }`
  - `record({ transport, surface, endOfSpeechMs, feedbackMs, sttMs, audioSeconds })` — appends a row; total latency = `feedbackMs - endOfSpeechMs`
  - `summarize()` → `{ byTransport: { [t]: { count, p50, p95, estRupeesPerUtterance } } }`

- [ ] **Step 1: Write failing tests**

Create `src/services/voice/__tests__/voiceLatency.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLatencyRecorder } from '../metrics/voiceLatency.js';

test('summarize computes per-transport p50 latency from end-of-speech', () => {
  const rec = createLatencyRecorder();
  // three batch utterances: 600, 800, 1000 ms total latency
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 600, audioSeconds: 2 });
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 800, audioSeconds: 2 });
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 1000, audioSeconds: 2 });
  const s = rec.summarize();
  assert.equal(s.byTransport.batch.count, 3);
  assert.equal(s.byTransport.batch.p50, 800);
});

test('estimated rupees per utterance uses the STT rate and audio seconds', () => {
  const rec = createLatencyRecorder({ sttRatePerHour: 30 });
  rec.record({ transport: 'stream', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 300, audioSeconds: 3600 });
  // 3600s = 1 hour → ₹30
  assert.equal(rec.summarize().byTransport.stream.estRupeesPerUtterance, 30);
});

test('rows accumulate what was recorded', () => {
  const rec = createLatencyRecorder();
  rec.record({ transport: 'batch', surface: 'kitchen', endOfSpeechMs: 0, feedbackMs: 500, audioSeconds: 1 });
  assert.equal(rec.rows.length, 1);
  assert.equal(rec.rows[0].totalMs, 500);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test src/services/voice/__tests__/voiceLatency.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `metrics/voiceLatency.js`**

Create `src/services/voice/metrics/voiceLatency.js`:

```js
/**
 * Pure latency + cost recorder for the voice measurement harness (Phase A).
 * Timestamps are passed in (never read from the clock here) so it is fully
 * testable and deterministic. Total latency is measured from end-of-speech to
 * user-perceivable feedback — the number that matters (parent spec §9a).
 */
function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  const idx = Math.ceil((p / 100) * sortedAsc.length) - 1;
  return sortedAsc[Math.min(Math.max(idx, 0), sortedAsc.length - 1)];
}

export function createLatencyRecorder({ sttRatePerHour = 30 } = {}) {
  const rows = [];

  function record({ transport, surface, endOfSpeechMs, feedbackMs, sttMs = null, audioSeconds = 0 }) {
    rows.push({
      transport, surface,
      totalMs: feedbackMs - endOfSpeechMs,
      sttMs, audioSeconds,
    });
  }

  function summarize() {
    const byTransport = {};
    const groups = new Map();
    for (const r of rows) {
      if (!groups.has(r.transport)) groups.set(r.transport, []);
      groups.get(r.transport).push(r);
    }
    for (const [transport, grp] of groups) {
      const lat = grp.map((r) => r.totalMs).sort((a, b) => a - b);
      const avgAudio = grp.reduce((s, r) => s + r.audioSeconds, 0) / grp.length;
      byTransport[transport] = {
        count: grp.length,
        p50: percentile(lat, 50),
        p95: percentile(lat, 95),
        estRupeesPerUtterance: Number(((avgAudio / 3600) * sttRatePerHour).toFixed(4)),
      };
    }
    return { byTransport };
  }

  return { record, summarize, rows };
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test src/services/voice/__tests__/voiceLatency.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/services/voice/metrics/voiceLatency.js src/services/voice/__tests__/voiceLatency.test.js
git commit -m "feat(voice): pure latency+cost recorder with p50/p95 + ₹/utterance"
```

---

### Task 8: Sarvam streaming transport (`transcribeStream`)

Add a WebSocket streaming implementation to the Sarvam provider, alongside the existing batch `transcribe`. This is the net-new transport the measurement compares. **Runs only against the real API** — its "test" is a smoke assertion of shape with a mocked WebSocket, plus manual verification in the harness (Task 9). Requires the `ws` package.

**Files:**
- Modify: `src/services/voice/providers/sarvam.js`
- Test: `src/services/voice/__tests__/sarvamStream.test.js` (shape test with an injected fake socket)

**Interfaces:**
- Consumes: `SARVAM_API_KEY`, an injectable `WebSocketImpl` (defaults to `ws`)
- Produces: on the provider object, `transcribeStream(audioChunks, opts)` → `AsyncIterable<{ transcript, isFinal }>` (matches the `voiceProvider` contract)

- [ ] **Step 1: Ensure the `ws` dependency is available**

Run: `node -e "import('ws').then(()=>console.log('ws OK')).catch(()=>{console.log('ws MISSING');process.exit(1)})"`
If it prints `ws MISSING`, run: `npm install ws`
Expected: `ws OK` (it is already a transitive dep of socket.io, but install pins it directly).

- [ ] **Step 2: Write the shape test with an injected fake WebSocket**

Create `src/services/voice/__tests__/sarvamStream.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSarvamProvider } from '../providers/sarvam.js';

// Minimal fake WS: replays scripted server messages, records what was sent.
function makeFakeWs(scriptedMessages) {
  return class FakeWs {
    constructor() {
      this.sent = [];
      this.listeners = {};
      queueMicrotask(() => this.emit('open'));
      queueMicrotask(() => {
        for (const m of scriptedMessages) this.emit('message', Buffer.from(JSON.stringify(m)));
        this.emit('close');
      });
    }
    on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return this; }
    emit(ev, ...a) { (this.listeners[ev] || []).forEach((fn) => fn(...a)); }
    send(data) { this.sent.push(data); }
    close() { this.emit('close'); }
  };
}

test('transcribeStream yields partial then final transcripts from server frames', async () => {
  const FakeWs = makeFakeWs([
    { transcript: 'do', type: 'partial' },
    { transcript: 'do cappuccino', type: 'final' },
  ]);
  const provider = createSarvamProvider({ apiKey: 'test-key', WebSocketImpl: FakeWs });
  const out = [];
  for await (const chunk of provider.transcribeStream((async function* () { yield Buffer.from([0, 0]); })())) {
    out.push(chunk);
  }
  assert.equal(out.at(-1).transcript, 'do cappuccino');
  assert.equal(out.at(-1).isFinal, true);
});
```

- [ ] **Step 3: Run to verify failure**

Run: `node --test src/services/voice/__tests__/sarvamStream.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: FAIL (`transcribeStream` not a function).

- [ ] **Step 4: Add `transcribeStream` to `providers/sarvam.js`**

In `src/services/voice/providers/sarvam.js`, update the factory to accept `WebSocketImpl` and return a `transcribeStream`. Add near the top:

```js
const SARVAM_STT_WS_URL = 'wss://api.sarvam.ai/speech-to-text/ws';
```

Add this inside `createSarvamProvider`, and include `transcribeStream` in the returned object (also accept `WebSocketImpl` in the destructured params, defaulting to the `ws` package):

```js
  async function* transcribeStream(audioChunks, { model: m = model, mode: md = mode } = {}) {
    const WsImpl = WebSocketImpl || (await import('ws')).WebSocket;
    const url = `${SARVAM_STT_WS_URL}?model=${encodeURIComponent(m)}${md ? `&mode=${encodeURIComponent(md)}` : ''}`;
    const ws = new WsImpl(url, { headers: { 'api-subscription-key': apiKey } });

    const queue = [];
    let resolveNext = null;
    let done = false;
    const push = (v) => { if (resolveNext) { resolveNext(v); resolveNext = null; } else queue.push(v); };

    ws.on('open', async () => {
      try {
        for await (const chunk of audioChunks) ws.send(chunk);
      } finally {
        try { ws.close(); } catch { /* already closing */ }
      }
    });
    ws.on('message', (data) => {
      let msg; try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg && typeof msg.transcript === 'string') {
        push({ transcript: msg.transcript, isFinal: msg.type === 'final' });
      }
    });
    ws.on('close', () => { done = true; push(null); });
    ws.on('error', () => { done = true; push(null); });

    while (true) {
      const v = queue.length ? queue.shift() : await new Promise((r) => { resolveNext = r; });
      if (v === null) { if (done && queue.length === 0) break; else continue; }
      yield v;
    }
  }
```

And change the return to:
```js
  return { name: 'sarvam', model, transcribe, transcribeStream };
```

Also update the destructured params line to add `WebSocketImpl = null,`.

Update the stale comment on line 9 (`Batch endpoint (no public WS streaming yet)`) to: `Batch multipart + WebSocket streaming (saaras:v3 codemix).`

- [ ] **Step 5: Run the shape test to verify pass**

Run: `node --test src/services/voice/__tests__/sarvamStream.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: all pass.

- [ ] **Step 6: Full voice suite regression**

Run: `node --test src/services/voice/__tests__/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"`
Expected: `# fail 0`.

- [ ] **Step 7: Commit**

```bash
git add src/services/voice/providers/sarvam.js src/services/voice/__tests__/sarvamStream.test.js package.json package-lock.json
git commit -m "feat(voice): Sarvam WebSocket streaming transport (transcribeStream)"
```

---

### Task 9: Measurement harness (manual, real Sarvam)

A throwaway node script that runs recorded WAVs through both transports and both intents, then prints the comparison table. Not shipped, not in CI. Reads WAVs from a directory the operator provides.

**Files:**
- Create: `src/services/voice/harness/measure.mjs`
- Create: `src/services/voice/harness/README.md`

**Interfaces:**
- Consumes: `createSarvamProvider` (Task 8), `routeUtterance` (Task 3), `buildMenuIndex` (Task 4), `intentToAction` (Task 5), `createLatencyRecorder` (Task 7)
- Produces: console output — the transport comparison table + floor item-resolution accuracy

- [ ] **Step 1: Write the harness README (how to run)**

Create `src/services/voice/harness/README.md`:

```markdown
# Voice measurement harness (Phase A, manual)

Runs recorded WAV utterances through batch + streaming Sarvam and both intents,
printing latency (p50/p95 from end-of-speech), estimated ₹/utterance, and floor
item-resolution accuracy.

## Prereqs
- `server/.env` has `SARVAM_API_KEY`.
- A folder of 16kHz mono WAV files. Name each file `<surface>__<expectedIntent>__<expectedItemOrBlank>.wav`, e.g.:
  - `kitchen__done__.wav`
  - `floor__add_item__cappuccino.wav`

## Run
```bash
cd server
node src/services/voice/harness/measure.mjs /path/to/wav/folder
```

Uses a small hard-coded demo menu; edit `DEMO_MENU` in `measure.mjs` to match your recordings.
```

- [ ] **Step 2: Write the harness script**

Create `src/services/voice/harness/measure.mjs`:

```js
/**
 * Phase A measurement harness (manual, not CI). Feeds recorded WAVs through
 * batch + streaming Sarvam and both intents; prints the comparison table.
 * Usage: node src/services/voice/harness/measure.mjs /path/to/wav/folder
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createSarvamProvider } from '../providers/sarvam.js';
import { routeUtterance } from '../voiceRouter.js';
import { buildMenuIndex } from '../menuIndex.js';
import { intentToAction } from '../intentToAction.js';
import { createLatencyRecorder } from '../metrics/voiceLatency.js';

const DEMO_MENU = [
  { _id: 'm1', name: 'Cappuccino' },
  { _id: 'm2', name: 'Veg Pizza' },
  { _id: 'm3', name: 'Masala Chai' },
  { _id: 'm4', name: 'Cold Coffee' },
  { _id: 'm5', name: 'Samosa' },
];

function wavDurationSeconds(buf) {
  // WAV byteRate at offset 28 (LE, 4 bytes); dataSize approximated as file minus 44-byte header.
  try {
    const byteRate = buf.readUInt32LE(28);
    return byteRate ? (buf.length - 44) / byteRate : 0;
  } catch { return 0; }
}

async function main() {
  const dir = process.argv[2];
  if (!dir || !statSync(dir).isDirectory()) {
    console.error('Usage: node measure.mjs /path/to/wav/folder');
    process.exit(1);
  }
  const provider = createSarvamProvider();
  const index = buildMenuIndex(DEMO_MENU);
  const rec = createLatencyRecorder({ sttRatePerHour: 30 });
  const resolution = { hit: 0, miss: 0, wrong: 0 };

  const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.wav'));
  for (const file of files) {
    const [surface, expectedIntent, expectedItem = ''] = file.replace(/\.wav$/i, '').split('__');
    const buf = readFileSync(join(dir, file));
    const audioSeconds = wavDurationSeconds(buf);

    // BATCH
    let t0 = performance.now();
    const batch = await provider.transcribe(buf).catch((e) => ({ transcript: '', error: String(e) }));
    let batchMs = performance.now() - t0;
    rec.record({ transport: 'batch', surface, endOfSpeechMs: 0, feedbackMs: batchMs, sttMs: batchMs, audioSeconds });

    // STREAM (send the whole file as one chunk; Sarvam VAD segments server-side)
    t0 = performance.now();
    let finalText = '';
    try {
      for await (const c of provider.transcribeStream((async function* () { yield buf; })())) {
        if (c.isFinal) finalText = c.transcript;
      }
    } catch (e) { finalText = ''; }
    const streamMs = performance.now() - t0;
    rec.record({ transport: 'stream', surface, endOfSpeechMs: 0, feedbackMs: streamMs, sttMs: streamMs, audioSeconds });

    // Route + resolve (use the batch transcript for intent accuracy)
    const routed = routeUtterance(batch.transcript || '', { surface });
    if (surface === 'floor' && expectedIntent === 'add_item') {
      const resolved = routed.itemPhrase ? index.resolve(routed.itemPhrase) : { miss: true };
      const action = intentToAction('add_item', { qty: routed.qty, resolved, itemPhrase: routed.itemPhrase });
      if (action.action === 'clarify') resolution.miss++;
      else if (expectedItem && resolved.name && resolved.name.toLowerCase().includes(expectedItem.toLowerCase())) resolution.hit++;
      else resolution.wrong++;
    }
    console.log(`${file}: batch="${batch.transcript || batch.error || ''}" (${batchMs.toFixed(0)}ms) stream="${finalText}" (${streamMs.toFixed(0)}ms) intent=${routed.intent}`);
  }

  console.log('\n=== TRANSPORT SUMMARY ===');
  console.log(JSON.stringify(rec.summarize(), null, 2));
  console.log('\n=== FLOOR ITEM RESOLUTION ===');
  console.log(JSON.stringify(resolution, null, 2));
}

main();
```

- [ ] **Step 3: Verify the harness at least loads (no WAVs needed for this check)**

Run: `node src/services/voice/harness/measure.mjs 2>&1 | head -1`
Expected: `Usage: node measure.mjs /path/to/wav/folder` (proves imports resolve and it fails cleanly without a dir).

- [ ] **Step 4: Commit**

```bash
git add src/services/voice/harness/
git commit -m "feat(voice): manual measurement harness (batch vs stream, resolution accuracy)"
```

- [ ] **Step 5: (Manual, when WAVs are available) run the real measurement**

Record ~10–20 representative utterances (mix of kitchen `done`, floor item names, some noisy). Then:
```bash
node src/services/voice/harness/measure.mjs /path/to/wavs
```
Capture the transport summary + resolution accuracy. Use these real numbers to rewrite parent spec §3 (transport decision) and §9 (cost model). This step has no code deliverable — it produces the decision inputs.

---

## Self-Review notes

- **Spec coverage:** surface-tagged grammar (T2/T3), real Sarvam both transports (T8 stream + existing batch), two real intents end-to-end (kitchen `done` via existing path + floor `add_item` T2–T5), latency+cost instrumentation (T7), arbitration module (T6), no production UI (harness T9 is throwaway), `.env` setup (T0), rename (T1). All Phase A deliverables map to a task.
- **Kitchen regression** is asserted after every task that touches shared files (full-suite run steps).
- **Types consistent:** `resolve()` returns `{ itemId, name, score }` or `{ miss: true, candidates }` — consumed identically in T5 and T9. `intentToAction` add_item consumes `{ qty, resolved, itemPhrase }` in both T5 and T9. `createLatencyRecorder` shape matches between T7 and T9.
- **Manual vs CI:** T8 uses an injected fake socket (CI-safe); real network only in T9 step 5.
