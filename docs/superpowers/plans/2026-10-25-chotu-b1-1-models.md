# Chotu B1.1 — Note, Goal, Day and Prefs models Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Four Mongoose models — `ChotuNote`, `ChotuGoal`, `ChotuDay`, `ChotuPrefs` — with the indexes Track B relies on, proven on mongodb-memory-server.

**Architecture:** Plain schema files in `server/src/models/`, same shape as `ChotuScopeAudit.js` / `Notification.js` (`mongoose.models.X || mongoose.model(...)`, ES modules). No routes, no services: B1.2 adds the flag, B1.3 the read API. Field set is the minimum the later Track B tasks (B2–B10) name, so they add behaviour without reshaping documents.

**Tech Stack:** Node 20, Mongoose, `node:test` + `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md` (row B1.1; field needs traced from B2.1, B3.1, B3.2, B4.3, B5.2, B7.3, B8.1, B10).

**Branch:** `feat/chotu-b1-1-models` off `origin/voice-engine`. Worktree `~/Desktop/restrobomb.worktrees/chotu-b1-1`.

## Global Constraints

- Contract C8: B owns `services/chotu/**`; models live in `server/src/models/` as every other model does.
- Contract C6: one note type for every surface — `ChotuNote` is that type. No per-channel note models.
- "dedupeKey unique per day" — uniqueness is per recipient per business day: `(restaurantId, staffId, businessDay, dedupeKey)`.
- `staffId` is the recipient's `req.user.id`. For an owner that is the **restaurant `_id`** (see `auth.controller.js` owner `signToken({ id: restaurant._id })`); for staff it is the `Staff._id`. Type `ObjectId`.
- `businessDay` is the outlet-local `YYYY-MM-DD` from `businessDayKey(date, settings.timezone, businessDayOffsetMinutes(restaurant))` (`utils/analyticsPeriod.js`, `utils/operatingHours.js`). Stored as a string, validated `/^\d{4}-\d{2}-\d{2}$/`.
- Score is an integer 1–5; at most 2 reasons (B2.1 "score 1–5 + top 2 reasons").
- At most 3 active goals per outlet (B7.3) — exported as `MAX_ACTIVE_GOALS = 3`; enforcement lives in B7.3, not in the schema.
- Tests use `node:test` (`import { test } from 'node:test'`), so `npm run test:node` picks them up.

## Review Focus

- Same `dedupeKey` for two different people on the same day must both insert (owner and manager each get the note) — pinned in Task 1.
- Same `dedupeKey` for the same person on the **next** business day must insert (daily alert repeats) — pinned in Task 1.
- An owner recipient (`staffId` = restaurant id) and a manager recipient on one outlet must not collide on `ChotuPrefs` — pinned in Task 2.
- A second reply from the same person on the same `ChotuDay` must replace, not append — `ChotuDay.setReply` pinned in Task 2.
- `syncIndexes()` must build every declared index on an empty DB without error (a bad partial filter only fails at build time) — pinned in both tasks.

---

### Task 1: `ChotuNote`

**Files:**
- Create: `server/src/models/ChotuNote.js`
- Test: `server/src/models/chotuNote.test.js`

**Interfaces:**
- Produces: default export `ChotuNote` model; named exports `NOTE_KINDS = ['morning','night','monday','alert']`, `NOTE_STATUSES = ['unread','read','snoozed','done']`, `NOTE_SEVERITIES = ['info','attention','urgent']`, `NOTE_LANGS = ['hinglish','en','hi']`.

Fields (all on one schema, `timestamps: { createdAt: true, updatedAt: true }`):

