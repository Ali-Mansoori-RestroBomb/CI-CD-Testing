# Chotu F6 — Guest-assist, window-scoped Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Between "table chalu kar do" and the punch, the captain's phone sends un-addressed speech to a new guest endpoint that answers menu questions ("spicy kya hai", "starter mein accha kya hai") with a whispered suggestion — storing nothing — behind a flag that only a test-database script can switch on.

**Architecture:** Server: a pure keyword parser (`guestQuestion.js`), a menu query (`guestAnswer.js`), a new line, and `POST /pos/voice/guest` that transcribes, answers, whispers, and persists nothing. `open_table` responses carry `guestWindow` when the flag is on; `order:new` emits `voice:guest_window_close` to the punching captain. Android: a pure `GuestWindow`, a new routing branch in `UtteranceFlow`, and `ChotuService` wiring (onset capture inside the window, guest post as the window's owner, close on punch/cancel/socket/deadline).

**Tech Stack:** Node 24 ES modules, Mongoose, `node:test` + `mongodb-memory-server` (no `mock.module`); Kotlin 2.0 / AGP 8.5 / Gradle 8.7, JUnit 4.

**Spec:** `docs/superpowers/specs/2026-10-16-chotu-f6-guest-assist-design.md`

## Global Constraints

- Flag `Restaurant.flags.posVoiceGuestAssist`: Boolean, default `false`. **Not** added to `FLAG_WHITELIST` (`server/src/controllers/superadmin.controller.js`) or `client/src/pages/superadmin/FlagsCard.jsx`.
- The only way to switch it on is `server/src/scripts/enable-guest-assist.js`, which refuses unless `USE_DEV_DB=1` and the connected database is `restrobomb_test`.
- Guest audio and transcript are never stored: the guest route never calls `turnLog`, `logMiss`/`VoiceMiss`, the scope gate/`ChotuScopeAudit`, or any other model write; the response never contains the transcript; no log line contains it (logs carry only `{ kinds, suggested }`).
- `POST /:rid/pos/voice/guest` returns **404** when the flag is not `true`, before any STT call.
- Window: `guestWindow: { table, maxSec: 300 }`; fixed deadline from opening (5 minutes); not sliding.
- Answers are rules only — no AI provider is called.
- Whisper line `floor_guest_suggest`, `device: false`, `fallback: 'ack_ok'`, priority `'routine'`, to the requesting captain. Text: `${topic} mein ${spokenItems(names)} — suggest karo.`
- Topic order: `spicy` → "Spicy", `starter` → "Starter", `dessert` → "Meethe", `jain` → "Jain", `veg` → "Veg", `special` → "Special" (first match wins).
- Wake-word speech and the wake-not-ready fallback are unchanged: the guest path applies only when the wake engine is ready, the utterance was not armed, the window is open, and Chotu is not speaking.
- Every new server step fails soft; a guest-assist failure answers `{ suggested: false }` (200), never 5xx. The close hook and `guestWindow` never break a punch or an `open_table`.
- Tests: server under plain `node --test`; Android under `./gradlew :app:testDebugUnitTest` with a **JDK 17** (`JAVA_HOME`), see Task 7.
- Never run the whole server suite during tasks (five unrelated files hang); Task 9 owns the regression.
- No push and no PR without an explicit yes from Swati. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A guest's voice on a shared phone.** `postUtterance` runs speaker identification and, failing it, says "Kaun bol raha hai?". A guest is never enrolled. Expected: guest posts skip identification entirely and post as the captain who opened the window. Pinned in Task 8 (`postGuest` path) — reviewed by reading, since `ChotuService` has no unit harness.
2. **Wake engine not ready inside a window.** Expected: the existing fallback (everything to the normal path) is unchanged; nothing goes to the guest endpoint. Pinned in Task 7.
3. **"non veg kya hai".** Expected: not the `veg` kind (it would suggest veg dishes to a guest who asked for non-veg). Pinned in Task 2.
4. **STT or menu failure on the guest route.** Expected: 200 `{ suggested: false }`, no transcript in any log line — never a 5xx the phone retries. Pinned in Task 4.
5. **Flag switched off mid-window.** Expected: the phone may keep posting until its 5-minute deadline, but the server answers 404 without calling STT, so it costs nothing. Pinned in Task 4.

---

### Task 1: Flag, guard, enable script

**Files:**
- Modify: `server/src/models/Restaurant.js` (add after `posVoiceRequireEnrollment`, ~line 1253)
- Create: `server/src/services/voice/guest/testDbGuard.js`
- Create: `server/src/scripts/enable-guest-assist.js`
- Test: `server/src/services/voice/guest/__tests__/testDbGuard.test.js`
- Test: `server/src/services/voice/guest/__tests__/guestAssistFlag.test.js`

**Interfaces:**
- Produces: `flags.posVoiceGuestAssist` (Boolean, default false); `assertTestDatabase({ env, dbName })` → throws `Error` with a message starting `guest-assist:` unless `env.USE_DEV_DB === '1'` and `dbName === 'restrobomb_test'`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/voice/guest/__tests__/testDbGuard.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertTestDatabase } from '../testDbGuard.js';

describe('F6 — guest-assist can only be switched on in the test database', () => {
  it('passes on restrobomb_test with USE_DEV_DB=1', () => {
    assert.doesNotThrow(() => assertTestDatabase({ env: { USE_DEV_DB: '1' }, dbName: 'restrobomb_test' }));
  });
  it('refuses without USE_DEV_DB=1', () => {
    assert.throws(() => assertTestDatabase({ env: {}, dbName: 'restrobomb_test' }), /^Error: guest-assist:/);
  });
  it('refuses any other database, even with USE_DEV_DB=1', () => {
    assert.throws(() => assertTestDatabase({ env: { USE_DEV_DB: '1' }, dbName: 'restrobomb' }), /guest-assist:/);
  });
  it('refuses before connecting when dbName is not known yet', () => {
    assert.throws(() => assertTestDatabase({ env: {} }), /guest-assist:/);
    assert.doesNotThrow(() => assertTestDatabase({ env: { USE_DEV_DB: '1' } }));
  });
});
```

```js
// server/src/services/voice/guest/__tests__/guestAssistFlag.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../../models/Restaurant.js';
import { updateRestaurant } from '../../../../controllers/superadmin.controller.js';

