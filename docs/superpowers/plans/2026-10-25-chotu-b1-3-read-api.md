# Chotu B1.3 — Notes read API, `/today`, prefs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The read side of Chotu notes — list my notes, act on one (read / snooze / done), one `/today` payload for the notebook, and my prefs — all per-person and tenant-safe.

**Architecture:** Extends `routes/chotu.routes.js` and `controllers/chotu.controller.js` from B1.2; every route uses `...chotuGate`. Query and DTO logic goes in `services/chotu/notes.service.js` so B4/B7/B8 reuse it. A person only ever sees rows where `restaurantId = :restaurantId` **and** `staffId = req.user.id`; anything else is 404.

**Tech Stack:** Node 20, Express 4, Mongoose, `node:test`, `supertest`, `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md` (row B1.3; `/today` shape driven by B7.1, attention cap by B7.1 "ABHI DHYAAN DO (max 3)", prefs fields by B5.2).

**Branch:** `feat/chotu-b1-3-read-api` stacked on `feat/chotu-b1-2-flag-tier`. Worktree `~/Desktop/restrobomb.worktrees/chotu-b1-3`. PR targets `voice-engine`; merge B1.1 then B1.2 first.

## Global Constraints

- Base path `/api/v1/restaurants/:restaurantId/chotu`. Gate `...chotuGate` (owner/manager, outlet match, flag) on every route.
- Ownership filter on every note read/write: `{ _id, restaurantId: req.params.restaurantId, staffId: req.user.id }`. Miss → `404 { error: 'Not found' }`. Malformed `:id` → 400 via `validateObjectId('id')` (`middleware/validateObjectId.js`).
- Effective status: a `snoozed` note whose `snoozedUntil <= now` is reported and filtered as `unread`.
- The DTO never carries `staffId`, `dedupeKey`, `facts` or `delivered` (facts are composer input; delivery is internal).
- Attention list = effective-unread notes with `severity ∈ {attention, urgent}`, newest first, **max 3**.
- `businessDay` for `/today` = `businessDayKey(now, r.settings.timezone || 'Asia/Kolkata', businessDayOffsetMinutes(r))` using `req.chotuRestaurant` from `requireChotu`.
- Error shape `{ error: 'message' }`.

## Review Focus

- Manager A and owner on the same outlet: A must get 404 acting on the owner's note id — pinned in Task 1.
- A snoozed note whose time has passed must count in `unreadCount` and reappear under `status=unread` — pinned in Task 1 and Task 2.
- `done` is terminal: `read` or `snooze` on a done note leaves it `done` (returns 200 with unchanged note) — pinned in Task 1.
- Business day near midnight with `businessDayStart: '06:00'`: a note with yesterday's `businessDay` at 02:00 local is still "today" — pinned in Task 2.
- PATCH prefs with `staffId`/`restaurantId`/unknown keys must 400, never overwrite ownership — pinned in Task 3.

---

### Task 1: List notes + read / snooze / done

**Files:**
- Create: `server/src/services/chotu/notes.service.js`
- Modify: `server/src/controllers/chotu.controller.js`, `server/src/routes/chotu.routes.js`
- Test: `server/src/services/chotu/__tests__/notes.service.test.js`, `server/src/routes/chotuNotes.test.js`

**Interfaces:**
- Consumes: `ChotuNote`, `NOTE_STATUSES` (B1.1); `chotuGate`, `req.chotuRestaurant`, `req.chotuTier` (B1.2).
- Produces (`notes.service.js`):
  - `effectiveStatus(note, now = new Date()) → 'unread'|'read'|'snoozed'|'done'`
  - `toNoteDto(note, now = new Date()) → { id, kind, topic, source, severity, title, body, lang, screen, refType, refId, deepLink, businessDay, status, createdAt, readAt, snoozedUntil, doneAt }` (`status` is effective)
  - `unreadFilter(now) → { $or: [{ status: 'unread' }, { status: 'snoozed', snoozedUntil: { $lte: now } }] }`
  - `listNotes({ restaurantId, staffId, status, topic, before, limit = 30 }, now = new Date()) → Promise<{ notes: Dto[], nextBefore: string|null }>` — newest first by `createdAt`; `before` is an ISO timestamp (exclusive); `limit` clamped to 1..100; `nextBefore` = last note's `createdAt` ISO when `notes.length === limit`, else null.
  - `actOnNote({ restaurantId, staffId, noteId, action, minutes }, now = new Date()) → Promise<Dto|null>` — `action ∈ {'read','snooze','done'}`; null when not found. `read`: `status='read', readAt=now`. `snooze`: `status='snoozed', snoozedUntil=now+minutes`. `done`: `status='done', doneAt=now`. A done note is returned unchanged for `read`/`snooze`.
