# Chotu B4.1 (#207) — Scheduler: design

> Ticket: Track B B4.1, `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md`.
> "Scheduler: morning, night (business-day close + 30 min), 15-min sweep, Monday review; per store timezone and businessDayStart. Test: fake-clock test fires each slot once per store; restart-safe (no double send)."
> PRD: `~/Downloads/Chotu-PRD-v1.pdf` §10.1 (touchpoints), §10.3 (caps/quiet hours), §15 (architecture: `services/chotu/scheduler.js` + `cron.service.js`), §16 (latency: sweeps finish within 5 min of the slot for 100 stores), §17 (scheduler tested with a fake clock).
> Branch `feature/chotu-b4-1-scheduler`, stacked on B3.2 (#249) with `voice-engine` (B3.3) merged in.

## 1. Intent

Chotu speaks at four moments in a store's day. B4.1 decides **when** each moment has come for each store and makes sure each fires **exactly once**, even across restarts. It does not decide **what** is said (composer, B4.2), **how** it reaches a phone (gateway, B4.3) or **which facts** exist (sources, B9). Those plug into the scheduler through handlers.

Why it matters: a check-in that lands while the kitchen is still running, or a morning note sent twice after a deploy, is exactly what gets Chotu muted. The night check-in must follow the store's *real* close, not the hours written in settings.

## 2. Goals / non-goals / anti-goals

**Goals**
- Four slots per store, in the store's own timezone and `businessDayStart`: `morning`, `monday`, `night`, `sweep`.
- Each slot fires once per store per key (business day, or 15-min bucket for the sweep).
- Restart-safe: a restart before a slot catches it up (within a window); a restart after it never repeats it.
- Pure timing logic with a fake-clock test; a thin runner that touches Mongo; one cron registration.

**Non-goals (other tickets)**
- Composing text (B4.2), sending WhatsApp and stamping `delivered.whatsapp` (B4.3), any fact source (B9), tier trial logic (B10), per-person morning time (needs `ChotuPrefs.morningTime`, not in the model).
- Inbound replies (B5).

**Anti-goals (a failure even if it "works")**
- A night check-in at 16:00 because the lunch shift closed.
- A night check-in at 23:30 while the cashier is still billing until 00:40.
- Any slot fired twice for the same store and key, including after a crash or a cluster restart.
- A chain owner getting one morning message per outlet.

## 3. The slots

All times are store-local (`settings.timezone`, default `Asia/Kolkata`). `businessDay` is `businessDayKey(instant, tz, businessDayOffsetMinutes(restaurant))` (existing `utils/analyticsPeriod.js` + `utils/operatingHours.js`), so every slot key agrees with how orders, `ChotuNote.businessDay` and `ChotuDay` are keyed.

### 3.1 Morning — 09:00
- Fires at 09:00 local on every day except Monday. Key: the **local calendar date** of the fire instant (builder's call: with `businessDayStart` later than 09:00, the business day at 09:00 is still yesterday's, which would make the key lag a day). The run also carries `businessDay = businessDayKey(fireAt)` for B4.2 to use as `ChotuNote.businessDay`.
- PRD default 9:00, "configurable". **Builder's call (decided here):** a store-wide constant `SCHEDULE.morning = '09:00'` for B4.1. A per-person time needs a `ChotuPrefs.morningTime` field and is left for later.
- Catch-up window: until 12:00. A morning note arriving after lunch is worse than none.

### 3.2 Monday review — Monday 09:00
- On Monday (local calendar day) the `monday` slot fires **instead of** `morning` (PRD: "replaces that day's morning note"). The scheduler never emits both; `rules.js` replacement logic stays as a second guard.
- Same time and catch-up window as morning.

### 3.3 Night check-in — real close + 30 min
The business day being checked in is the one being closed. The rule, decided with the product owner:

1. **Store closed its shifts.** Take the latest `ShiftReport` with `status: 'closed'`, `autoClosed !== true`, opened in this business day (same window `dayScoreData.js` uses). Its `closedAt` is the **final close** only when **both** hold:
   - no shift is open at `closedAt + 30 min`, and
   - `closedAt` is no earlier than **scheduled close − 90 min**.

   Then the night fires at `closedAt + 30 min`. The 30-min wait doubles as the "none opens soon after" window. The 90-min floor is what stops a 15:30 lunch close in a 12:00–23:00 store from counting, while still allowing an early close at 22:15.
2. **No shift opened that business day.** Fire at **scheduled close + 30 min**.
3. **A shift opened and is still open (staff forgot).** Do not fall back at scheduled close + 30 (service may still be running). Wait, and **force-fire at scheduled close + 3 h**.
4. **No operating hours configured and no shifts.** Fire at **last settled bill + 60 min with no newer bill**, but never before 21:00 local (`noHoursFloor`), capped at the business day's end (next `businessDayStart`). No bill at all → no night slot that day.
5. **No operating hours configured, but the store closes shifts** (decided with the product owner). Case 1 applies with a fixed **21:00 local floor** in place of "scheduled close − 90 min": a close counts as final only if it is at or after 21:00 on the business day's evening (a close after midnight counts) and no shift is open at close + 30. A 15:30 lunch close is ignored. If a shift is still open, case 3 applies against a nominal scheduled close of 23:00, i.e. force-fire at 02:00 (builder's call). If every close was before 21:00 and nothing is open, fall back to the case-4 last-bill rule.