describe('F6 — posVoiceGuestAssist flag', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  const make = (n) => Restaurant.create({ name: `GA ${n}`, owner: { name: 'O', email: `ga${n}@t.com`, phone: '1', passwordHash: 'h' }, segment: 'restro' });

  it('defaults to off', async () => {
    assert.equal((await make(1)).flags.posVoiceGuestAssist, false);
  });

  it('cannot be switched on from the superadmin dashboard', async () => {
    const r = await make(2);
    const req = { params: { id: String(r._id) }, body: { flags: { posVoiceGuestAssist: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json() { return this; } };
    await updateRestaurant(req, res, () => {});
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceGuestAssist, false);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/guest/__tests__/testDbGuard.test.js src/services/voice/guest/__tests__/guestAssistFlag.test.js`
Expected: FAIL — `Cannot find module '…/testDbGuard.js'`, and `flags.posVoiceGuestAssist` is `undefined`.

- [ ] **Step 3: Implement**

In `server/src/models/Restaurant.js`, after the `posVoiceRequireEnrollment` line:

```js
      /**
       * F6 (#176): Chotu listens, without the wake word, between "table chalu
       * kar do" and the punch, and whispers menu suggestions for what the GUEST
       * asks. Guest speech is transcribed and discarded, never stored.
       *
       * Must NOT be on in a real service until the DPDP notice at the table
       * exists (a product decision). Deliberately absent from the superadmin
       * FLAG_WHITELIST: the only way on is scripts/enable-guest-assist.js, which
       * refuses any database but restrobomb_test.
       */
      posVoiceGuestAssist: { type: Boolean, default: false },
```

```js
// server/src/services/voice/guest/testDbGuard.js
/**
 * F6 (#176): guest listening may not run in a real service until the DPDP notice
 * at the table exists. Until the product owner lifts that, the enable script can
 * only ever write to the isolated test database.
 */
export const TEST_DB_NAME = 'restrobomb_test';

export function assertTestDatabase({ env = process.env, dbName = null } = {}) {
  if (env.USE_DEV_DB !== '1') {
    throw new Error('guest-assist: refusing — set USE_DEV_DB=1 (restrobomb_test only, pending the DPDP notice)');
  }
  if (dbName !== null && dbName !== TEST_DB_NAME) {
    throw new Error(`guest-assist: refusing — connected to "${dbName}", not ${TEST_DB_NAME}`);
  }
}
```

```js
// server/src/scripts/enable-guest-assist.js
/**
 * Switch F6 guest-assist on (or off) for one restaurant — in restrobomb_test ONLY.
 *
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>"            # dry run
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" --apply    # on
 *   USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" --apply --off
 *
 * Refuses without USE_DEV_DB=1 and refuses any database but restrobomb_test:
 * guest listening may not run in a real service until the DPDP notice at the
 * table exists.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { assertTestDatabase } from '../services/voice/guest/testDbGuard.js';

const name = process.argv[2];
const apply = process.argv.includes('--apply');
const off = process.argv.includes('--off');
if (!name || name.startsWith('--')) {
  console.error('Usage: USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "<name>" [--apply] [--off]');
  process.exit(1);
}
try {
  assertTestDatabase({ env: process.env });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
if (!process.env.MONGODB_URI_DEV) {
  console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set — refusing to fall back to prod.');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI_DEV);
try {
  assertTestDatabase({ env: process.env, dbName: mongoose.connection.name });
} catch (err) {
  console.error(err.message);
  await mongoose.disconnect();
  process.exit(1);
}
console.log(`[db] ${mongoose.connection.name}  [TEST DB]`);

const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
let matches = await Restaurant.find({ name: rx }).select('name flags.posVoiceGuestAssist').lean();
const exact = matches.filter((m) => m.name.toLowerCase() === name.toLowerCase());
if (exact.length === 1) matches = exact;
if (matches.length !== 1) {
  console.log(matches.length ? `Multiple matches (${matches.length}) — refine the name:` : `NOT FOUND matching: ${name}`);
  matches.forEach((m) => console.log(`  - ${m.name}  | id: ${m._id}`));
  await mongoose.disconnect();
  process.exit(1);
}
const r = matches[0];
console.log(`Found: ${r.name}  | id: ${r._id}  | posVoiceGuestAssist = ${r.flags?.posVoiceGuestAssist === true}`);
if (!apply) {
  console.log(`\n(dry run — re-run with --apply to set posVoiceGuestAssist = ${!off})`);
} else {
  await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceGuestAssist': !off } });
  console.log(`\nAPPLIED: posVoiceGuestAssist = ${!off} for ${r.name}.`);
}
await mongoose.disconnect();
```

- [ ] **Step 4: Run to verify they pass**

Run: same command as Step 2.
Expected: PASS, 6 tests.

Run: `cd server && node src/scripts/enable-guest-assist.js "Sip" ; echo "exit=$?"`
Expected: prints `guest-assist: refusing — set USE_DEV_DB=1 …` and `exit=1` (no DB connection is made).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/services/voice/guest/testDbGuard.js server/src/scripts/enable-guest-assist.js server/src/services/voice/guest/__tests__/testDbGuard.test.js server/src/services/voice/guest/__tests__/guestAssistFlag.test.js
git commit -m "feat(chotu): posVoiceGuestAssist, switchable only in the test database (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Question rules (pure)

**Files:**
- Create: `server/src/services/voice/guest/guestQuestion.js`
- Test: `server/src/services/voice/guest/__tests__/guestQuestion.test.js`

**Interfaces:**
- Produces: `parseGuestQuestion(transcript: string) → string[]` — kinds from `['spicy','starter','special','jain','veg','dessert']`, in that fixed order, deduplicated; `[]` for table talk.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/voice/guest/__tests__/guestQuestion.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseGuestQuestion } from '../guestQuestion.js';

const kinds = (t) => parseGuestQuestion(t);

describe('F6 — what did the guest ask?', () => {
  it('the two questions from the operating model', () => {
    assert.deepEqual(kinds('aapke yahan pe spicy kya hai'), ['spicy']);
    assert.deepEqual(kinds('starter mein acha kya hai'), ['starter', 'special']);
  });

  it('Hinglish spellings', () => {
    for (const t of ['teekha kya hai', 'tikha kuch', 'mirchi wala kya hai', 'kuch hot hai kya']) {
      assert.deepEqual(kinds(t), ['spicy'], t);
    }
    for (const t of ['best kya hai', 'yahan ka famous kya hai', 'kya recommend karoge', 'achha kya hai', 'special kya hai']) {
      assert.deepEqual(kinds(t), ['special'], t);
    }
    assert.deepEqual(kinds('snacks mein kya hai'), ['starter']);
    assert.deepEqual(kinds('meetha kya hai'), ['dessert']);
    assert.deepEqual(kinds('dessert mein kya milega'), ['dessert']);
    assert.deepEqual(kinds('jain kya hai'), ['jain']);
    assert.deepEqual(kinds('vegetarian kya hai'), ['veg']);
    assert.deepEqual(kinds('shakahari kya hai'), ['veg']);
  });

  it('kinds combine', () => {
    assert.deepEqual(kinds('spicy veg starter'), ['spicy', 'starter', 'veg']);
  });

  it('"non veg" is not the veg kind', () => {
    assert.deepEqual(kinds('non veg kya hai'), []);
    assert.deepEqual(kinds('nonveg mein spicy kya hai'), ['spicy']);
    assert.deepEqual(kinds('non-veg starter'), ['starter']);
  });

  it('table talk is not a question for Chotu', () => {
    for (const t of ['haan ji do minute', 'paani milega', 'bill kitna hua', '', null, undefined]) {
      assert.deepEqual(kinds(t), [], String(t));
    }
  });

  it('punctuation and case do not matter', () => {
    assert.deepEqual(kinds('SPICY kya hai?!'), ['spicy']);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/services/voice/guest/__tests__/guestQuestion.test.js`
Expected: FAIL — `Cannot find module '…/guestQuestion.js'`.

- [ ] **Step 3: Implement**

```js
// server/src/services/voice/guest/guestQuestion.js
/**
 * F6 (#176): did the guest ask the captain something Chotu can help with?
 *
 * Pure keyword rules over the (translit) transcript — no AI provider ever sees
 * guest speech. No kind means table talk, and table talk gets silence.
 */

const RULES = [
  ['spicy', /\b(spicy|teekh[aei]?|tikh[aei]?|mirchi|hot)\b/],
  ['starter', /\b(starters?|snacks?|appeti[sz]ers?)\b/],
  ['special', /\b(special|accha|acha|achha|achcha|best|famous|recommend\w*)\b/],
  ['jain', /\bjain\b/],
  ['veg', /\b(veg|vegetarian|shakahari)\b/],
  ['dessert', /\b(sweets?|meetha|mitha|desserts?)\b/],
];

const norm = (t) => String(t ?? '')
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function parseGuestQuestion(transcript) {
  // "non veg" asks for the opposite of veg: drop it before the veg rule can see it.
  const t = norm(transcript).replace(/\bnon\s?veg\w*/g, ' ');
  if (!t) return [];
  return RULES.filter(([, rx]) => rx.test(t)).map(([kind]) => kind);
}
```

- [ ] **Step 4: Run to verify it passes**

Run: same as Step 2. Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/guest/guestQuestion.js server/src/services/voice/guest/__tests__/guestQuestion.test.js
git commit -m "feat(chotu): what a guest asked, by keyword — no AI sees their words (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Menu answer + line

**Files:**
- Create: `server/src/services/voice/guest/guestAnswer.js`
- Modify: `server/src/services/voice/lines.js` (add after `floor_scope_refusal`)
- Test: `server/src/services/voice/guest/__tests__/guestAnswer.test.js`
- Modify: `server/src/services/voice/__tests__/lines.test.js` (append two tests inside `describe('renderLine', …)`)

**Interfaces:**
- Consumes: kinds from Task 2.
- Produces:
  - `topicFor(kinds: string[]) → string|null`
  - `suggestForGuest(restaurantId, kinds, Model = MenuItem) → Promise<{ topic: string, names: string[] } | null>` (1–2 names)
  - line `floor_guest_suggest` with params `{ topic, names }`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/voice/guest/__tests__/guestAnswer.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MenuItem from '../../../../models/MenuItem.js';
import { suggestForGuest, topicFor } from '../guestAnswer.js';

const rid = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const item = (name, extra = {}) => ({ restaurantId: rid, name, category: 'Mains', price: 100, ...extra });

describe('F6 — what to suggest', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => {
    await MenuItem.deleteMany({});
    await MenuItem.insertMany([
      item('Chicken 65', { category: 'Starters', spiceLevel: 'hot', isVeg: false }),
      item('Mirchi Paneer', { category: 'Starters', spiceLevel: 'medium' }),
      item('Hara Bhara Kabab', { category: 'Starters', spiceLevel: 'mild', isChefSpecial: true }),
      item('Dal Makhani', { spiceLevel: 'mild', isTodaysSpecial: true }),
      item('Laal Maas', { spiceLevel: 'hot', isVeg: false, isAvailable: false }),
      item('Gulab Jamun', { category: 'Desserts' }),
      item('Jain Paneer', { isJain: true }),
      { restaurantId: other, name: 'Other Store Vindaloo', category: 'Mains', price: 1, spiceLevel: 'hot' },
    ]);
  });

  it('spicy: available medium/hot dishes in this restaurant, top 2', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['spicy']), { topic: 'Spicy', names: ['Chicken 65', 'Mirchi Paneer'] });
  });

  it('specials rank first', async () => {
    const s = await suggestForGuest(rid, ['starter']);
    assert.deepEqual(s, { topic: 'Starter', names: ['Hara Bhara Kabab', 'Chicken 65'] });
  });

  it('kinds combine: special starters', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['starter', 'special']), { topic: 'Starter', names: ['Hara Bhara Kabab'] });
  });

  it('no special in that kind → falls back to the kind alone, once', async () => {
    await MenuItem.updateMany({}, { $set: { isChefSpecial: false, isTodaysSpecial: false } });
    assert.deepEqual(await suggestForGuest(rid, ['starter', 'special']), { topic: 'Starter', names: ['Chicken 65', 'Hara Bhara Kabab'] });
  });

  it('special alone', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['special']), { topic: 'Special', names: ['Dal Makhani', 'Hara Bhara Kabab'] });
  });

  it('dessert, jain, veg', async () => {
    assert.deepEqual(await suggestForGuest(rid, ['dessert']), { topic: 'Meethe', names: ['Gulab Jamun'] });
    assert.deepEqual(await suggestForGuest(rid, ['jain']), { topic: 'Jain', names: ['Jain Paneer'] });
    assert.deepEqual(await suggestForGuest(rid, ['spicy', 'veg']), { topic: 'Spicy', names: ['Mirchi Paneer'] });
  });

  it('nothing matches → null (silence beats "nahi hai")', async () => {
    assert.equal(await suggestForGuest(rid, ['jain', 'spicy']), null);
    assert.equal(await suggestForGuest(rid, []), null);
    assert.equal(await suggestForGuest(rid, ['unknown']), null);
  });

  it('topic order: spicy, starter, dessert, jain, veg, special', () => {
    assert.equal(topicFor(['special', 'starter']), 'Starter');
    assert.equal(topicFor(['veg', 'spicy']), 'Spicy');
    assert.equal(topicFor(['special', 'veg']), 'Veg');
    assert.equal(topicFor(['dessert', 'jain']), 'Meethe');
    assert.equal(topicFor([]), null);
  });
});
```

Append inside `describe('renderLine', …)` in `server/src/services/voice/__tests__/lines.test.js`:

```js
  it('F6: whispers a suggestion for what the guest asked, live TTS', () => {
    const out = renderLine('floor_guest_suggest', { topic: 'Spicy', names: ['Chicken 65', 'Mirchi Paneer'] });
    assert.equal(out.mode, 'tts');
    assert.equal(out.text, 'Spicy mein Chicken 65 aur Mirchi Paneer — suggest karo.');
  });

  it('F6: one dish reads naturally too', () => {
    assert.equal(renderLine('floor_guest_suggest', { topic: 'Starter', names: ['Hara Bhara Kabab'] }).text,
      'Starter mein Hara Bhara Kabab — suggest karo.');
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/guest/__tests__/guestAnswer.test.js src/services/voice/__tests__/lines.test.js`
Expected: FAIL — `Cannot find module '…/guestAnswer.js'` and `unknown line: floor_guest_suggest`.

- [ ] **Step 3: Implement**

```js
// server/src/services/voice/guest/guestAnswer.js
import MenuItem from '../../../models/MenuItem.js';

/**
 * F6 (#176): which dishes to suggest for what the guest asked. Available items in
 * this restaurant matching every kind; specials first, then by name; top two.
 */

const FILTERS = {
  spicy: { spiceLevel: { $in: ['medium', 'hot'] } },
  starter: { category: /starter|snack|appeti/i },
  special: { $or: [{ isChefSpecial: true }, { isTodaysSpecial: true }] },
  jain: { isJain: true },
  veg: { isVeg: true },
  dessert: { category: /dessert|sweet/i },
};

const TOPIC_ORDER = ['spicy', 'starter', 'dessert', 'jain', 'veg', 'special'];
const TOPIC_WORD = { spicy: 'Spicy', starter: 'Starter', dessert: 'Meethe', jain: 'Jain', veg: 'Veg', special: 'Special' };

export function topicFor(kinds) {
  const k = TOPIC_ORDER.find((x) => kinds.includes(x));
  return k ? TOPIC_WORD[k] : null;
}

const isSpecial = (r) => (r.isChefSpecial || r.isTodaysSpecial ? 1 : 0);

async function topTwo(restaurantId, kinds, Model) {
  const rows = await Model.find({ restaurantId, isAvailable: true, $and: kinds.map((k) => FILTERS[k]) })
    .select('name isChefSpecial isTodaysSpecial')
    .lean();
  rows.sort((a, b) => isSpecial(b) - isSpecial(a) || a.name.localeCompare(b.name));
  return rows.slice(0, 2).map((r) => r.name);
}

export async function suggestForGuest(restaurantId, kinds, Model = MenuItem) {
  const known = (kinds || []).filter((k) => FILTERS[k]);
  if (!known.length) return null;
  let names = await topTwo(restaurantId, known, Model);
  // "starter mein accha" with no special starters still names two starters.
  if (!names.length && known.includes('special') && known.length > 1) {
    names = await topTwo(restaurantId, known.filter((k) => k !== 'special'), Model);
  }
  if (!names.length) return null;
  return { topic: topicFor(known), names };
}
```

In `server/src/services/voice/lines.js`, directly after the `floor_scope_refusal` entry:

```js
  // F6 (#176): what to suggest for what the GUEST asked the captain. Live TTS —
  // dish names — with the bundled ack as the fallback when TTS is down.
  floor_guest_suggest: { device: false, fallback: 'ack_ok', text: (p) =>
    `${p.topic} mein ${spokenItems((p.names || []).map((name) => ({ name, qty: 1 })))} — suggest karo.` },
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/guest/__tests__/guestAnswer.test.js src/services/voice/__tests__/*.test.js`
Expected: PASS, 0 failures (the voice directory includes the device-line and C2 inventory tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/guest/guestAnswer.js server/src/services/voice/guest/__tests__/guestAnswer.test.js server/src/services/voice/lines.js server/src/services/voice/__tests__/lines.test.js
git commit -m "feat(chotu): which dishes to suggest for a guest's question, and how to whisper it (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Guest endpoint — stores nothing

**Files:**
- Create: `server/src/controllers/posVoiceGuest.controller.js`
- Create: `server/src/controllers/posVoiceGuest.instance.js`
- Modify: `server/src/routes/order.routes.js` (import + route after the `/pos/voice/turn` route)
- Test: `server/src/controllers/__tests__/posVoiceGuest.controller.test.js`

**Interfaces:**
- Consumes: `parseGuestQuestion` (Task 2), `suggestForGuest` (Task 3), line `floor_guest_suggest`.
- Produces: `makePosVoiceGuestController({ getStt, loadRestaurant, suggest, whisper, log = console }) → { postGuest }`; route `POST /:restaurantId/pos/voice/guest`; response `{ suggested: boolean }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/posVoiceGuest.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MenuItem from '../../models/MenuItem.js';
import VoiceTurn from '../../models/VoiceTurn.js';
import VoiceMiss from '../../models/VoiceMiss.js';
import ChotuScopeAudit from '../../models/ChotuScopeAudit.js';
import { makePosVoiceGuestController } from '../posVoiceGuest.controller.js';
import { suggestForGuest } from '../../services/voice/guest/guestAnswer.js';

const RID = String(new mongoose.Types.ObjectId());
const GUEST_WORDS = 'aapke yahan pe spicy kya hai';

describe('F6 — guest endpoint', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await MenuItem.create({ restaurantId: RID, name: 'Chicken 65', category: 'Starters', price: 200, spiceLevel: 'hot' });
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  let restaurant, sttCalls, transcript, whispers, logs, sttFails;
  beforeEach(() => {
    restaurant = { flags: { posVoiceGuestAssist: true }, settings: { fastPos: {} } };
    sttCalls = 0; transcript = GUEST_WORDS; whispers = []; logs = []; sttFails = false;
  });

  const ctrl = (extra = {}) => makePosVoiceGuestController({
    getStt: () => ({ transcribe: async () => { sttCalls += 1; if (sttFails) throw new Error('sarvam 500'); return { transcript }; } }),
    loadRestaurant: async () => restaurant,
    suggest: (rid, kinds) => suggestForGuest(rid, kinds),
    whisper: async (w) => { whispers.push(w); return true; },
    log: { info: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) },
    ...extra,
  });

  const call = async (c, { user = { restaurantId: RID, id: 'cap1', role: 'captain' }, body = Buffer.from('wav') } = {}) => {
    const req = { params: { restaurantId: RID }, user, body };
    let code = 200; let payload; let nextErr;
    const res = { status(x) { code = x; return this; }, json(p) { payload = p; return this; } };
    await c.postGuest(req, res, (e) => { nextErr = e; });
    if (nextErr) throw nextErr;
    return { code, body: payload };
  };

  it('flag off → 404 before any transcription', async () => {
    restaurant.flags.posVoiceGuestAssist = false;
    const { code } = await call(ctrl());
    assert.equal(code, 404);
    assert.equal(sttCalls, 0);
  });

  it('another restaurant\'s staff → 403', async () => {
    const { code } = await call(ctrl(), { user: { restaurantId: 'x', id: 'c' } });
    assert.equal(code, 403);
    assert.equal(sttCalls, 0);
  });

  it('voice disabled → 403, no STT', async () => {
    restaurant.settings.fastPos.voiceEnabled = false;
    assert.equal((await call(ctrl())).code, 403);
    assert.equal(sttCalls, 0);
  });

  it('no audio → 400', async () => {
    assert.equal((await call(ctrl(), { body: Buffer.alloc(0) })).code, 400);
  });

  it('a menu question whispers a suggestion to the captain who asked', async () => {
    const { code, body } = await call(ctrl());
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: true });
    assert.equal(whispers.length, 1);
    assert.deepEqual(whispers[0], {
      staffId: 'cap1', lineId: 'floor_guest_suggest', params: { topic: 'Spicy', names: ['Chicken 65'] }, priority: 'routine',
    });
  });

  it('table talk → no whisper', async () => {
    transcript = 'haan ji do minute';
    const { body } = await call(ctrl());
    assert.deepEqual(body, { suggested: false });
    assert.equal(whispers.length, 0);
  });

  it('a question with no matching dish → no whisper', async () => {
    transcript = 'jain kya hai';
    assert.deepEqual((await call(ctrl())).body, { suggested: false });
    assert.equal(whispers.length, 0);
  });

  it('STT failure → 200 { suggested: false }, never a 5xx', async () => {
    sttFails = true;
    const { code, body } = await call(ctrl());
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('no STT configured → 200 { suggested: false }', async () => {
    const { code, body } = await call(ctrl({ getStt: () => null }));
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('menu failure → 200 { suggested: false }', async () => {
    const { code, body } = await call(ctrl({ suggest: async () => { throw new Error('mongo down'); } }));
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('stores nothing and never repeats the guest\'s words', async () => {
    const before = await Promise.all([VoiceTurn.countDocuments(), VoiceMiss.countDocuments(), ChotuScopeAudit.countDocuments()]);
    const printed = [];
    const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    for (const k of Object.keys(orig)) console[k] = (...a) => printed.push(a.join(' '));
    let body;
    try {
      ({ body } = await call(ctrl({ log: console })));
      sttFails = true;
      await call(ctrl({ log: console }));
    } finally {
      Object.assign(console, orig);
    }
    const after = await Promise.all([VoiceTurn.countDocuments(), VoiceMiss.countDocuments(), ChotuScopeAudit.countDocuments()]);
    assert.deepEqual(after, before);
    assert.equal(JSON.stringify(body).includes('spicy kya'), false);
    assert.equal(body.transcript, undefined);
    for (const line of [...printed, ...logs]) assert.equal(line.includes(GUEST_WORDS), false, `logged guest words: ${line}`);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test --test-timeout=120000 src/controllers/__tests__/posVoiceGuest.controller.test.js`
Expected: FAIL — `Cannot find module '…/posVoiceGuest.controller.js'`.

- [ ] **Step 3: Implement the controller**

```js
// server/src/controllers/posVoiceGuest.controller.js
import { parseGuestQuestion } from '../services/voice/guest/guestQuestion.js';

/**
 * F6 (#176): what the GUEST asked the captain, heard inside the window between
 * "table chalu kar do" and the punch.
 *
 * Privacy is the design: the audio and the transcript live only in this
 * request. Nothing here writes a model, the reply never carries the transcript,
 * and log lines carry only { kinds, suggested }. That is why this route does
 * not share the turn/utterance pipeline — those log turns, misses and scope
 * refusals, all with the transcript in them.
 *
 * Fails soft: a guest question nobody answered costs nothing; a 5xx would make
 * the phone retry and pay again.
 */
export function makePosVoiceGuestController({ getStt, loadRestaurant, suggest, whisper, log = console }) {
  async function postGuest(req, res, next) {
    try {
      const rid = req.params.restaurantId;
      if (String(req.user?.restaurantId) !== String(rid)) return res.status(403).json({ error: 'Forbidden' });
      const restaurant = await loadRestaurant(rid);
      // Off → the route does not exist for this store, and no STT is paid for.
      if (restaurant?.flags?.posVoiceGuestAssist !== true) return res.status(404).json({ error: 'Not found' });
      if (restaurant?.settings?.fastPos?.voiceEnabled === false) return res.status(403).json({ error: 'Voice disabled' });
      const audio = req.body;
      if (!audio || !audio.length) return res.status(400).json({ error: 'audio required' });

      let kinds = [];
      let suggested = false;
      try {
        const stt = getStt();
        if (!stt) throw new Error('STT unavailable');
        const { transcript } = await stt.transcribe(audio, { filename: 'guest.wav', contentType: 'audio/wav' });
        kinds = parseGuestQuestion(transcript);
        if (kinds.length) {
          const s = await suggest(rid, kinds);
          if (s) {
            suggested = (await whisper({
              staffId: String(req.user.id), lineId: 'floor_guest_suggest', params: s, priority: 'routine',
            })) !== false;
          }
        }
      } catch (err) {
        log.error('[guest-assist] failed:', err.message);
      }
      log.info('[guest-assist]', JSON.stringify({ kinds, suggested }));
      res.json({ suggested });
    } catch (err) { next(err); }
  }

  return { postGuest };
}
```

- [ ] **Step 4: Implement the instance and route**

```js
// server/src/controllers/posVoiceGuest.instance.js
import Restaurant from '../models/Restaurant.js';
import { createSarvamProvider } from '../services/voice/providers/sarvam.js';
import { suggestForGuest } from '../services/voice/guest/guestAnswer.js';
import { makePosVoiceGuestController } from './posVoiceGuest.controller.js';

/** Composition root for F6's guest route (#176). */

let _stt;
let _sttTried = false;
function getStt() {
  if (_sttTried) return _stt;
  _sttTried = true;
  try {
    _stt = createSarvamProvider({ model: process.env.SARVAM_STT_MODEL || 'saaras:v3', mode: 'translit' });
  } catch (err) {
    console.warn('[guest-assist] disabled:', err.message);
    _stt = null;
  }
  return _stt;
}

const loadRestaurant = (rid) =>
  Restaurant.findById(rid).select('flags.posVoiceGuestAssist settings.fastPos.voiceEnabled').lean();

async function whisper(w) {
  const { getSpine } = await import('../services/voice/dialog/spine.instance.js');
  const spine = getSpine();
  if (!spine) return false;
  await spine.whisperer.whisper(w);
  return true;
}

export default makePosVoiceGuestController({ getStt, loadRestaurant, suggest: suggestForGuest, whisper });
```

In `server/src/routes/order.routes.js`, add the import next to the other voice controller imports (find the line importing `posVoiceTurn`):

```js
import posVoiceGuest from '../controllers/posVoiceGuest.instance.js';
```

and the route directly after the `TURN_ROUTE` route:

```js
// F6 guest-assist (#176): un-addressed speech inside the window between "table
// chalu kar do" and the punch. Same gates as the turn route; the flag is checked
// in the controller (404 before any STT when off). Stores nothing.
router.post(
  '/:restaurantId/pos/voice/guest',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('posVoice'),
  express.raw({ type: 'audio/wav', limit: '2mb' }),
  posVoiceGuest.postGuest
);
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd server && node --test --test-timeout=120000 src/controllers/__tests__/posVoiceGuest.controller.test.js src/config/routeCoverage.test.js`
Expected: `posVoiceGuest.controller.test.js` PASS (11 tests). `routeCoverage.test.js` already fails on `voice-engine` with 10 ungoverned voice/floor paths; check its output: if `/RID/pos/voice/guest` is now listed as ungoverned, add it wherever `/RID/pos/voice/turn` is governed (search `pos/voice/turn` in `server/src/config/`) so the new route is not a new ungoverned path — the list must be exactly the 10 pre-existing ones.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/posVoiceGuest.controller.js server/src/controllers/posVoiceGuest.instance.js server/src/routes/order.routes.js server/src/controllers/__tests__/posVoiceGuest.controller.test.js
# plus server/src/config/<file> if Step 5 needed it
git commit -m "feat(chotu): the guest route — hears, suggests, and keeps nothing (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Open the window — `guestWindow` on `open_table`

**Files:**
- Create: `server/src/services/voice/guest/guestWindow.js`
- Modify: `server/src/controllers/posVoice.instance.js` (`loadVoiceSettings`)
- Modify: `server/src/controllers/posVoice.controller.js` (final `res.json` of `postUtterance`)
- Modify: `server/src/controllers/posVoiceTurn.controller.js` (`postTurn` passes `restaurant` to `runTurn`; `runTurn`'s final answer)
- Test: `server/src/services/voice/guest/__tests__/guestWindow.test.js`
- Modify: `server/src/controllers/__tests__/posVoice.controller.test.js` (append tests)
- Modify: `server/src/controllers/__tests__/posVoiceTurn.controller.test.js` (append tests inside the `describe`)

**Interfaces:**
- Produces: `GUEST_WINDOW_SEC = 300`; `guestWindowFor({ enabled: boolean, table: number|null }) → { table, maxSec: 300 } | null`; `/utterance` and `/turn` responses gain `guestWindow` only for a table opening with the flag on. `loadVoiceSettings` now returns `{ enabled, guestAssist }`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/voice/guest/__tests__/guestWindow.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { guestWindowFor, GUEST_WINDOW_SEC } from '../guestWindow.js';

describe('F6 — the window the phone opens', () => {
  it('five minutes, for the table just opened', () => {
    assert.equal(GUEST_WINDOW_SEC, 300);
    assert.deepEqual(guestWindowFor({ enabled: true, table: 4 }), { table: 4, maxSec: 300 });
  });
  it('flag off or no table → no window', () => {
    assert.equal(guestWindowFor({ enabled: false, table: 4 }), null);
    assert.equal(guestWindowFor({ enabled: true, table: null }), null);
    assert.equal(guestWindowFor({ enabled: true, table: 0 }), null);
  });
});
```

Append to `server/src/controllers/__tests__/posVoice.controller.test.js`:

```js
function mkGuest(transcript, guestAssist) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true, guestAssist }),
    logMiss: async () => {},
  });
}

test('F6: opening a table opens a guest window when the store has guest-assist', async () => {
  const { req, res, get } = reqres();
  await mkGuest('table number chaar chalu kar do', true).postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'open_table');
  assert.deepEqual(get().payload.guestWindow, { table: 4, maxSec: 300 });
});