- Routes:
  - `GET /:restaurantId/chotu/notes` → `200 { notes, nextBefore }`; 400 on bad `status` (not in `NOTE_STATUSES`) or unparsable `before`.
  - `POST /:restaurantId/chotu/notes/:id/read` | `/snooze` | `/done` → `200 { note }`. Snooze body `{ minutes }`, integer 15–1440, default 120; out of range → 400.

- [ ] **Step 1: Write the failing service tests** in `notes.service.test.js` (memory server; seed with `ChotuNote.create`, back-date with `collection.insertOne` where `createdAt` matters):
  - `effectiveStatus: expired snooze reads as unread; future snooze stays snoozed`.
  - `toNoteDto omits staffId, dedupeKey, facts, delivered`.
  - `listNotes returns only this person's notes on this outlet, newest first` — seed 2 for me, 1 for another staff same outlet, 1 for me on another outlet → 2 back, ordered.
  - `listNotes status=unread includes expired snoozes`.
  - `listNotes pages with before/limit` — 5 notes, `limit:2` → 2 + `nextBefore`; next call with it → next 2; last call → 1 + `nextBefore: null`.
  - `actOnNote: read, snooze 30, done set the right fields`; `done is terminal`; `returns null for someone else's note`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/chotu/__tests__/notes.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `notes.service.js`** per Interfaces. `actOnNote` uses one `findOneAndUpdate` with the ownership filter plus `status: { $ne: 'done' }`; if it returns null, re-read with the ownership filter alone to distinguish "done" (return its DTO) from "not found" (null).

- [ ] **Step 4: Run service tests to pass**

Run: `cd server && node --test src/services/chotu/__tests__/notes.service.test.js`
Expected: PASS.

- [ ] **Step 5: Write the failing route tests** in `chotuNotes.test.js` (boot + `issueToken` as in `chotuGate.test.js`; outlet `on` flag on, outlet `other` flag on):
  - `GET /notes returns my notes only` — owner sees own 2, not the manager's.
  - `GET /notes?status=bogus → 400`; `?before=nope → 400`.
  - `POST read/snooze/done → 200 with updated note`; `snooze minutes 5 → 400`, `minutes 2000 → 400`.
  - `manager acting on the owner's note → 404`.
  - `note id from another outlet via my outlet URL → 404`; `my token on other outlet's URL → 403`.
  - `malformed id → 400`.
  - `flag off → 404` on `GET /notes`.

- [ ] **Step 6: Run to verify failure**

Run: `cd server && node --test src/routes/chotuNotes.test.js`
Expected: FAIL — 404 (routes absent).

- [ ] **Step 7: Implement controller handlers** `listNotes`, `markRead`, `snooze`, `markDone` in `chotu.controller.js` (validate query/body, call service with `restaurantId: req.params.restaurantId`, `staffId: req.user.id`) and register the four routes in `chotu.routes.js` with `...chotuGate` and `validateObjectId('id')` on the `:id` routes.

- [ ] **Step 8: Run to verify pass**

