# Chotu B4.3 WhatsApp Out Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scheduler slots send Chotu notes on WhatsApp through the existing gateway, with a trial gate (owner summaries only), delivery stamps, and in-app escalation.

**Architecture:** Two narrow changes to shared WhatsApp code (IST quiet hours; a night-only quiet-hours exemption). A pure trial gate and pure item/people/history builders. One `deliverSlot` that runs notes → `planDeliveries` → `composeMessage` → `whatsappGateway.whatsappSend` → stamp, wired in as B4.1's slot handler.

**Tech Stack:** Node ES modules, Mongoose, `node:test` + mongodb-memory-server.

**Spec:** `docs/superpowers/specs/2026-10-28-chotu-b4-3-whatsapp-out-design.md` (§ numbers below refer to it).

Worktree `~/Desktop/restrobomb.worktrees/chotu-b4-3`, branch `feature/chotu-b4-3-whatsapp-out`. Paths relative to `server/`. Tests: `node --test --test-force-exit <files>`.

## Global Constraints

- Trial gate (`flags.chotuWhatsappFull !== true`): send only if audience `owner` AND kind ∈ {`morning`,`night`,`monday`} AND `normalizePhone(to) === normalizePhone(outlet.owner.phone)` for every outlet in the message; else reason `trial_owner_only`, no send, no queue.
- Sender `PLATFORM_INSTANCE_KEY` (`services/whatsapp/instanceKey.js`); `requireOptIn` default `true`; `kind: 'text'`.
- Stamp `delivered.whatsapp = now` only on gateway `status: 'sent'`, filtered on `delivered.whatsapp: null`.
- Re-read notes right before each send; drop read/done/snoozed (via `effectiveStatus` from `notes.service.js`) or already-stamped.
- "First outlet" = lowest `_id` (string compare of hex) among the message's outlets.
- Owner `personKey` = `owner:${normalizePhone(owner.phone)}`; manager `personKey` = `staff:${staffId}`.
- Severity → level `{ info: 0, attention: 1, urgent: 2 }`; tier = `chotuTier(outlet, now)`.
- Time budget: stop starting new sends after 10 min (600 000 ms) of wall time since `deliverSlot` began; remaining → outcome `deferred`.
- Gateway quiet hours: 22:00–08:00 in `Asia/Kolkata`; only Chotu night passes `allowQuietHours: true`.
- Log prefix `[chotu-deliver]`, one line per message: `{ restaurantId, personKey, kind, outcome, reason, noteIds, via }`.

## Review Focus

1. **Owner with no phone / empty phone** — nothing sent, outcome `no_owner_phone`, no throw. Test in Task 5.
2. **Manager with no phone** — not a person, never a send target. Test in Task 4.
3. **Gateway throws instead of returning** — that message counts as `failed` (no stamp), the rest still go, the run is not failed. Test in Task 5.
4. **`flags` missing or `chotuWhatsappFull` undefined on a lean doc** — treated as trial. Test in Task 3.
5. **Snoozed note whose `snoozedUntil` passed** — sendable again; future snooze not. Test in Task 5.

---

### Task 1: Gateway quiet hours in IST + night exemption

**Files:**
- Modify: `src/services/whatsapp/antiBanPolicy.js` (`DEFAULT_POLICY`, `inQuietHours`, `evaluateSend`)
- Modify: `src/services/whatsapp/gateway.js` (`whatsappSend` signature, `evaluateSend` call)
- Test: `src/services/whatsapp/antiBanPolicy.test.js`, `src/services/whatsapp/gateway.test.js`

**Interfaces:**
- Produces: `DEFAULT_POLICY.quietTz = 'Asia/Kolkata'`; `evaluateSend(state, { now, rng, config, ignoreQuietHours = false })`; `whatsappGateway.whatsappSend({ ..., allowQuietHours = false })`.