test('F6: no guest window without the flag, or for anything but opening a table', async () => {
  let { req, res, get } = reqres();
  await mkGuest('table number chaar chalu kar do', false).postUtterance(req, res, () => {});
  assert.equal(get().payload.guestWindow, undefined);
  ({ req, res, get } = reqres());
  await mkGuest('punch karo', true).postUtterance(req, res, () => {});
  assert.equal(get().payload.guestWindow, undefined);
});
```

Append inside `describe('posVoiceTurn controller', …)` in `server/src/controllers/__tests__/posVoiceTurn.controller.test.js`:

```js
  it('F6: opening a table opens a guest window when the store has guest-assist', async () => {
    restaurant.flags.posVoiceGuestAssist = true;
    const { body } = await json('table 4 chalu karo');
    assert.deepEqual(body.guestWindow, { table: 4, maxSec: 300 });
    const next = await json('char naan');
    assert.equal(next.body.guestWindow, undefined);
  });

  it('F6: no guest window without the flag', async () => {
    const { body } = await json('table 4 chalu karo');
    assert.equal(body.guestWindow, undefined);
  });

  it('F6: no guest window when the table did not open', async () => {
    restaurant.flags.posVoiceGuestAssist = true;
    const { body } = await json('table 9 chalu karo'); // findTable knows only table 4
    assert.equal(body.guestWindow, undefined);
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/guest/__tests__/guestWindow.test.js src/controllers/__tests__/posVoice.controller.test.js src/controllers/__tests__/posVoiceTurn.controller.test.js`
Expected: FAIL — missing module, and `guestWindow` undefined where expected.

- [ ] **Step 3: Implement**

```js
// server/src/services/voice/guest/guestWindow.js
/**
 * F6 (#176): the window the phone opens at "table chalu kar do". Fixed length —
 * a captain who walks away without punching stops paying for STT after this.
 */
export const GUEST_WINDOW_SEC = 300;

export function guestWindowFor({ enabled, table }) {
  if (enabled !== true || !(Number(table) > 0)) return null;
  return { table: Number(table), maxSec: GUEST_WINDOW_SEC };
}
```

In `server/src/controllers/posVoice.instance.js`, replace `loadVoiceSettings`:

```js
const loadVoiceSettings = (rid) =>
  Restaurant.findById(rid).select('settings.fastPos flags.posVoiceGuestAssist').lean()
    .then((r) => ({
      enabled: r?.settings?.fastPos?.voiceEnabled !== false,
      // F6 (#176): whether "table chalu kar do" opens a guest-listening window.
      guestAssist: r?.flags?.posVoiceGuestAssist === true,
    }));
```

In `server/src/controllers/posVoice.controller.js`, add the import at the top:

```js
import { guestWindowFor } from '../services/voice/guest/guestWindow.js';
```

and replace the final `res.json(...)` of `postUtterance`:

```js
      // F6 (#176): opening a table opens the guest-listening window on the phone.
      const guestWindow = action?.action === 'open_table'
        ? guestWindowFor({ enabled: settings?.guestAssist === true, table: action.table })
        : null;
      res.json({
        transcript, kind: route.kind, action,
        question: route.kind === 'question' ? route.question : undefined,
        ...(guestWindow ? { guestWindow } : {}),
      });
```

In `server/src/controllers/posVoiceTurn.controller.js`, add the import:

```js
import { guestWindowFor } from '../services/voice/guest/guestWindow.js';
```

change `runTurn`'s signature to receive the restaurant:

```js
  async function runTurn(req, { deviceId, audio, transcript: heard, turnId, restaurant = null }) {
```

replace its final `return answer(out.say, out.draft);` with:

```js
    const response = await answer(out.say, out.draft);
    // F6 (#176): the table actually opened → the phone opens its guest window.
    const opened = out.say.find((l) => l.lineId === 'draft_table_opened');
    const guestWindow = opened
      ? guestWindowFor({ enabled: restaurant?.flags?.posVoiceGuestAssist === true, table: opened.params?.tableNumber })
      : null;
    if (guestWindow) response.guestWindow = guestWindow;
    return response;
```

and in `postTurn` pass it:

```js
        response = await runTurn(req, { ...parsed, turnId, restaurant });
```

- [ ] **Step 4: Run to verify they pass**

Run: same as Step 2. Expected: PASS, 0 failures (all existing tests in both controller files still pass).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/guest/guestWindow.js server/src/services/voice/guest/__tests__/guestWindow.test.js server/src/controllers/posVoice.instance.js server/src/controllers/posVoice.controller.js server/src/controllers/posVoiceTurn.controller.js server/src/controllers/__tests__/posVoice.controller.test.js server/src/controllers/__tests__/posVoiceTurn.controller.test.js
git commit -m "feat(chotu): opening a table opens the guest window on the phone (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Close the window at the punch — `voice:guest_window_close`

**Files:**
- Create: `server/src/services/voice/guest/guestWindowClose.js`
- Modify: `server/src/sockets/rooms.js` (`emitToBoards` + lazy hook + test seam)
- Test: `server/src/services/voice/guest/__tests__/guestWindowClose.test.js`
- Test: `server/src/sockets/rooms.guestWindow.test.js`

**Interfaces:**
- Produces: `closeGuestWindow(io, rid, order, RestaurantModel = Restaurant) → Promise<boolean>`; socket event `voice:guest_window_close` `{ table: number|null }` to room `staff:<punchedBy>`; `setGuestWindowCloseHookForTest(fn) → previous`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/voice/guest/__tests__/guestWindowClose.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closeGuestWindow } from '../guestWindowClose.js';

const fakeIo = () => {
  const sent = [];
  return { sent, to: (room) => ({ emit: (ev, p) => sent.push([room, ev, p]) }) };
};
const model = (flags) => ({ findById: () => ({ select: () => ({ lean: async () => (flags ? { flags } : null) }) }) });

describe('F6 — the punch closes the guest window', () => {
  it('tells the captain who punched, for that table', async () => {
    const io = fakeIo();
    assert.equal(await closeGuestWindow(io, 'r1', { punchedBy: 'cap1', tableNumber: 4 }, model({ posVoiceGuestAssist: true })), true);
    assert.deepEqual(io.sent, [['staff:cap1', 'voice:guest_window_close', { table: 4 }]]);
  });

  it('no table on the order → table null (closes any window on that phone)', async () => {
    const io = fakeIo();
    await closeGuestWindow(io, 'r1', { punchedBy: 'cap1' }, model({ posVoiceGuestAssist: true }));
    assert.deepEqual(io.sent[0][2], { table: null });
  });

  it('flag off, no punchedBy, or no io → nothing sent', async () => {
    const io = fakeIo();
    assert.equal(await closeGuestWindow(io, 'r1', { punchedBy: 'cap1', tableNumber: 4 }, model({})), false);
    assert.equal(await closeGuestWindow(io, 'r1', { tableNumber: 4 }, model({ posVoiceGuestAssist: true })), false);
    assert.equal(await closeGuestWindow(null, 'r1', { punchedBy: 'cap1' }, model({ posVoiceGuestAssist: true })), false);
    assert.equal(io.sent.length, 0);
  });
});
```

```js
// server/src/sockets/rooms.guestWindow.test.js
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { emitToBoards, setGuestWindowCloseHookForTest, setOrderPunchedHookForTest } from './rooms.js';

describe('F6 — order:new reaches the guest-window close hook', () => {
  const calls = [];
  const prevClose = setGuestWindowCloseHookForTest((io, rid, order) => { calls.push(['close', rid, order._id]); });
  const prevPunch = setOrderPunchedHookForTest((rid, order) => { calls.push(['punched', rid, order._id]); });
  after(() => { setGuestWindowCloseHookForTest(prevClose); setOrderPunchedHookForTest(prevPunch); });

  const io = { to: () => ({ emit: () => {} }) };

  it('runs on order:new, before the kitchen hook', () => {
    emitToBoards(io, 'r1', 'order:new', { _id: 'o1' });
    assert.deepEqual(calls, [['close', 'r1', 'o1'], ['punched', 'r1', 'o1']]);
  });

  it('not on other events', () => {
    calls.length = 0;
    emitToBoards(io, 'r1', 'order:updated', { _id: 'o1' });
    assert.deepEqual(calls, []);
  });

  it('a throwing close hook never breaks the punch announcement', () => {
    calls.length = 0;
    setGuestWindowCloseHookForTest(() => { throw new Error('boom'); });
    assert.doesNotThrow(() => emitToBoards(io, 'r1', 'order:new', { _id: 'o2' }));
    assert.deepEqual(calls, [['punched', 'r1', 'o2']]);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test src/services/voice/guest/__tests__/guestWindowClose.test.js src/sockets/rooms.guestWindow.test.js`
Expected: FAIL — missing module / `setGuestWindowCloseHookForTest` not exported.

- [ ] **Step 3: Implement**

```js
// server/src/services/voice/guest/guestWindowClose.js
import Restaurant from '../../../models/Restaurant.js';

/**
 * F6 (#176): the punch closes the guest-listening window — whichever way it was
 * punched (voice, touch POS). Told to the captain who punched, for that table.
 */
export async function closeGuestWindow(io, rid, order, RestaurantModel = Restaurant) {
  if (!io || !order?.punchedBy) return false;
  const r = await RestaurantModel.findById(rid).select('flags.posVoiceGuestAssist').lean();
  if (r?.flags?.posVoiceGuestAssist !== true) return false;
  io.to(`staff:${order.punchedBy}`).emit('voice:guest_window_close', { table: order.tableNumber ?? null });
  return true;
}
```

In `server/src/sockets/rooms.js`, replace the `order:new` line inside `emitToBoards`:

```js
  if (event === 'order:new') {
    // F6 (#176): the punch closes the captain's guest-listening window.
    try { guestWindowCloseHook(io, rid, payload); } catch { /* never fails a punch */ }
    orderPunchedHook(rid, payload);
  }
```

and add after the `setOrderPunchedHookForTest` function:

```js
/** F6 (#176): loaded lazily and fire-and-forget, like the new-ticket hook. */
let guestWindowCloseHook = (io, rid, order) => {
  import('../services/voice/guest/guestWindowClose.js')
    .then(({ closeGuestWindow }) => closeGuestWindow(io, rid, order))
    .catch(() => {});
};

/** Test seam: swap the guest-window close hook. Returns the previous one. */
export function setGuestWindowCloseHookForTest(fn) {
  const prev = guestWindowCloseHook;
  guestWindowCloseHook = fn;
  return prev;
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd server && node --test src/services/voice/guest/__tests__/guestWindowClose.test.js src/sockets/rooms.guestWindow.test.js src/sockets/*.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/voice/guest/guestWindowClose.js server/src/services/voice/guest/__tests__/guestWindowClose.test.js server/src/sockets/rooms.js server/src/sockets/rooms.guestWindow.test.js
git commit -m "feat(chotu): the punch closes the captain's guest window, however it was punched (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Android — `GuestWindow` + `UtteranceFlow` routing

**Precondition (environment):** Gradle 8.7 cannot run on the only JDK on this machine (Android Studio's JBR is Java 25). A **JDK 17** is required, e.g. `brew install --cask temurin@17`, then `export JAVA_HOME=$(/usr/libexec/java_home -v 17)`. If no JDK 17 is available, report BLOCKED — do not change Gradle/AGP versions.

**Files:**
- Create: `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/GuestWindow.kt`
- Modify: `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/UtteranceFlow.kt`
- Test: `chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowTest.kt`
- Modify: `chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/UtteranceFlowTest.kt` (append tests)

**Interfaces:**
- Produces:
  - `class GuestWindow { fun open(table: Int, staffId: String, nowMs: Long, maxSec: Int); fun close(); fun closeFor(table: Int?); fun isOpen(nowMs: Long): Boolean; fun msLeft(nowMs: Long): Long; val table: Int?; val staffId: String? }` — all methods `@Synchronized`.
  - `UtteranceFlow(post, armedMs, isWakeReady, isSpeaking, postGuest: (FloatArray) -> Unit = {}, isGuestWindowOpen: () -> Boolean = { false })`.

- [ ] **Step 1: Write the failing tests**

```kotlin
// chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowTest.kt
package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GuestWindowTest {

    @Test
    fun opensForATableAndOwner() {
        val w = GuestWindow()
        w.open(table = 4, staffId = "cap1", nowMs = 0, maxSec = 300)
        assertTrue(w.isOpen(1_000))
        assertEquals(4, w.table)
        assertEquals("cap1", w.staffId)
    }

    @Test
    fun closesAtItsFixedDeadlineNotLater() {
        val w = GuestWindow()
        w.open(4, "cap1", nowMs = 0, maxSec = 300)
        assertTrue(w.isOpen(299_999))
        assertFalse(w.isOpen(300_001))
        assertEquals(0, w.msLeft(400_000))
    }

    @Test
    fun theDeadlineDoesNotSlide() {
        // Speech inside the window must not keep it open — 5 minutes is the cost cap.
        val w = GuestWindow()
        w.open(4, "cap1", nowMs = 0, maxSec = 300)
        w.isOpen(200_000)
        assertFalse(w.isOpen(301_000))
    }

    @Test
    fun closeShutsIt() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.close()
        assertFalse(w.isOpen(1))
        assertNull(w.table)
        assertNull(w.staffId)
    }

    @Test
    fun aPunchForAnotherTableLeavesThisOneOpen() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.closeFor(7)
        assertTrue(w.isOpen(1))
        w.closeFor(4)
        assertFalse(w.isOpen(1))
    }

    @Test
    fun aPunchWithNoTableClosesWhateverIsOpen() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.closeFor(null)
        assertFalse(w.isOpen(1))
    }

    @Test
    fun openingAnotherTableReopensForIt() {
        val w = GuestWindow()
        w.open(4, "cap1", 0, 300)
        w.open(9, "cap2", 100_000, 300)
        assertEquals(9, w.table)
        assertEquals("cap2", w.staffId)
        assertTrue(w.isOpen(350_000))
    }

    @Test
    fun neverOpenedIsClosed() {
        assertFalse(GuestWindow().isOpen(0))
    }
}
```

Append inside `class UtteranceFlowTest`:

```kotlin
    private fun guestFlow(
        posts: MutableList<FloatArray>,
        guestPosts: MutableList<FloatArray>,
        wakeReady: Boolean = true,
        windowOpen: Boolean = true,
        speaking: Boolean = false,
    ) = UtteranceFlow(
        post = { posts.add(it) },
        isWakeReady = { wakeReady },
        isSpeaking = { speaking },
        postGuest = { guestPosts.add(it) },
        isGuestWindowOpen = { windowOpen },
    )

    @Test
    fun f6_unaddressedSpeechInsideTheWindowGoesToTheGuestRoute() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertEquals(1, guest.size)
    }

    @Test
    fun f6_wakeWordSpeechInsideTheWindowStillGoesToTheNormalPath() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        val f = guestFlow(posts, guest)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 1200)
        assertEquals(1, posts.size)
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_outsideTheWindowUnaddressedSpeechIsStillDropped() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, windowOpen = false).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_wakeEngineNotReadyKeepsTheExistingFallback() {
        // Not ready → everything to the normal path, as before; never the guest route.
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, wakeReady = false).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertEquals(1, posts.size)
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_nothingIsSentWhileChotuIsSpeaking() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, speaking = true).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_emptyAudioGoesNowhere() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest).onSpeechEnd(FloatArray(0), nowMs = 500)
        assertTrue(guest.isEmpty())
    }
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd chotu-android && JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew :app:testDebugUnitTest --tests 'com.restrobomb.chotu.service.GuestWindowTest' --tests 'com.restrobomb.chotu.service.UtteranceFlowTest'`
Expected: FAIL — compilation errors (`GuestWindow` unresolved, `postGuest` not a parameter).

- [ ] **Step 3: Implement**

```kotlin
// chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/GuestWindow.kt
package com.restrobomb.chotu.service