| Field | Type | Rule |
|---|---|---|
| `restaurantId` | ObjectId ref Restaurant | required |
| `staffId` | ObjectId | required — recipient (see Global Constraints) |
| `role` | String | recipient role at write time, default null |
| `kind` | String enum `NOTE_KINDS` | required |
| `topic` | String | required, trimmed (scope topic; validated by B3.3 routing, not here) |
| `source` | String | default null (B9 source key, e.g. `review_radar`) |
| `severity` | String enum `NOTE_SEVERITIES` | default `info` (`attention`/`urgent` feed ABHI DHYAAN DO) |
| `title` | String | default `''` |
| `body` | String | required |
| `lang` | String enum `NOTE_LANGS` | default `hinglish` |
| `facts` | Mixed | default `{}` (numbers the composer may cite — B4.2 digit guard) |
| `screen` | String | default null (strip target — B8.1) |
| `refType`, `refId`, `deepLink` | String / ObjectId / String | default null |
| `businessDay` | String | required, `/^\d{4}-\d{2}-\d{2}$/` |
| `dedupeKey` | String | required |
| `status` | String enum `NOTE_STATUSES` | default `unread` |
| `readAt`, `snoozedUntil`, `doneAt` | Date | default null |
| `delivered.app`, `delivered.whatsapp` | Date | default null (B4.3) |
| `escalatedAt` | Date | default null; `escalatedFromNoteId` ObjectId default null (B3.2) |

Indexes:
- `{ restaurantId: 1, createdAt: -1 }`
- `{ restaurantId: 1, staffId: 1, businessDay: 1, dedupeKey: 1 }` unique
- `{ staffId: 1, status: 1, createdAt: -1 }`

- [ ] **Step 1: Write the failing tests** in `chotuNote.test.js` (memory-server boot/teardown as in `routes/hrFlagGate.test.js`; `beforeEach` → `ChotuNote.deleteMany({})`; helper `note(overrides)` returning a valid doc with `kind:'alert', topic:'stock', body:'x', businessDay:'2026-10-25', dedupeKey:'low:paneer'`):
  - `syncIndexes builds all three indexes` — after `ChotuNote.syncIndexes()`, `listIndexes()` contains keys matching each index above and the dedupe one has `unique: true`.
  - `defaults` — created note has `status:'unread'`, `severity:'info'`, `lang:'hinglish'`, `delivered.whatsapp === null`.
  - `rejects a duplicate for the same person and day` — second `create` with same restaurantId/staffId/businessDay/dedupeKey rejects with `code === 11000`.
  - `allows the same key for a different person` — same fields, other `staffId` → resolves.
  - `allows the same key on the next business day` — `businessDay:'2026-10-26'` → resolves.
  - `rejects a bad businessDay` — `'25-10-2026'` → `ValidationError`.
  - `rejects an unknown kind and severity` — `kind:'weekly'` and `severity:'red'` each → `ValidationError`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/models/chotuNote.test.js`
Expected: FAIL — `Cannot find module '../models/ChotuNote.js'` (or similar).

- [ ] **Step 3: Implement `server/src/models/ChotuNote.js`** per the table and indexes. Header comment: one note type for every surface (C6); `staffId` is `req.user.id` (owner = restaurant id).

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/models/chotuNote.test.js`
Expected: all 7 tests PASS.