- [ ] **Step 1: Failing tests** (antiBanPolicy): with `DEFAULT_POLICY`, `now` = 23:00 IST (`Date.UTC(2026,9,27,17,30)`) and 07:59 IST → `quiet_hours`; 08:00 IST and 21:59 IST → allowed. Config without `quietTz` and `now` = 23:00 UTC → `quiet_hours` (old behaviour). 23:00 IST with `ignoreQuietHours: true` → allowed; with `ignoreQuietHours` but `healthScore` below floor → `cooling`, `status: 'paused'` → `paused`, daily count at allowance → `daily_cap`. Adjust the existing UTC test (`Date.UTC(2026,6,6,23,0,0)` = 04:30 IST, still quiet — keep its assertion, rename to say IST). Gateway test: `allowQuietHours: true` at 23:00 IST sends (fake sender called); default blocked with `quiet_hours`.
- [ ] **Step 2:** `node --test --test-force-exit src/services/whatsapp/antiBanPolicy.test.js src/services/whatsapp/gateway.test.js` → FAIL.
- [ ] **Step 3:** Implement. `inQuietHours` uses `Intl.DateTimeFormat('en-GB', { timeZone: config.quietTz, hour: 'numeric', hourCycle: 'h23' })` when `config.quietTz` is set, else `getUTCHours()`.
- [ ] **Step 4:** Run → PASS; also run `src/services/whatsapp/*.test.js` → all pass.
- [ ] **Step 5:** Commit `fix(whatsapp): quiet hours are IST hours; Chotu's night check-in may pass them (B4.3, #209)`.

### Task 2: Digit guard — no divisor form below its divisor

**Files:**
- Modify: `src/services/chotu/composer/digitGuard.js`; `docs/superpowers/specs/2026-10-28-chotu-b4-2-composer-design.md` (§5 known gaps)
- Test: `src/services/chotu/__tests__/digitGuard.test.js`

**Interfaces:** unchanged signatures.

- [ ] **Step 1: Failing tests:** fact `600`, text `"1 Paneer"` → offending `['1']`; fact `38420` still allows `38.4k`, `38k`; fact `241000` allows `2.41L`, `2.4L`, and `241k`; fact `99999` does not allow a bare `1` via L.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Emit k / L / Cr forms only when `Math.abs(n) >= divisor`. Update the spec's known-gaps paragraph to drop the 600→1 example.
- [ ] **Step 4:** Run `digitGuard.test.js composer*.test.js` → PASS.
- [ ] **Step 5:** Commit `fix(chotu): a big fact no longer excuses a small invented number (B4.3, #209)`.

### Task 3: Trial flag + trial gate

**Files:**
- Modify: `src/models/Restaurant.js` (next to `flags.chotuNotes`, ~line 1314)
- Create: `src/services/chotu/trialGate.js`
- Test: `src/services/chotu/__tests__/trialGate.test.js`

**Interfaces:**
- Produces: `flags.chotuWhatsappFull: { type: Boolean, default: false }` with a one-line comment; `TRIAL_KINDS = ['morning','night','monday']`; `mayWhatsApp({ outlets: Restaurant[], audience: 'owner'|'manager', kind, to: string }) → { ok: boolean, reason: null | 'trial_owner_only' }`. Full mode = every outlet has `flags.chotuWhatsappFull === true`; otherwise trial rules apply.