/**
 * F6 (#176): the stretch between "table chalu kar do" and the punch when Chotu
 * listens without the wake word, for what the GUEST asks the captain.
 *
 * The wake word is the cost boundary (see UtteranceFlow). This window replaces it
 * for a bounded time, which is what makes guest-assist affordable — so the
 * deadline is fixed at opening and never slides. Opened only when the server says
 * so (the store's flag), closed by the punch, a cancel, the server's close event,
 * or the deadline.
 *
 * Pure and synchronised: the mic thread, the IO poster and the socket thread all
 * touch it.
 */
class GuestWindow {
    private var deadline = 0L

    var table: Int? = null
        @Synchronized get
        private set

    /** The captain who opened it — guest speech is posted as them, never "identified". */
    var staffId: String? = null
        @Synchronized get
        private set

    @Synchronized
    fun open(table: Int, staffId: String, nowMs: Long, maxSec: Int) {
        this.table = table
        this.staffId = staffId
        deadline = nowMs + maxSec * 1000L
    }

    @Synchronized
    fun close() {
        table = null
        staffId = null
        deadline = 0L
    }

    /** The server's `voice:guest_window_close`: null means any table. */
    @Synchronized
    fun closeFor(table: Int?) {
        if (table == null || table == this.table) close()
    }

