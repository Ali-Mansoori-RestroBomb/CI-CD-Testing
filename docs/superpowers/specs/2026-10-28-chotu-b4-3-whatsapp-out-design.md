# Chotu B4.3 (#209) — WhatsApp out: design

> Ticket: Track B B4.3, `docs/superpowers/specs/2026-10-09-chotu-track-b-brain-tasks.md`: "WhatsApp out through gateway.js with consent + anti-ban; mark delivered.whatsapp. Test: send log rows; no send when read in app."
> PRD (`~/Downloads/Chotu-PRD-v1.pdf`): §10.2–10.3 (audiences, caps, read-in-app), §15 (WhatsApp out = existing `whatsapp/gateway.js`, unchanged), §16 (all sends through antiBanPolicy; DPDP opt-in), §17 (build and test on Sip & Kush; WhatsApp during the trial to one owner number only).
> Carries over: B4.1 (`schedulerRun.js` handlers, PR #250) and B4.2 (`composeMessage`, PR #251) requirements. Branch `feature/chotu-b4-3-whatsapp-out`, stacked on B4.2.

## 1. Intent

This is the first ticket where Chotu actually messages a real phone. It connects the B4.1 scheduler slots to the B4.2 composer and to the existing WhatsApp gateway. It also stamps what was delivered, so nothing is sent twice and a note read in the app is never repeated on WhatsApp.

During the trial, **only the store owner's own mobile receives Chotu on WhatsApp**, and only their own summaries (decided with the product owner). The messages carry revenue figures meant for the owner alone. A Chotu message reaching a customer, a staff member or a manager during the trial is the failure this design exists to prevent.

## 2. Goals / non-goals / anti-goals

**Goals**
- Scheduler handlers (`morning | monday | night | sweep`) run the pipeline: notes → `planDeliveries` → `composeMessage` → `whatsappGateway.whatsappSend` → stamp `delivered.whatsapp`.
- The trial gate (§3) is enforced right before every send, on top of the gateway's own consent and anti-ban checks.
- No send of a note that is read, done or already delivered on WhatsApp. This is re-checked immediately before sending, so a stale-claim retry in B4.1 cannot double-send.
- B3.2 escalation runs in the sweep and always materialises as an owner note in the app.
- Close the B4.2 small-number guard gap (§7).

**Non-goals**
- Producing morning/night/Monday content (B9 sources). B4.3 sends the notes that exist for a slot. A slot with no notes sends nothing.
- Inbound replies, the 1–5 parser, "stop"/"kam" (B5).
- Changing consent, or the gateway beyond §7b (PRD §15 says "unchanged"; the product owner approved the two §7b changes: IST quiet hours and the night exemption).
- The tier rules (B10).

**Anti-goals**
- Any Chotu WhatsApp to a number other than the store owner's `owner.phone` while the trial gate is on.
- Any WhatsApp of an alert or escalation while the trial gate is on.
- A note sent twice, or sent after it was read in the app.
- A held message being sent later, days stale.

## 3. The trial gate (product owner's decision)

New flag **`Restaurant.flags.chotuWhatsappFull`**, Boolean, default `false`. It is set by exact `_id` with the existing `set-store-flag.js`, like `chotuNotes`.

While it is `false` (trial), a planned message is sent on WhatsApp only if **all** of these hold:
- the recipient is the store **owner** (audience `owner`), and
- the message kind is `morning`, `night` or `monday` (the owner's own summaries; no `alert`), and
- the destination number is that store's `restaurant.owner.phone`, compared after `normalizePhone`.

Anything else is **not sent and not queued**. The notes stay in the app (notebook and strips) for whoever they were meant for. Each skipped recipient/message is recorded with reason `trial_owner_only` (§6). "Skipped, not held" is a builder's call on the product owner's "skipped or held": a held alert sent days later at rollout is stale.

While the flag is `true` (full rollout), managers receive their outlet's alerts and owners receive alerts and escalations, under `rules.js` caps, quiet hours, dedupe and scope. The gateway's own consent and anti-ban checks still apply.

The gate is the **last check before `whatsappSend`**, inside B4.3's own code. It does not rely on `planDeliveries` having filtered correctly.

## 4. Pipeline per slot

`server/src/services/chotu/deliver.js` exports `deliverSlot({ slot, runs, now }, deps)`, used as the handler for every slot in place of B4.1's log-only `defaultHandlers`. `runs` are B4.1's `[{ restaurant, key, businessDay }]`. Steps:

1. **Sweep only: escalation.** (A read but not-done manager alert is still escalated, as B3.2 decided: read is not done.) Load the manager alert notes for the runs' outlets, for their current business day: `role: 'manager'`, `kind: 'alert'`, `escalatedAt: null`, `status ≠ 'done'`. Run `planEscalations`. For each returned item:
   - insert an **owner** `ChotuNote` (`staffId` = restaurant `_id`, `role: 'owner'`, `kind: 'alert'`, `body`, `facts`, `lang`, `topic`, `severity`, `escalatedFromNoteId`, `businessDay`, `dedupeKey` = the item's). The unique index makes a retry a no-op; on duplicate, skip.
   - then stamp `escalatedAt` on the item's `marks` notes.

   The owner sees it in the notebook whether or not WhatsApp goes (product owner's decision: escalations stay in-app during the trial).
2. **Candidate notes.** For each run, the notes for that outlet and business day with `kind` = the slot's kind (`sweep` → `alert`), `delivered.whatsapp: null`. A note counts as `readInApp` when its effective status (`notes.service.js` `effectiveStatus`) is not `unread`, or `readAt` is set.
3. **People.**
   - **Owner:** keyed by the **normalised owner phone**, not by group. `personKey` = `owner:${normalizePhone(owner.phone)}`, `role: 'owner'`, `outletIds` = every run's outlet whose `owner.phone` normalises to that number, phone = that number. One human with one phone gets one roll-up. Outlets of a group with different owner phones become different people and are never sent to each other's phone (builder's call). Owner notes carry `staffId` = the outlet's `_id`, as `ChotuNote` documents.
   - **Managers:** active `Staff` with `role: 'manager'` and a phone, per outlet. `personKey` = `staff:${_id}`.
   - **Managers:** manager notes carry `staffId` = `Staff._id` and `role: 'manager'`.
   - Prefs come from `ChotuPrefs.forUser(restaurantId, staffId)`: the owner's row is keyed by the lowest `_id` among their outlets (deterministic; builder's call), and managers use their own row. Defaults are `whatsapp: true` and `lang: 'hinglish'`. `tz` is the outlet's `settings.timezone`.
   - **"First outlet"** everywhere (budget, send log `restaurantId`, consent lookup) means the lowest `_id` among the message's outlets. This makes it deterministic.
   - **Item mapping** for `planDeliveries`:
     - `id` = note `_id`
     - `outletId` = note `restaurantId`
     - `kind` = note `kind`
     - `audience` = note `role` (owner | manager)
     - `topic`, `dedupeKey` from the note
     - `level` = severity → `{ info: 0, attention: 1, urgent: 2 }` (as in `escalation.js`)
     - `tier` = `chotuTier(outlet, now)`
     - `readInApp` per step 2
   - A manager only gets items whose topic passes `canRouteNote` (B3.3) for their role and module permissions; others are held with reason `scope`.
4. **History** for caps and dedupe: the person's notes with `delivered.whatsapp` in the last 24 h, grouped by `(personKey, kind, delivered.whatsapp)` into `{ personKey, kind, at, items: [{ dedupeKey, level }] }`.
5. **Plan:** `planDeliveries({ items, people, history, now })`.
6. **For each planned message:**
   1. **Re-read** its notes and drop any now read, done, snoozed or already `delivered.whatsapp`. If none remain, skip.
   2. **Trial gate** (§3). A failure is recorded `trial_owner_only`, with no send.
   3. **Compose:** `composeMessage(message, { lang: prefs.lang, audience, name: owner.name for owners / Staff.name for managers, tz, budget: { restaurantId: first outlet, planTier: restaurant.plan.tier }, now })`.
   4. **Send:** `whatsappGateway.whatsappSend({ instanceKey: PLATFORM_INSTANCE_KEY, restaurantId: first outlet, to: phone, kind: 'text', payload: { text } })`. `requireOptIn` stays at its default `true`. `allowQuietHours: true` is added only for the owner's night check-in before 02:00 store-local (§7b).
   5. On `status: 'sent'`, set `delivered.whatsapp` to the **send time** (`deps.clock()` read right after the gateway returns, not the tick's `now`; the gateway's jitter can be up to 45 s a message) on exactly those notes, with a filter on `delivered.whatsapp: null`. On `blocked` or `failed`, no stamp; the reason is recorded.
7. Log one summary line, `[chotu-deliver] slot { slot, runs, sent, blocked, gated, held, deferred, failed }` (`gated` = `trial_owner_only`; `failed` = failed sends + runs that threw), then return `{ failed: [...] }` per B4.1's handler contract, only for runs whose processing threw. Blocked sends are outcomes, not failures, so they are not retried.

**Consent:** the platform number is used, as `pulseDelivery.js` already does (PRD §9.1, "platform number"). Consent is checked under the message's first outlet. Outside the platform number's safe mode, the gateway uses the opt-out model, so an owner is messageable unless opted out. Inside safe mode, it needs an explicit `WhatsappOptIn` 'in'. Rollout runbook step: `setConsent(<Sip & Kush _id>, owner.phone, 'in', 'chotu_trial')` before turning the flag on. It is harmless in both modes (builder's call).

**Time budget:** B4.1 retakes a claim after 15 min. The gateway's anti-ban delay can be long, so `deliverSlot` checks the clock **before each message** and stops starting new sends after **10 min** of wall time. The gateway's own delay per send is at most `maxGapMs` (45 s), so one in-flight message cannot cross the 15-min reclaim. Remaining messages are recorded `deferred` and left unstamped, so the next slot or sweep picks them up through the normal candidate query (builder's call).

## 5. "No send when read in app"

A note is excluded from WhatsApp if it was read or acted on in the app before the send. This is checked twice: via `readInApp` in `planDeliveries`, and again by the re-read right before sending (§4 step 6.1). The ticket's test is exactly this.

## 6. Send log

The gateway already writes a `WhatsappSendLog` row for every attempt (sent / blocked with reason), and its schema stays unchanged (PRD §15).

Chotu's own outcomes have no gateway row because no gateway call happens: `trial_owner_only`, `scope`, held reasons from `planDeliveries`, `deferred`, and composer fallback reasons. These are logged as one structured line per message, prefixed `[chotu-deliver]`, with `{ restaurantId, role, staffId (managers only), kind, outcome, reason, noteIds, via }`. The owner's `personKey` is their phone number, so log lines never carry it; `restaurantId` is the message's first outlet. The `deliverSlot` return value keeps `personKey` for tests and callers. Each call ends with one `[chotu-deliver] slot {...}` summary line (§4 step 7). Notes are stamped with the send time, not the tick time (§4 step 6.5).

**Rollout runbook (trial):**
1. Confirm `flags.chotuNotes` is true only on Sip & Kush.
2. Confirm its `owner.phone` is the owner's own mobile (the trial gate sends only there).
3. `setConsent(<Sip & Kush _id>, owner.phone, 'in', 'chotu_trial')`.
4. Keep `flags.chotuWhatsappFull` false.
5. After the first 09:00 slot, check `WhatsappSendLog` (`instanceKey: 'platform'`, that `restaurantId`) and the `[chotu-deliver]` lines, including the `slot` summary.

**Before full rollout (B4.3b):**
- Cap retries of blocked/failed alerts: an unstamped alert is picked up by every sweep, and each blocked or failed send drains the platform number's health.
- Retry deferred summaries: a `deferred` morning/night/monday note is only re-offered if a later slot of the same kind runs on that business day.
- Index `{ restaurantId, businessDay, kind }` on `ChotuNote` for the candidate query.
- Chain owner prefs: `whatsapp: false` on any outlet's prefs row should turn the owner off, not only the lowest-`_id` row.
- Daily-cap `ymd` in IST (`antiBanPolicy.js` still rolls the daily count at UTC midnight, 05:30 IST).
- Full-mode validation of `to` / `audience` (full mode skips the owner-phone check entirely).

A dedicated Chotu send-log collection is left for B11's dark-week review if the log lines prove insufficient (builder's call; avoids a new model now).

## 7. B4.2 guard gap

In `composer/digitGuard.js`, emit the k / L / Cr forms for a number only when `|n| >= divisor`. A 600 fact then no longer allows a bare `1`. Test: fact 600 with text "1 Paneer" is offending; fact 38420 still allows `38.4k`. Update the known-gaps paragraph in the B4.2 spec.

## 7b. Gateway quiet hours read in IST (product owner's decision)

`antiBanPolicy.js` `inQuietHours` reads `new Date(now).getUTCHours()`. Its 22:00–08:00 window is therefore 03:30–13:30 IST. That blocks Chotu's 09:00 morning note. (It also blocks the existing 07:00 IST daily pulse; the IST fix does not unblock that one, see below.) Fix: add `quietTz: 'Asia/Kolkata'` to `DEFAULT_POLICY`, and compute the hour in that zone with `Intl.DateTimeFormat`, `hourCycle: 'h23'`. A config without `quietTz` keeps UTC, which is backward compatible for any caller passing its own config.

This is the one deliberate change to shared WhatsApp code in B4.3, in its own commit. The PRD's "gateway unchanged" is overridden by the product owner for this bug. Effect: every platform and store WhatsApp send is now quiet 22:00–08:00 IST.

Tests:
- 23:00 IST and 07:59 IST → `quiet_hours`; 08:00 IST and 21:59 IST → allowed.
- The existing UTC test is adjusted to its IST meaning.
- A config without `quietTz` behaves exactly as before.

**Night check-in exemption (product owner's decision).** Chotu's night check-in lands after a real close, usually after 22:00 IST. PRD §10.3 exempts it from quiet hours. To allow that:
- `evaluateSend(state, { now, rng, config, ignoreQuietHours = false })` skips **only** the quiet-hours check when `ignoreQuietHours` is true. Pause, health, daily cap, hourly cap and jitter delay all still apply.
- `whatsappSend({ ..., allowQuietHours = false })` passes it through.
- `deliverSlot` passes `allowQuietHours: true` only when `slot === 'night'`, the message's audience is `owner`, and the store-local time (first outlet's `settings.timezone`, default `Asia/Kolkata`, via `clock.js` `localParts`) is before 02:00 — that is, from noon until 01:59, so a check-in at 23:45 still passes. A night slot caught up at 02:00 or later (e.g. 04:30 after an outage) omits it: the gateway blocks it as `quiet_hours`, and the note stays unstamped and in the app. A manager's night message (full mode) never passes quiet hours.
- Customer e-bills (`ebillDelivery.js`) pass `allowQuietHours: true` on every path (product owner's decision): a bill is the receipt for a meal just paid, and 22:00–24:00 is dinner service. Consent, caps and health still apply. The public-enquiry lead ping (`marketingPublic.controller.js`) stays under quiet hours.
- Every other send on the platform stays quiet 22:00–08:00 IST.

**The 07:00 IST pulse.** The 07:00 IST pulse remains inside quiet hours and stays blocked, as before; product owner chose to leave it (moving the cron to 08:00 is the fix if wanted). Customer e-bills pass quiet hours (product owner decision).

Tests:
- `evaluateSend` at 23:00 IST with `ignoreQuietHours` → allowed. The same call without it → `quiet_hours`.
- `ignoreQuietHours` does not bypass `daily_cap`, `cooling` or `paused`.
- Gateway: `allowQuietHours` is forwarded.
- `deliverSlot` owner night at 23:45 and 01:30 local → `allowQuietHours: true`; owner night at 04:30 local → not passed; manager night (full mode) → not passed; morning → not passed. The cut-off reads the outlet's own timezone.
- `ebillDelivery`: every send path (link text, native document, safe-mode text) passes `allowQuietHours: true`.

## 8. Structure

```
server/src/services/chotu/deliver.js           deliverSlot + helpers (people, history, gate)
server/src/services/chotu/trialGate.js         pure: mayWhatsApp({ restaurant, message, phone }) → { ok, reason }
server/src/services/chotu/schedulerRun.js      defaultHandlers → deliverSlot (one line per slot)
server/src/models/Restaurant.js                flags.chotuWhatsappFull: { type: Boolean, default: false }
server/src/services/chotu/composer/digitGuard.js   §7
server/src/services/whatsapp/antiBanPolicy.js      §7b (quietTz, ignoreQuietHours)
server/src/services/whatsapp/gateway.js            §7b (allowQuietHours pass-through only)
```

All dependencies are injectable (gateway send, composeMessage, model access) so the tests run on mongodb-memory-server with a fake gateway, and nothing reaches WhatsApp.

## 9. Tests

`trialGate.test.js` (pure):
- Trial, owner, morning, to `owner.phone` → ok.
- Trial, owner, alert → `trial_owner_only`.
- Trial, manager, anything → `trial_owner_only`.
- Trial, owner, morning, to a different number → `trial_owner_only`.
- Phone formats (`+91 98…`, `098…`, `98…`) compare equal after `normalizePhone`.
- Full mode, manager alert → ok.

`deliver.mongo.test.js` (fake gateway, fake compose or real compose with a fake llm):
- Morning note for the owner → one gateway call to `owner.phone`, `delivered.whatsapp` stamped.
- **Send log rows** (real `whatsappGateway.whatsappSend`, stubbed sender/sleeper, seeded connected `platform` instance, 09:00 IST): owner morning note → one `WhatsappSendLog` row `sent`, `instanceKey: 'platform'`, `restaurantId` = the outlet, `to` = normalised owner phone, note stamped. Owner opted out → one row `blocked` / `not_opted_in`, note unstamped.
- Stamps use the send time (a fake clock advancing between messages gives two different stamps).
- No `[chotu-deliver]` line contains a phone number; managers are logged by `staffId`.
- One `[chotu-deliver] slot` summary line per call, with its counts.
- **Read in app before the slot → no gateway call, no stamp.**
- Read between plan and send (fake compose marks it read) → no send.
- Trial: manager alert note → no gateway call, logged `trial_owner_only`, note untouched.
- Trial: owner alert → no gateway call.
- Escalation in the sweep: a manager alert older than 60 min creates one owner note and stamps `escalatedAt`. In trial, no gateway call. A second sweep creates nothing new.
- Gateway returns `blocked` (`not_opted_in`) → no stamp, outcome logged, run not failed.
- Retry after a crash: notes already stamped → no second send.
- Chain owner: two outlets' morning notes → one gateway call.
- Full mode: manager with a phone gets their outlet's alert; a manager without scope for the topic does not (`scope`).
- 10-min budget: a fake clock past the limit → remaining messages `deferred`, not stamped.

`digitGuard.test.js`: §7 cases.

## 10. Left to the builder
- Query shapes and indexes (ChotuNote already has `(restaurantId, staffId, businessDay, dedupeKey)` and `(restaurantId, createdAt)`).
- Log line format beyond the fields listed.
- How `deliverSlot` is split across files, within §8's responsibilities.