Gaps between the cases (builder's calls):
- **Shift closed before the 90-min floor, nothing open afterwards** (e.g. only shift closed 20:00 in a 12:00–23:00 store): fall back to **scheduled close + 30**, provided no shift is open then. If one opened in between, its own close decides (case 1) or it is still open (case 3).
- An hours entry with opens == closes (24-hour store) counts as no hours for that day.
- **Auto-closed shifts** (`autoClosed: true`, set by `drawerClose.service.js` at the day boundary) count as **forgotten**, i.e. case 3: force-fire at scheduled close + 3 h. They are never a case-1 close.

"Scheduled close" = the `settings.operatingHours` entry for the business day's weekday. `closes < opens` means it closes on the next calendar day. A day marked `closed: true` with no shift and no bill → **no night slot** (builder's call: nothing to check in on). A day with hours missing for that weekday but configured for others is treated as case 4.

If a shift reopens after the night has fired, nothing is re-sent: one night per business day.

Catch-up (builder's call): until **fire time + 6 h**, not "until the business day ends". A 01:10 night for a 00:00-cut store falls in the *next* business day, so the runner always loads signals for the current **and previous** business day and evaluates the previous day's night too.

### 3.4 Sweep — every 15 min while open
- Key: `businessDay` + quarter-hour bucket (`HH:00|15|30|45` local). One sweep per store per bucket.
- "Open" = `isRestaurantOpen(restaurant, now)` **or** a shift is open. No hours configured → open.
- No catch-up: a missed bucket is simply skipped; the next one runs.
- The sweep is where B3.2 escalation and B9 alert sources run (through the handler, §5). **Builder's call:** B4.1 does **not** wire `planEscalations` yet. Running it would stamp `escalatedAt` on manager notes while nothing can send the owner's message (B4.2/B4.3 not built), so escalations would be silently swallowed. The sweep handler stays a log-only no-op; wiring lands with B4.3.

## 4. Restart safety: the slot ledger

New model `ChotuSlotRun` (owned by Track B, `server/src/models/ChotuSlotRun.js`):

| field | |
|---|---|
| `restaurantId` | ObjectId |
| `slot` | `morning \| monday \| night \| sweep` |
| `key` | business day (`YYYY-MM-DD`) or `YYYY-MM-DDTHH:MM` for sweep |
| `status` | `claimed \| done \| failed` |
| `claimedAt`, `finishedAt` | Date |
| `attempts` | Number |
| `error` | String |

- Unique index `(restaurantId, slot, key)`. Added to `ensureChotuIndexes.js` (autoIndex is not trusted on prod; see the B1 index fix).
- **Claim = insert.** Duplicate-key → someone already has it → skip. This is what makes a second process, a double tick or a restart unable to fire it again.
- Handler success → `done`. Handler throws → `failed`, `attempts` +1, and the next tick may retry while inside the catch-up window, up to 3 attempts.
- A `claimed` row older than 15 min (process died mid-slot) is treated as failed and may be retried the same way. Downstream idempotency makes this safe: notes are unique on `(restaurantId, staffId, businessDay, dedupeKey)` and B4.3 must check `delivered.whatsapp` before sending. **B4.3 requirement recorded here.**
- TTL: sweep rows expire after 7 days; morning/monday/night rows are kept 90 days (audit for the dark week).

## 5. Structure

```
server/src/services/chotu/scheduler.js        pure: which slots are due
server/src/services/chotu/schedulerRun.js     runner: load stores, signals, claim, call handlers
server/src/models/ChotuSlotRun.js             ledger
server/src/services/cron.service.js           startChotuSchedulerCron(): node-cron '*/5 * * * *'
server/server.js                              register inside the existing runCrons block
```

**`scheduler.js` (pure, no DB, no clock)**
`dueSlots({ restaurant, now, signals })` → `[{ slot, key, businessDay, fireAt }]`.
`signals` = `{ shifts: [{ openedAt, closedAt, status, autoClosed }], lastBillAt }` for the business day(s) in question. Returns slots whose fire time has passed and whose catch-up window has not. Does not know about the ledger.

**`schedulerRun.js`**
`runChotuTick({ now, handlers, deps })`:
1. Load stores with `flags.chotuNotes: true` (`chotuTier` is computed, not stored; filter `chotuTier(r, now) !== 'off'` in memory) (lean, with `groupId`, `settings.timezone|businessDayStart|operatingHours`).
2. Per store, load signals (open/closed shifts for the current and previous business day, last settled bill), call `dueSlots`.
3. Drop slots already `done` (one ledger query per tick: `$in` on keys).
4. **Batch by slot**: all stores due for the same `slot` in this tick are claimed, then handed to the handler **together**: `handlers[slot]({ runs: [{ restaurant, key, businessDay }], now })`. A chain owner's outlets due at 09:00 arrive in one call, so `planDeliveries` can roll them into one message.
5. Mark each run `done`/`failed`. Handler contract (builder's call): it returns `{ failed?: [{ restaurantId, error }] }`; listed runs are `failed`, the rest `done`. A throw fails every run in the batch. So one bad outlet does not spend a retry for the others, as long as the handler reports it per run.

`handlers` default to log-only no-ops in B4.1. B4.2/B4.3/B9 replace them.

Cost: one tick every 5 min, 100 stores → bounded by the per-store signal reads (two small indexed queries). PRD latency target (within 5 min of the slot) is met by the 5-min tick.

## 6. Tests (fake clock, `node --test`)

`scheduler.test.js` (pure):
- Morning fires at 09:00 local, not 08:55, and not after 12:00; Monday emits `monday` not `morning`.
- Non-IST timezone and `businessDayStart: '17:00'` produce the right keys.
- Night case 1: close 00:40 → fires 01:10 on the previous business day's key.
- Night case 1, lunch: close 15:30 in a 12:00–23:00 store → no night; dinner close 23:20 → 23:50.
- Night case 1, reopened: close 22:00, new shift opened 22:10 → no night at 22:30.
- Night case 2: no shifts → scheduled close + 30; overnight hours (18:00–02:00) → 02:30.
- Night case 3: shift open → nothing at close+30, fires at close+3h.
- Night case 4: no hours, last bill 22:10 → 23:10; a 22:50 bill moves it to 23:50; capped at day end.
- Night case 5 (no hours, shifts): 15:30 close ignored; 22:40 close → 23:10; 00:40 close → 01:10; shift left open → 02:00; only a 19:00 close → last-bill rule.
- Gap cases: only shift closed 20:00 in a 12:00–23:00 store → 23:30; auto-closed shift → close + 3 h.
- Night fired at 01:10 for a 00:00-cut store is keyed to the previous business day and still fires (catch-up = fire + 6 h).
- Closed day, no activity → no night.
- Sweep: one per quarter-hour bucket while open, none when closed.

`schedulerRun.test.js` (Mongo, same harness as other Chotu model tests):
- Ticking a fake clock through a whole day fires each slot once per store.
- Two runners racing the same tick → one handler call per slot/store.
- Kill after claim (handler never returns) → retried after 15 min, at most 3 attempts.
- Restart after `done` → never re-fired.
- Two outlets of one group due at 09:00 → one `morning` handler call with both runs.

## 7. Left to the builder
- Exact signal queries and their indexes (reuse `businessWindow`, `settledMatch`).
- Log format, metrics.
- Whether `scheduler.js` reuses the `localClock` helper from `rules.js` (extract to a shared util if so).