    @Synchronized
    fun isOpen(nowMs: Long): Boolean = table != null && nowMs <= deadline

    @Synchronized
    fun msLeft(nowMs: Long): Long = if (isOpen(nowMs)) deadline - nowMs else 0L
}
```

Replace `UtteranceFlow`'s constructor and `onSpeechEnd` in `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/UtteranceFlow.kt`:

```kotlin
class UtteranceFlow(
    private val post: (FloatArray) -> Unit,
    private val armedMs: Long = 8_000,
    private val isWakeReady: () -> Boolean,
    private val isSpeaking: () -> Boolean,
    /** F6 (#176): un-addressed speech inside an open guest window. */
    private val postGuest: (FloatArray) -> Unit = {},
    private val isGuestWindowOpen: () -> Boolean = { false },
) {
```

```kotlin
    fun onSpeechEnd(pcm: FloatArray, nowMs: Long) {
        if (pcm.isEmpty()) return

        val wakeReady = isWakeReady()
        val awake = armed && nowMs <= armedUntil
        val speaking = isSpeaking()

        // F6: inside a guest window, speech nobody addressed to Chotu is the GUEST
        // asking the captain. Only when the wake engine is ready — without it the
        // phone cannot tell addressed from not, and the fallback below stands.
        if (wakeReady && !awake && !speaking && isGuestWindowOpen()) {
            postGuest(pcm)
            return
        }

        // Same three-way rule as the web client's wakeGate.js, so the phone and the
        // tablet cannot disagree about when Chotu is listening.
        if (!shouldSend(wakeReady = wakeReady, awake = awake, ttsPlaying = speaking)) return

        // Consume the arming: one wake, one utterance.
        armed = false
        post(pcm)
    }
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd chotu-android && JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew :app:testDebugUnitTest`
Expected: BUILD SUCCESSFUL; every unit test passes (the 8 new `GuestWindowTest`, 6 new `UtteranceFlowTest`, and all existing tests).

- [ ] **Step 5: Commit**

```bash
git add chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/GuestWindow.kt chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/UtteranceFlow.kt chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowTest.kt chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/UtteranceFlowTest.kt
git commit -m "feat(chotu-android): a five-minute guest window, and where un-addressed speech goes in it (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Android — wire the window into `ChotuService`

Same JDK 17 precondition as Task 7.

**Files:**
- Modify: `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/UtterancePoster.kt` (add `postGuest`)
- Modify: `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/SocketIoClient.kt` (constructor param + listener)
- Modify: `chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/ChotuService.kt`
- Test: `chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowParseTest.kt` (create)

**Interfaces:**
- Consumes: `GuestWindow`, `UtteranceFlow(postGuest, isGuestWindowOpen)` (Task 7); server `guestWindow` field (Task 5), `POST /pos/voice/guest` → `{ suggested }` (Task 4), socket `voice:guest_window_close { table }` (Task 6).
- Produces: `fun guestWindowOf(raw: org.json.JSONObject?): Pair<Int, Int>?` (table, maxSec) in `UtterancePoster.kt`; `UtterancePoster.postGuest(pcm): Boolean?`; `SocketIoClient(..., onGuestWindowClose: (Int?) -> Unit = {})`.

- [ ] **Step 1: Write the failing parse test**

```kotlin
// chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowParseTest.kt
package com.restrobomb.chotu.service

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GuestWindowParseTest {
    @Test
    fun readsTheServersWindow() {
        val raw = JSONObject("""{"action":{"action":"open_table","table":4},"guestWindow":{"table":4,"maxSec":300}}""")
        assertEquals(4 to 300, guestWindowOf(raw))
    }

    @Test
    fun noWindowWhenTheServerSentNone() {
        assertNull(guestWindowOf(JSONObject("""{"action":{"action":"open_table","table":4}}""")))
        assertNull(guestWindowOf(null))
    }

    @Test
    fun aBrokenWindowIsIgnored() {
        assertNull(guestWindowOf(JSONObject("""{"guestWindow":{"table":0,"maxSec":300}}""")))
        assertNull(guestWindowOf(JSONObject("""{"guestWindow":{"table":4,"maxSec":0}}""")))
    }
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd chotu-android && JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew :app:testDebugUnitTest --tests 'com.restrobomb.chotu.service.GuestWindowParseTest'`
Expected: FAIL — `guestWindowOf` unresolved.

- [ ] **Step 3: `UtterancePoster` — parse + guest post**

Add at the bottom of `UtterancePoster.kt` (top level, outside the class):

```kotlin
/** F6 (#176): the server's `guestWindow` on an `open_table` response → (table, maxSec). */
fun guestWindowOf(raw: JSONObject?): Pair<Int, Int>? {
    val gw = raw?.optJSONObject("guestWindow") ?: return null
    val table = gw.optInt("table", 0)
    val maxSec = gw.optInt("maxSec", 0)
    return if (table > 0 && maxSec > 0) table to maxSec else null
}
```

Add inside `class UtterancePoster`, after `post`:

```kotlin
    /**
     * F6 (#176): un-addressed speech inside a guest window. The answer comes back
     * as a whisper; the reply only says whether there was one. Null on any failure
     * — one unheard guest question, never a retry.
     */
    fun postGuest(pcm: FloatArray): Boolean? {
        val cookie = sessionCookie() ?: return null
        val wav = encodeWav(pcm, MODEL_SAMPLE_RATE)
        val url = URL("$baseUrl/api/v1/restaurants/$restaurantId/pos/voice/guest")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("Content-Type", "audio/wav")
            setRequestProperty("Cookie", sessionCookieHeader(cookie))
        }
        return try {
            conn.outputStream.use { it.write(wav) }
            if (conn.responseCode !in 200..299) {
                Log.w(TAG, "guest post: HTTP ${conn.responseCode}")
                return null
            }
            JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optBoolean("suggested", false)
        } catch (e: Exception) {
            Log.w(TAG, "guest post failed: ${e.message}")
            null
        } finally {
            conn.disconnect()
        }
    }
```

- [ ] **Step 4: `SocketIoClient` — the close event**

Add a constructor parameter after `onConn` (keep a default so other callers compile):

```kotlin
    /** F6 (#176): the punch closed the guest window; null table = any. */
    private val onGuestWindowClose: (Int?) -> Unit = {},
```

and next to `on("voice:whisper") …`:

```kotlin
            on("voice:guest_window_close") { args ->
                val o = args.firstOrNull() as? JSONObject
                onGuestWindowClose(if (o == null || o.isNull("table")) null else o.optInt("table"))
            }
```

- [ ] **Step 5: `ChotuService` — wiring**

Add fields next to `private val reply = ReplyListener()`:

```kotlin
    /** F6 (#176): open between "table chalu kar do" and the punch, when the store has guest-assist. */
    private val guestWindow = GuestWindow()
    /** Speech onset inside the guest window — same rules as the reply listener, no arming. */
    private val guestOnset = ReplyListener()
```

Construct `UtteranceFlow` with the guest route:

```kotlin
        flow = UtteranceFlow(
            post = { pcm -> lifecycleScope.launch(Dispatchers.IO) { postUtterance(pcm) } },
            isWakeReady = { wake?.ready == true },
            isSpeaking = { player?.isSpeaking == true },
            postGuest = { pcm -> lifecycleScope.launch(Dispatchers.IO) { postGuest(pcm) } },
            isGuestWindowOpen = { guestWindow.isOpen(System.currentTimeMillis()) },
        )
```

Pass the close event when building each person's `SocketIoClient` (after `onConn = { … },`):

```kotlin
                    onGuestWindowClose = { table -> guestWindow.closeFor(table) },
```

In `postUtterance`, pass the speaker to `applyAction`:

```kotlin
        applyAction(poster.post(pcm), speaker)
```

Add `postGuest` after `postUtterance`:

```kotlin
    /**
     * F6: guest speech is posted as the captain who opened the window. It is never
     * run through speaker identification — a guest is not enrolled, and asking
     * "Kaun bol raha hai?" at the table is exactly wrong.
     */
    private fun postGuest(pcm: FloatArray) {
        val owner = guestWindow.staffId ?: return
        val captain = presences[owner]?.person ?: return
        val suggested = UtterancePoster(
            baseUrl = config.serverUrl,
            sessionCookie = { cookieFor(captain) },
            restaurantId = captain.restaurantId,
        ).postGuest(pcm)
        android.util.Log.i(TAG, "guest question → suggested=$suggested")
    }
```

(If `Presence`'s person field has a different name, use it — check `data class Presence` in `ChotuService.kt`.)

Replace `applyAction`:

```kotlin
    private fun applyAction(action: VoiceAction?, speaker: com.restrobomb.chotu.data.Person? = null) {
        android.util.Log.i(TAG, "action=${action?.action} transcript=${action?.transcript}")

        // F6 (#176): the server opens the guest window on a table opening when the
        // store has guest-assist; the punch or a cancel closes it.
        when (action?.action) {
            "open_table" -> {
                val gw = guestWindowOf(action.raw)
                if (gw != null && speaker != null) {
                    guestWindow.open(gw.first, speaker.staffId, System.currentTimeMillis(), gw.second)
                } else {
                    guestWindow.close()
                }
            }
            "punch", "cancel_order" -> guestWindow.close()
        }

        // Only screen-changing actions navigate. Everything else — adds, punches,
        // totals — is already applied by the web POS itself once it is on the right
        // screen, so yanking the view would only get in the way.
        val nav = com.restrobomb.chotu.ui.navForAction(action, config.restaurantId) ?: return
        val script = com.restrobomb.chotu.ui.stashAndNavigateScript(nav, config.restaurantId)
        com.restrobomb.chotu.ui.WebAppActivity.runScript(this, script)
    }
```

In `onFrame`, inside `if (!capturing) { … }`, replace the reply-listener block so the guest onset is tried when no reply started:

```kotlin
        if (!capturing) {
            // The answer to a question Chotu just asked starts recording by itself,
            // lead-in included, so "ho gaya" keeps its "ho".
            val speaking = player?.isSpeaking == true
            val replyRoll = reply.feed(frame, now, chotuSpeaking = speaking)
            if (replyRoll != null) {
                flow?.onReplyStart(now)
                startCapture(replyRoll)
                android.util.Log.i(TAG, "answer started — recording the reply (no wake word needed)")
                return
            }
            // F6: inside a guest window, any speech starts a capture WITHOUT arming —
            // UtteranceFlow then sends it to the guest route unless a wake word fired.
            if (guestWindow.isOpen(now)) {
                if (!guestOnset.isOpen(now)) guestOnset.open(now, guestWindow.msLeft(now))
                val guestRoll = guestOnset.feed(frame, now, chotuSpeaking = speaking) ?: return
                startCapture(guestRoll)
            }
            return
        }
```

and add the helper next to `onFrame`:

```kotlin
    private fun startCapture(preRoll: List<FloatArray>) {
        capturing = true
        captured.clear()
        quietFrames = 0
        preRoll.forEach { f -> f.forEach { captured.add(it) } }
    }
```

In `stopPipeline()`, add `guestWindow.close()`.

- [ ] **Step 6: Run tests and compile**

Run: `cd chotu-android && JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew :app:testDebugUnitTest :app:compileDebugKotlin`
Expected: BUILD SUCCESSFUL; all unit tests pass (3 new `GuestWindowParseTest`).

- [ ] **Step 7: Commit**

```bash
git add chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/UtterancePoster.kt chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/SocketIoClient.kt chotu-android/app/src/main/kotlin/com/restrobomb/chotu/service/ChotuService.kt chotu-android/app/src/test/kotlin/com/restrobomb/chotu/service/GuestWindowParseTest.kt
git commit -m "feat(chotu-android): listen at the table between opening it and the punch (F6, #176)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Regression + manual test notes

- [ ] **Step 1: Every F6 server test under plain `node --test`**

Run: `cd server && node --test --test-timeout=120000 $(git diff --name-only 1f23e944..HEAD -- 'server/*.test.js' | sed 's#^server/##')`
Expected: 0 failures.

- [ ] **Step 2: Whole node:test half, one file at a time** (a 150 s cap that kills the whole process group; `npm run test:node` cannot finish — five files hang on `voice-engine`):

```bash
cd server
T=$(mktemp -d)
cat > $T/one.sh <<'EOF'
#!/bin/bash
perl -e 'my $p=fork; if(!$p){setpgrp(0,0); exec @ARGV; exit 127} $SIG{ALRM}=sub{kill "KILL",-$p; exit 142}; alarm 150; waitpid($p,0); exit($?>>8)' node --test --test-timeout=120000 "$1" >/dev/null 2>&1
echo "$? $1"
EOF
chmod +x $T/one.sh
grep -rl "from 'node:test'" src --include='*.test.js' | sort | xargs -P 6 -I{} $T/one.sh {} | grep -v '^0 ' | sort -k2
```
Expected: only files already non-clean on `voice-engine` 1f23e944: routeCoverage, groupLeaderboard, groupOffers, groupSummary, brainAdvisor, cms.controller, expenses.controller, groupMemberAdmin, hubSnapshot, marketing.controller, menuAddonsPersistence.repro, menuTaxExempt, menuZonePersistence, quickPurchase, marketingReview.routes, opsNotification, aggregatorSync.service, blogPolicy, blogPost.service, gstCollected, salesIdentity, sessionInvoiceClassic, sessionManagerCircuit, todaySummary, closeRegister. Any other file: re-run alone, then on a detached `1f23e944` worktree, report verbatim. Also confirm `routeCoverage` lists the same 10 ungoverned paths as base (not `/RID/pos/voice/guest`) and `hubSnapshot` flags only `posVoiceSpine` (not `posVoiceGuestAssist`).

- [ ] **Step 3: vitest half**

Run: `cd server && npm run test:vitest 2>&1 | tail -8`
Expected: the same 5 files / 13 tests fail as on base (expenses.integration, phonepeConfirm, publicKioskConfig, kot.guard, printer.guard).

- [ ] **Step 4: Android**

Run: `cd chotu-android && JAVA_HOME=$(/usr/libexec/java_home -v 17) ./gradlew :app:testDebugUnitTest :app:assembleDebug`
Expected: BUILD SUCCESSFUL.

- [ ] **Step 5: Invariant greps**

Run: `grep -n "posVoiceGuestAssist" server/src/controllers/superadmin.controller.js client/src/pages/superadmin/FlagsCard.jsx` → no output.
Run: `grep -rn "VoiceTurn\|VoiceMiss\|ChotuScopeAudit\|turnLog\|logMiss\|scopeGate" server/src/controllers/posVoiceGuest.controller.js server/src/controllers/posVoiceGuest.instance.js server/src/services/voice/guest/` → no output.
Run: `grep -rln "mock.module(" server/src --include='*.test.js'` → no output.

- [ ] **Step 6: Report to Swati, with the manual test checklist** (do not push or open a PR without an explicit yes):

On `restrobomb_test` (Sip & Kush), with `USE_DEV_DB=1 node src/scripts/enable-guest-assist.js "Sip & Kush" --apply`, a debug build on a real phone, and the dashboard signed in:
1. "Suno Chotu, table chaar chalu kar do" → Chotu acks; logcat shows the guest window opened for table 4.
2. Without the wake word, a second person asks "aapke yahan spicy kya hai?" → the captain hears "Spicy mein … — suggest karo."
3. Table talk ("paani milega") → no whisper.
4. "Suno Chotu, punch kar do" (or punch on the touch POS) → logcat shows the window closed; further table talk is not posted.
5. Open a table and wait 5 minutes → the window closes on its own.
6. Turn the flag off with `--apply --off` mid-window → guest posts get 404 (logcat), no whisper.
7. Check the test DB: no new `voiceturns`, `voicemisses` or `chotuscopeaudits` rows from steps 2–3.
