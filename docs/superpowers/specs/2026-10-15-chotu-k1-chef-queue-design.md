# Chotu K1 — Per-chef work queue

Ticket: #174 · Track K · flag `posVoiceKitchenQueue` · base branch `voice-engine`
Plan: `docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md` §7 (K1)

## Why

Today `kitchenConsumer.pickChef` gives a ticket to the first chef on the station whose voice
session is `free`, falling back to the head chef. Nothing records what a chef is already
cooking, so there is nothing to arrange work around. K1 builds that record: per chef, an
ordered queue that shows what is in progress and what is waiting. K2 (load-aware arranging)
and the rest of Track K read it.

K1 is not a launch gate. The 7 Nov deliverable uses the existing `pickChef` and the binary
"ho gaya". K1 ships dark behind its flag. **Nothing on the launch path changes behaviour.**

**Done when:** the queue reflects punched orders per chef, with in-progress and waiting
distinguished.

## Decisions

- **In progress = head of queue.** Each chef has at most one in-progress entry: the oldest open
  one. The rest wait in punch order. When the in-progress entry closes, the next one moves up.
- **One entry per order + station.** This matches `OpenQuestion`, which also has one question
  per order + station. The chef on the entry is the chef Chotu asks: `onTicket`'s `askedOf`,
  which is `pickChef`'s pick or the head chef.
- **Stored, not worked out on read.** A new collection, `ChefQueueEntry`. Working the queue
  out from `OpenQuestion` on each read was rejected for three reasons: escalated questions
  look finished while the dish is still cooking, rows expire after 24h, and there would be
  nowhere to store a position for K2 to reorder.
- **Flag:** entries are added only when `posVoiceKitchenQueue` **and** `posVoiceSpine` are
  both on. Chef assignment comes from the spine, so without the spine there is no chef.
  Closing an entry is never flag-checked, so rows already in a queue still drain if the flag
  is switched off partway through.

## Model — `server/src/models/ChefQueueEntry.js`

| Field | Type | Notes |
|---|---|---|
| `restaurantId` | ObjectId → Restaurant | required |
| `chefId` | ObjectId → Staff | required |
| `orderId` | ObjectId → Order | required |
| `stationName` | String | required |
| `items` | `[{ name, qty }]` | same shape as `OpenQuestion.about.items` |
| `label` | String | spoken label, e.g. "Table 4" |
| `state` | `waiting \| in_progress \| done \| cancelled` | default `waiting` |
| `seq` | Number | position in the chef's queue; starts as the enqueue time in ms, which leaves gaps so K2 can insert between two entries |
| `enqueuedAt` | Date | |
| `startedAt` | Date | set when the entry moves up to `in_progress` |
| `closedAt` | Date | set on `done` / `cancelled` |

Indexes:

- unique `(restaurantId, orderId, stationName)`: if a ticket is announced twice, the insert
  is a no-op.
- partial unique `(restaurantId, chefId)` where `state: 'in_progress'`: Mongo itself refuses
  a second in-progress entry for one chef, so two closes at the same moment cannot both move
  an entry up. This is the same trick as the pairing `shortCode` index.
- `(restaurantId, chefId, state, seq)`: the read path.
- TTL on `enqueuedAt`, 3 days. Queue rows are operational data, not history.

## Rules — `server/src/services/kitchen/chefQueue.js`

`createChefQueue({ store, now })` is pure apart from the injected store. It follows the
same split as `dialogMachine` / `dialogStore`. `chefQueueStore.js` is the only Mongo-backed
piece.

- `enqueue({ restaurantId, chefId, orderId, stationName, items, label })` inserts `waiting`
  with `seq = now()`, ignores a duplicate, then calls `promote`.
- `promote(restaurantId, chefId)`: if the chef has no `in_progress` entry, flip the
  lowest-`seq` `waiting` entry to `in_progress` with `startedAt = now`. If the unique index
  rejects the write, another close won the race, and this returns quietly.
- `closeStation(orderId, stationName, outcome)` closes that entry, then promotes its chef.
- `closeOrder(orderId, outcome)` closes every open entry for the order, then promotes each
  affected chef.
