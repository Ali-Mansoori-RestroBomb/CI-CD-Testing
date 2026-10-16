# Chotu K2 — Load-aware arranging around current work

Ticket: #175 · Track K · flag `posVoiceKitchenQueue` · base branch `feat/chotu-k1-chef-queue` (stacked on K1, PR #192)
Plan: `docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md` §7 (K2) · depends on K1 (`docs/superpowers/specs/2026-10-15-chotu-k1-chef-queue-design.md`)

Not a launch gate. Ships dark; upside at the 2 Nov cut-off.

## Why

The vision line is *"aapka jo order chal raha hai uske baad ye char tandoor naan"*: a new dish
goes **after** the chef's current work, not instead of it, with Chotu keeping time and the chef
reporting back.

K1 already places a new entry after the chef's in-progress one (`seq` is enqueue time). Two
things are still wrong:

1. **Chotu asks too early.** `kitchenConsumer.onTicket` sets the first "ready hai?" at
   punch time + the dish's prep time + 2 min per open order *in the whole restaurant*
   (`remaining.js`). A dish waiting behind the chef's current work is asked about as if the
   chef had started it at punch.
2. **Nobody tells the chef to start.** When the in-progress entry closes, K1's `promote`
   moves the next one up silently.

**Done when:** a newly punched dish is placed after the chef's in-progress work rather than
ahead of it, and the chef hears when to start it.

## Decisions

- **Scope is time + tell.** No course ordering, no change to how `pickChef` chooses, nothing
  new said at punch (reading the ticket is K3).
- **Approach A — re-time with a backup estimate.** At punch, a waiting dish's question is pushed
  later using a per-chef estimate. When the dish moves up, Chotu whispers the start line and
  re-times the question to now + its own prep time. The estimate is the safety net: if the
  chef's current dish never closes (no "ho gaya", no KDS tap), the question is still asked.
  Pausing the question until promotion (approach B) was rejected because a head that never
  closes would silence every question behind it for up to K1's 3-day TTL.
- **Only later, never earlier.** Re-timing at punch sets `nextAskAt = max(current, estimate)`.
- **Only unasked questions are re-timed** — conditional on `phase: 'pending'`. A question the
  runner has already asked is left to the dialog machine.
- **A dish that starts immediately (chef idle) gets no whisper.** Punch stays silent.
- **Same flag as K1.** The team plan puts K2–K7 under `posVoiceKitchenQueue`.
- `pickChef`, `onTicket`, the binary "ho gaya" → order `ready` path, and `kitchenConsumer.js`
  are unchanged.

## Model change — `server/src/models/ChefQueueEntry.js`

Add `itemIds: [ObjectId]` (ref `MenuItem`, `default: undefined`). Additive, optional, no
migration: entries written before K2 have none and fall back to the default prep time.
`enqueueAsked` in `onOrderPunched.js` passes the ticket's `itemIds` (already handed to
`onTicket`). The Mongo store's `toEntry`, the memory store, and `chefQueue`'s read `view` carry
`itemIds` through, so the punch estimate and `onPromoted` can see them. The read endpoint's
response gains the field; nothing else changes.

## Estimate — new pure module `server/src/services/kitchen/chefEstimate.js`

```
prepSecFor(entry, prepMinById)  → slowest MenuItem.prepTime among entry.itemIds, in seconds;
                                  DEFAULT_ITEM_PREP_SEC (600) when none is known
estimateStartSec({ inProgress, waitingAhead, prepMinById, now })
                                → max(0, prepSecFor(inProgress) − (now − inProgress.startedAt))
                                  + Σ prepSecFor(w) for w in waitingAhead
                                  (0 when inProgress is null)
estimateAskSec(...)             → min(CEILING_SEC, estimateStartSec + prepSecFor(self))
                                  CEILING_SEC = 30 min, matching remaining.js
startAskSec(entry, prepMinById) → min(CEILING_SEC, max(FLOOR_SEC, prepSecFor(entry))); FLOOR_SEC = 120
  (matches remaining.js: "never let a mis-set prep time silence Chotu for a whole service")
```

`waitingAhead` is the chef's `waiting` entries listed before this one (`queueFor` already
returns them in `seq` order). Prep time
is the slowest dish, the same rule `remaining.js` uses, from `MenuItem.prepTime` (minutes).
Learned prep stats (`prepStats.service.js`) are not used in K2.

## Wiring

### Punch — `server/src/services/voice/dialog/onOrderPunched.js`

After `enqueueAsked` for a ticket, when the queue is on: read the chef's open entries
(`queueFor(restaurantId, chefId)`). If this entry is `waiting`, load `prepTime` for every
`itemIds` involved in one `MenuItem` query, compute `estimateAskSec`, and update the question:

```
OpenQuestion.updateOne(
  { restaurantId, 'about.orderId': orderId, 'about.stationName': stationName, phase: 'pending' },
  { $max: { nextAskAt: new Date(now + estimateAskSec * 1000) } },
)
```