- [ ] **Step 1: Failing tests:** trial owner morning to own phone → ok; trial owner alert → `trial_owner_only`; trial manager morning → `trial_owner_only`; trial owner morning to a different number → `trial_owner_only`; `+91 98765 43210`, `098765 43210`, `9876543210` equal; two outlets, one with a different owner phone → `trial_owner_only`; full mode manager alert → ok; Review Focus 4: outlet with no `flags` / `flags: {}` → trial rules.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (pure; `normalizePhone` from `services/whatsapp/phone.js`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(chotu): trial gate — WhatsApp only to the owner's own summaries (B4.3, #209)`.

### Task 4: Pure builders — items, people, history

**Files:**
- Create: `src/services/chotu/deliverPlan.js`
- Test: `src/services/chotu/__tests__/deliverPlan.test.js`

**Interfaces:**
- Consumes: `effectiveStatus(note, now)` (notes.service.js), `chotuTier(restaurant, now)` (tier.js), `normalizePhone`.
- Produces:
  - `SEVERITY_LEVEL` (frozen map above).
  - `noteToItem(note, outlet, now) → planDeliveries item` (`id: String(note._id)`, `outletId`, `kind`, `audience: note.role`, `topic`, `dedupeKey`, `level`, `tier`, `readInApp: effectiveStatus(note, now) !== 'unread' || !!note.readAt`).
  - `buildPeople({ outlets, managers: Staff[], prefsByKey: Map<string, object> }) → Array<person & { phone, staffIds: Record<outletId, staffId>, name, role }>` — owners grouped by normalised phone (skip outlets with empty phone); managers only with a phone, one person each, `outletIds: [String(staff.restaurantId)]`, `tz` from their outlet.
  - `buildHistory(sentNotes, personKeyOf: (note) => string) → history[]` grouped by `(personKey, kind, delivered.whatsapp.getTime())`.
  - `firstOutletId(ids: string[]) → string` (lowest).

- [ ] **Step 1: Failing tests:** noteToItem severity→level, tier from `chotuTier`, readInApp for read/done/snoozed-future/readAt, unread → false; buildPeople: two outlets same owner phone in different formats → one owner person with both outletIds; different phones → two; empty owner phone → no owner person; Review Focus 2: manager without phone → absent; buildHistory groups two notes stamped at the same instant into one entry with both dedupeKeys; firstOutletId picks lowest.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (pure).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(chotu): turn notes, owners and managers into a delivery plan (B4.3, #209)`.

### Task 5: `deliverSlot` + escalation + handler wiring

**Files:**
- Create: `src/services/chotu/deliver.js`
- Modify: `src/services/chotu/schedulerRun.js` (`defaultHandlers` → `deliverSlot` per slot)
- Test: `src/services/chotu/__tests__/deliver.mongo.test.js`

**Interfaces:**
- Consumes: Tasks 1, 3, 4; `planDeliveries` (rules.js), `planEscalations` (escalation.js), `canRouteNote` (scope.js), `composeMessage` (composer.js), `ChotuNote`, `ChotuPrefs.forUser`, `Staff`, `whatsappGateway`.
- Produces: `deliverSlot({ slot, runs, now }, deps = {}) → Promise<{ failed: Array<{ restaurantId, key, error }> , outcomes: Array<{ personKey, kind, outcome, reason, noteIds }> }>`; `deps` = `{ send, compose, clock, log }` (defaults: `whatsappGateway.whatsappSend` bound, `composeMessage`, `() => Date.now()`, `console.log`). `outcome ∈ 'sent' | 'blocked' | 'failed' | 'trial_owner_only' | 'no_owner_phone' | 'nothing_to_send' | 'deferred' | 'held'`.

Flow per spec §4 steps 1–7 (sweep escalation → candidates → people → history → plan → per message re-read/gate/compose/send/stamp). Night passes `allowQuietHours: true` to `send`.

- [ ] **Step 1: Failing tests** (mongodb-memory-server; seed Restaurant, Staff, ChotuNote; fake `send` records calls and returns `{ status: 'sent' }` unless told otherwise; real `composeMessage` with a fake llm returning digit-free text, or a fake `compose`):
  - morning owner note → one send to `owner.phone`, `delivered.whatsapp` set, outcome `sent`.
  - **note read in app before the slot → no send, no stamp.**
  - note marked read inside fake `compose` (between plan and send) → no send.
  - trial: manager alert → no send, outcome `trial_owner_only`, note unchanged; owner alert → no send.
  - sweep escalation: manager alert created 70 min ago, unread → one owner note inserted (`escalatedFromNoteId` set), `escalatedAt` stamped on the manager note, no send in trial; second sweep → no new owner note.
  - `send` returns `{ status: 'blocked', reason: 'not_opted_in' }` → no stamp, outcome `blocked`, `failed` empty.
  - notes already stamped (retry) → no send.
  - chain owner: two outlets, same owner phone, morning notes in both → one send.
  - night → `send` called with `allowQuietHours: true`; morning → falsy.
  - full mode (`chotuWhatsappFull: true`): manager with phone and scope gets the alert; a topic outside their scope → outcome `held` reason `scope`.
  - fake `clock` past 600 000 ms after start → remaining messages `deferred`, unstamped.
  - Review Focus 1: owner phone `''` → outcome `no_owner_phone`, no send.
  - Review Focus 3: `send` throws for the first message → outcome `failed`, second message still sent, `failed` (run list) empty.
  - Review Focus 5: snoozed until past → sent; snoozed until future → no send.
  - `schedulerRun.defaultHandlers.morning` is `deliverSlot`-backed (call with fake deps via a small exported factory `makeHandlers(deps)`; `defaultHandlers = makeHandlers()`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement per spec §4 and Global Constraints. Escalation owner note insert: on duplicate-key 11000, skip.
- [ ] **Step 4:** Run `deliver.mongo.test.js schedulerRun.mongo.test.js`, then full `src/services/chotu/__tests__/*.test.js src/models/chotu*.test.js src/routes/chotu*.test.js src/services/whatsapp/*.test.js` → all pass.
- [ ] **Step 5:** Commit `feat(chotu): slots send through the WhatsApp gateway; escalations land in the owner's notebook (B4.3, #209)`.