- `queueFor(restaurantId, chefId)` returns `{ inProgress | null, waiting[] }`, with
  `waiting` sorted by `seq`.
- `queuesFor(restaurantId)` returns the same for every chef with open entries.

Every write fails soft: it catches and logs, and never throws into the punch path or the
"ho gaya" path.

## Wiring

**Adding entries:** `services/voice/dialog/onOrderPunched.js`. The existing select also
reads `flags.posVoiceKitchenQueue`. In the per-station loop, `spine.kitchen.onTicket`
already returns the question. When both flags are on, call
`chefQueue.enqueue({ ..., chefId: q.askedOf })`. `pickChef` and `onTicket` are unchanged.

**Closing one station:** `applyStatusWrite` in `services/voice/dialog/spine.instance.js`.
When `intent === 'done'`, call `closeStation(about.orderId, about.stationName, 'done')`
before the existing check that every station has finished. The tandoor finishing frees the
tandoor chef even while the order's dessert is still open.

**Closing a whole order:** `sockets/rooms.js` `emitToBoards`. Add a lazy, fire-and-forget
`orderUpdatedHook` beside `orderPunchedHook`, with a test seam
`setOrderUpdatedHookForTest`. On `order:updated`:

- `status ∈ { ready, served, delivered }` → `closeOrder(id, 'done')`
- `status ∈ { cancelled, rejected }` → `closeOrder(id, 'cancelled')`
- any other status → nothing

This covers the KDS Ready tap, the dashboard and aggregator rejections. Planning confirms
that every status change goes through `emitToBoards` and lists any path that does not.

**On escalation**, the entry stays with the original chef.

## Read endpoint

`GET /api/v1/restaurants/:rid/orders/kitchen/queues[?chefId=]` returns:

```json
{ "chefs": [ { "chefId": "…", "name": "…",
  "inProgress": { "orderId": "…", "label": "Table 4", "stationName": "Tandoor",
                  "items": [{ "name": "Naan", "qty": 2 }], "enqueuedAt": "…", "startedAt": "…" },
  "waiting": [ /* same shape, startedAt null */ ] } ] }
```

- Access is `requireKitchen`. It returns 404 when `posVoiceKitchenQueue` is off.
- **Not** wrapped in `kdsScreenOr`: that would widen what a stolen TV can reach. See
  `kdsRouteScope.test.js`.
- No dashboard UI in K1.

## Flag

- `Restaurant.flags.posVoiceKitchenQueue: { type: Boolean, default: false }` sits beside
  `posVoiceServerDraft`, with a doc comment.
- Added to the superadmin `FLAG_WHITELIST`.
- Turned on only for Sip & Kush on `restrobomb_test`, and nowhere else without an explicit OK.

## Out of scope (K1)

Closing an entry when a single item is cancelled · handing work over on escalation ·
reordering the queue (K2) · changing how `pickChef` chooses · any UI · dictation (K3).

## Tests (`node:test`)

- `services/kitchen/__tests__/chefQueue.test.js` runs the pure rules against an in-memory
  store:
  - the first entry goes in progress, later ones wait in punch order
  - closing an entry moves the next one up
  - closing a station only touches that station
  - closing an order closes every station and moves each affected chef's queue up
  - two closes at once cannot both move an entry up (the store fakes the unique-index
    rejection)
  - a ticket announced twice is ignored
  - a cancelled order counts as `cancelled`, not `done`
- A Mongo-store test on the in-memory Mongo checks the real partial unique index and the
  duplicate-ticket index.
- Wiring tests:
  - `onOrderPunched`: flag off → no rows; flag on → a row for the asked chef.
  - `applyStatusWrite`: "ho gaya" closes that station.
  - `order:updated` hook: ready → done, cancelled → cancelled, preparing → no-op.
- Flag schema: defaults false and persists when set.
- Regression: `kitchenConsumer`, `onOrderPunched`, `dialogRunner`, `readyNotice` and
  `kdsRouteScope` must pass unchanged.