- [ ] **Step 5: Commit** (also commits the spec + this plan, the branch's first commit)

```bash
git add server/src/models/ChotuNote.js server/src/models/chotuNote.test.js \
  docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md \
  docs/superpowers/plans/2026-10-25-chotu-b1-1-models.md
git commit -m "feat(chotu): ChotuNote, the one note every surface reads (B1.1)"
```

---

### Task 2: `ChotuGoal`, `ChotuDay`, `ChotuPrefs`

**Files:**
- Create: `server/src/models/ChotuGoal.js`, `server/src/models/ChotuDay.js`, `server/src/models/ChotuPrefs.js`
- Test: `server/src/models/chotuGoalDayPrefs.test.js`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `ChotuGoal` default; named `GOAL_TYPES = ['revenue','weak_period','regulars','custom']`, `GOAL_STATUSES = ['active','done','archived']`, `MAX_ACTIVE_GOALS = 3`.
  - `ChotuDay` default; static `ChotuDay.setReply(restaurantId, businessDay, { staffId, value, raw }) → Promise<doc>` — upsert the day, replace that staff's reply.
  - `ChotuPrefs` default; named `PREF_VOLUMES = ['normal','less']`; static `ChotuPrefs.forUser(restaurantId, staffId) → Promise<doc>` — find-or-create with defaults (upsert, `setDefaultsOnInsert`).

`ChotuGoal` fields: `restaurantId` (req), `createdBy` ObjectId (req), `type` enum `GOAL_TYPES` (req), `title` String (req, trimmed, max 80), `target` Number (min 0, default null), `unit` String default null, `startDay`/`endDay` String `YYYY-MM-DD` (req), `params` Mixed default `{}` (weak-period window, custom text), `progress: { value: Number default 0, pace: Number default null, computedAt: Date default null }`, `status` enum default `active`. Timestamps. Index `{ restaurantId: 1, status: 1 }`.

`ChotuDay` fields: `restaurantId` (req), `businessDay` (req, `YYYY-MM-DD`), `score` Number int 1–5 default null, `reasons: [{ key: String req, text: String req }]` validator length ≤ 2, `inputs` Mixed default `{}`, `computedAt` Date default null, `replies: [{ staffId: ObjectId req, value: Number int 1–5 default null, raw: String default '', at: Date default now }]`. Timestamps. Index `{ restaurantId: 1, businessDay: 1 }` unique; `{ 'replies.staffId': 1 }`.

`ChotuPrefs` fields: `restaurantId` (req), `staffId` (req), `whatsapp` Boolean default true (B5.2 "stop / band karo" → false), `volume` enum `PREF_VOLUMES` default `normal` (B5.2 "kam / less"), `lang` enum `['hinglish','en','hi']` default `hinglish`, `quietHours: { start: String default null, end: String default null }` both `/^([01]\d|2[0-3]):[0-5]\d$/` when set (null = rules default, B3.1), `mutedTopics: [String]` default `[]`. Timestamps. Index `{ restaurantId: 1, staffId: 1 }` unique.

- [ ] **Step 1: Write the failing tests** in `chotuGoalDayPrefs.test.js`:
  - `syncIndexes builds every index on all three models` — each model's `syncIndexes()` resolves; the `ChotuDay` and `ChotuPrefs` compound indexes are `unique: true`.
  - `goal: rejects an unknown type`, `goal: defaults status active and progress.value 0`, `goal: MAX_ACTIVE_GOALS is 3`.
  - `day: rejects score 0 and 6, and 2.5` — each `ValidationError`.
  - `day: rejects three reasons` — `ValidationError`.
  - `day: one doc per outlet per business day` — second create same pair → `code === 11000`.
  - `day: setReply upserts the day and replaces a person's reply` — `setReply(r, '2026-10-25', { staffId: a, value: 4, raw: 'char' })` then `{ staffId: a, value: 2, raw: 'do' }` then `{ staffId: b, value: 5, raw: '5' }` → one doc, `replies.length === 2`, a's value `2`.
  - `prefs: forUser creates defaults once` — two calls return the same `_id`; `whatsapp === true`, `volume === 'normal'`, `quietHours.start === null`.
  - `prefs: owner and manager on one outlet are separate rows` — `forUser(r, r._id)` and `forUser(r, managerId)` → different `_id`s.
  - `prefs: rejects quietHours '25:00'` — `ValidationError`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/models/chotuGoalDayPrefs.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the three model files.** `setReply`: `findOneAndUpdate({restaurantId, businessDay}, {$setOnInsert:{restaurantId,businessDay}}, {upsert:true,new:true})`, then `$pull` that staffId's reply and `$push` the new one as two separate updates (Mongo refuses both operators on `replies` in one update), and return the re-read doc. `forUser`: `findOneAndUpdate({restaurantId, staffId}, {$setOnInsert:{restaurantId, staffId}}, {upsert:true, new:true, setDefaultsOnInsert:true})`.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/models/chotuNote.test.js src/models/chotuGoalDayPrefs.test.js`
Expected: all PASS.

- [ ] **Step 5: Run the node suite for regressions**

Run: `cd server && npm run test:node 2>&1 | tail -15`
Expected: no new failures vs `origin/voice-engine` baseline (record the baseline failure list before Task 1 if any).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/ChotuGoal.js server/src/models/ChotuDay.js server/src/models/ChotuPrefs.js server/src/models/chotuGoalDayPrefs.test.js
git commit -m "feat(chotu): goal, day-score and per-person prefs models (B1.1)"
```