Run: `cd server && node --test src/services/chotu/__tests__/notes.service.test.js src/routes/chotuNotes.test.js src/config/routeCoverage.test.js`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add server/src/services/chotu/notes.service.js server/src/services/chotu/__tests__/notes.service.test.js server/src/controllers/chotu.controller.js server/src/routes/chotu.routes.js server/src/routes/chotuNotes.test.js docs/superpowers/plans/2026-10-25-chotu-b1-3-read-api.md
git commit -m "feat(chotu): list my notes and mark read, snooze or done (B1.3)"
```

---

### Task 2: `GET /chotu/today`

**Files:**
- Modify: `server/src/services/chotu/notes.service.js`, `server/src/controllers/chotu.controller.js`, `server/src/routes/chotu.routes.js`
- Test: `server/src/routes/chotuToday.test.js`

**Interfaces:**
- Consumes: `toNoteDto`, `unreadFilter` (Task 1); `ChotuDay`, `ChotuGoal` (B1.1); `businessDayKey` (`utils/analyticsPeriod.js`), `businessDayOffsetMinutes` (`utils/operatingHours.js`).
- Produces: `buildToday({ restaurant, staffId, tier }, now = new Date()) → Promise<TodayDto>` where

```text
TodayDto = {
  businessDay: 'YYYY-MM-DD',
  tier: 'light' | 'full',
  day: null | { score, reasons: [{ key, text }], myReply: null | { value, raw, at } },
  attention: NoteDto[],      // max 3, effective-unread, severity attention|urgent, newest first, any day
  notes: NoteDto[],          // this person's notes with businessDay === today, newest first
  unreadCount: number,       // effective-unread, all days
  goals: [{ id, type, title, target, unit, startDay, endDay, progress }]  // status 'active'
}
```

  Route `GET /:restaurantId/chotu/today` → `200 TodayDto`.

- [ ] **Step 1: Write the failing tests** in `chotuToday.test.js` (control `now` by seeding relative to `new Date()` and computing the expected `businessDay` with the same helpers):
  - `empty outlet → day null, empty lists, unreadCount 0, businessDay is today`.
  - `day score present with my reply only` — `ChotuDay` with replies from me and another staff → `day.myReply.value` is mine.
  - `attention caps at 3 and skips info / read / done` — 5 urgent unread + 1 info + 1 read urgent → `attention.length === 3`, all urgent/attention.
  - `expired snooze counts in unreadCount`.
  - `notes holds only today's businessDay`.
  - `businessDayStart 06:00` — set `settings.businessDayStart: '06:00'`; the expected `businessDay` matches `businessDayKey(now, tz, 360)` (asserts the offset is applied).
  - `goals lists active only`.
  - `another person's notes never appear`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/routes/chotuToday.test.js`
Expected: FAIL — 404.

- [ ] **Step 3: Implement `buildToday`** (queries in `Promise.all`) and the `getToday` controller + route.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/routes/chotuToday.test.js src/routes/chotuNotes.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/chotu/notes.service.js server/src/controllers/chotu.controller.js server/src/routes/chotu.routes.js server/src/routes/chotuToday.test.js
git commit -m "feat(chotu): /today, the notebook's one payload (B1.3)"
```

---

### Task 3: `GET` / `PATCH /chotu/prefs`

**Files:**
- Modify: `server/src/controllers/chotu.controller.js`, `server/src/routes/chotu.routes.js`
- Test: `server/src/routes/chotuPrefs.test.js`

**Interfaces:**
- Consumes: `ChotuPrefs.forUser`, `PREF_VOLUMES` (B1.1).
- Produces:
  - `GET /:restaurantId/chotu/prefs` → `200 { prefs: { whatsapp, volume, lang, quietHours: { start, end }, mutedTopics } }` (creates defaults on first read).
  - `PATCH /:restaurantId/chotu/prefs` — allowed keys exactly `whatsapp` (boolean), `volume` (`PREF_VOLUMES`), `lang` (`hinglish|en|hi`), `quietHours` (`{ start, end }`, each `HH:MM` or null; both or neither), `mutedTopics` (array of non-empty strings, ≤ 20). Any other key, or a bad value → `400 { error }`. Success → `200 { prefs }`.

- [ ] **Step 1: Write the failing tests** in `chotuPrefs.test.js`:
  - `first GET creates defaults` — `whatsapp:true, volume:'normal', lang:'hinglish', quietHours:{start:null,end:null}, mutedTopics:[]`.
  - `PATCH whatsapp false and volume less persists` — follow-up GET reflects it.
  - `PATCH quietHours with only start → 400`; `'24:00' → 400`; `{start:'23:00',end:'07:00'} → 200`.
  - `PATCH staffId → 400`; `PATCH restaurantId → 400`; `PATCH foo → 400`.
  - `PATCH mutedTopics with 21 entries → 400`.
  - `owner and manager prefs are independent` — manager PATCH does not change owner GET.
  - `flag off → 404`.

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/routes/chotuPrefs.test.js`
Expected: FAIL — 404.

- [ ] **Step 3: Implement** `getPrefs` / `patchPrefs` (validate, then `findOneAndUpdate({restaurantId, staffId}, {$set}, {upsert:true, new:true, setDefaultsOnInsert:true, runValidators:true})`; response strips `_id`, `restaurantId`, `staffId`, timestamps) and the two routes.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/routes/chotuPrefs.test.js src/routes/chotuToday.test.js src/routes/chotuNotes.test.js src/routes/chotuGate.test.js`
Expected: PASS.

- [ ] **Step 5: Full suite + role matrix**

Run: `cd server && npm run test:node 2>&1 | tail -15`
Expected: no new failures vs the B1.2 branch baseline. If `roleMatrix.test.js` reports drift, `npm run gen:role-matrix`, check the diff is only `/chotu/*` rows, include it.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/chotu.controller.js server/src/routes/chotu.routes.js server/src/routes/chotuPrefs.test.js
git commit -m "feat(chotu): per-person Chotu prefs (B1.3)"
```