If the entry is `in_progress` (chef was idle), nothing changes. All of this is inside the
existing soft punch hook.

### Promotion hook — `server/src/services/kitchen/chefQueue.js`

`createChefQueue` takes an optional `onPromoted(entry)` dependency. `promoteRaw` calls it after
`markInProgress` returns `'ok'`, with the promoted entry (`chefId`, `orderId`, `stationName`,
`items`, `itemIds`, `label`). It is called through its own catch — a throwing or rejecting
callback logs `[chef-queue]` and never fails the promotion, nor stops a close that promotes
several chefs from promoting the rest.

`enqueueRaw` passes the `{ orderId, stationName }` it just enqueued (the store's
`insertWaiting` does not return an id) so that `promoteRaw` skips `onPromoted` when the
promoted entry **is** that new entry (it started immediately). When enqueue promotes an older
waiting entry (no in-progress existed), `onPromoted` fires for it.

Every K1 path that promotes — "ho gaya" (`applyStatusWrite`), KDS/status `order:updated`,
billing and session close, `settleIfAlreadyClosed` — therefore triggers the hook with no change
at those call sites.

### Start notice — new `server/src/services/kitchen/startNotice.js`

Wired as `onPromoted` in `chefQueue.instance.js`. For the promoted entry, fire-and-forget:

1. **Re-time** its question:
   `OpenQuestion.updateOne({ restaurantId, 'about.orderId': orderId, 'about.stationName': stationName, phase: 'pending' }, { $set: { nextAskAt: now + startAskSec * 1000 } })`.
   (The question is keyed by its `about` fields, which `onTicket` sets; this does not depend on
   how the dialog store forms the question's id.)
   This one may move the ask **earlier** than the punch estimate — the dish has actually
   started now.
2. **Whisper**, only if `flags.posVoiceSpine` and `flags.posVoiceKitchenQueue` are both still
   `true` (read at speaking time) and `getSpine()` is not null:
   `spine.whisperer.whisper({ staffId: chefId, lineId: 'queue_start_next', params: { label, items }, priority: 'routine' })`.

Re-time runs even when the whisper is skipped, so the thread is never lost. Modelled on
`readyNotice.js` (`announceReady`).

### Line — `server/src/services/voice/lines.js`

```
queue_start_next: { device: false, text: (p) => (p?.items?.length
  ? `Ab ${p.label || 'Order'}, ${spokenItems(p.items)} shuru karo.`
  : `Ab ${p?.label || 'agla order'} shuru karo.`) },
```

With no dish names (an entry written before K2, or a ticket with none) it reads
"Ab Table 4 shuru karo."

e.g. "Ab Table 4, 4 tandoor naan shuru karo." Live TTS (it carries item names), so no device
clip and no C2 render deadline. Routine priority: it waits while the chef is speaking.

## Failure handling

- Every new step is soft: catch + `console.error('[chef-queue] …')`. Nothing throws into the
  punch path, "ho gaya", billing, or K1's close/promote.
- Spine not up, flag off, chef has no session → no whisper; the re-time still runs.
- Question no longer `pending` → conditional update matches nothing; no-op.
- No `prepTime` known → `DEFAULT_ITEM_PREP_SEC`.
- Two closes at once → K1's `one_in_progress_per_chef` index lets only one promote, so one
  whisper.
- Cost: one indexed read of the chef's open entries plus one `MenuItem` read per waiting
  ticket at punch, inside the existing fire-and-forget hook.

## Flag

`Restaurant.flags.posVoiceKitchenQueue` (K1). No new flag. Entries — and so promotions — exist
only where the flag was on at punch; the whisper re-checks it at speaking time.

## Out of scope (K2)

Course ordering of waiting entries · least-loaded chef selection / any change to `pickChef` ·
anything spoken at punch (K3) · UI · reassignment on escalation · learned prep stats.

## Tests (`node:test`, no `mock.module`)

- `chefEstimate`: in-progress time left with elapsed subtracted (and floored at 0), waiting
  ahead summed, 30-min cap, default prep time, `startAskSec` floor.
- `chefQueue` (memory store): `onPromoted` fires on a close-driven promotion; does not fire
  when the enqueued entry starts immediately; does fire when enqueue promotes an older waiting
  entry; a throwing callback does not fail the promotion; a close spanning two chefs promotes
  and notifies both.
- Punch wiring (mongodb-memory-server): waiting ticket → question's `nextAskAt` pushed later;
  idle chef → unchanged; question already `asked` → untouched; an existing later `nextAskAt`
  is kept.
- `startNotice`: whisper to the right chef with `queue_start_next`, label and items; no whisper
  with either flag off or spine null; question re-timed to now + prep either way; non-pending
  question untouched.
- `lines`: "Ab Table 4, 4 tandoor naan shuru karo."
- Regression: K1 suites green; `git diff feat/chotu-k1-chef-queue -- server/src/services/kitchen/kitchenConsumer.js` empty.
