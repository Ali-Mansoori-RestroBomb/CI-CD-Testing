# Testing Chotu — what you can check today, and what needs the earpiece

Written 2026-10-16 · every command below was run end to end before this was written
Paths and the test traps were rechecked against `voice-engine` on 2026-11-02; the outputs were not re-run.

**Scope rule, no exceptions:** `restrobomb_test` only, Sip & Kush only. `USE_DEV_DB=1`
points at `restrobomb_test`; without it the server connects to **production**.

---

## The short version

**The whole captain flow is testable from a terminal today — no phone, no earpiece, no
microphone, no Sarvam key.** Contract C1 accepts a JSON transcript as well as audio
precisely so that the order path can be tested without the device half, and that is the
part most likely to be wrong.

What genuinely needs hardware is a short list, and it is all at the end.

---

## 1. Automated suites (2 minutes)

```bash
# voice + Chotu server logic — the fast one, use this while working
cd server
node --test $(grep -rl "from 'node:test'" src/services/voice src/services/chotu --include='*.test.js')
```

Add the two F3 suites when touching the draft:
```bash
node --test src/controllers/__tests__/posVoiceTurn.controller.test.js src/routes/posVoiceTurn.route.test.js
```

```bash
# the Android app's own unit tests
cd chotu-android && ./gradlew :app:testDebugUnitTest --offline
# results: app/build/test-results/testDebugUnitTest/*.xml

# the dashboard half
cd client && npx vitest run src/services/__tests__/
```

**Two traps in the server suite, both already cost us time:**

- The full `npm run test:node` takes **~25 minutes and prints nothing until the end**, so it
  looks wedged when it is fine. It passed on 2026-10-16 (484 suites, exit 0), but a run can
  also genuinely hang on open handles (one sat for 45 minutes on 2026-10-28). Use
  `node --test --test-timeout=30000 ...` and check the exit code and
  `^not ok`, not just the summary.
- Running `src/scripts` in the same pass as other directories produces **~15 bogus
  failures** — `Instance failed to start`, which is parallel mongodb-memory-server
  contention, not real. Any suite that fails this way passes in isolation. Check before
  believing a failure.

## 2. Switch the store on (once)

`posVoice` is already entitled on Sip & Kush via `plan.featureOverrides`; only the flag is
needed.

```bash
cd server
USE_DEV_DB=1 node --env-file=.env src/scripts/set-store-flag.js posVoiceServerDraft on "sip"   # DRY RUN first
```

**Read what the dry run says before adding `--apply`.** `"sip"` matches **two** stores —
`Sip & Kush` and `Sip & Kush — Test Branch B (delete me)` — and because the real name is a
*prefix* of the other, no substring can isolate it. Flip the real one by id:

```js
// node --env-file=.env --input-type=module
await Restaurant.updateOne(
  { _id: '69a9a9afd8c7faa0e4f76bf3', name: 'Sip & Kush' },
  { $set: { 'flags.posVoiceServerDraft': true } },
);
```

Already done on `restrobomb_test`. Every other flag stays off everywhere.

## 3. Take an order by voice, from a terminal

```bash
cd server
USE_DEV_DB=1 DISABLE_CRONS=1 WHATSAPP_DISABLE_BOOT=1 PORT=5055 node --env-file=.env server.js
```

Confirm the log says `name=restrobomb_test [DEV DB — USE_DEV_DB=1]`. If it does not, stop.

Mint a short-lived token (owner at Sip & Kush) — a JWT plus a `Session` row, because the
auth middleware checks both:

```js
const jwt = signToken({ id: RID, role: 'owner', restaurantId: RID, email: '…' });
await Session.create({ userId: RID, userModel: 'Restaurant', restaurantId: RID,
  tokenHash: crypto.createHash('sha256').update(jwt).digest('hex') });
```

**Delete that `Session` row when you are done** — it is a live owner credential.

Then speak, one turn per call. `turnId` is the device's; reuse one to test a retry.

```bash
RID=69a9a9afd8c7faa0e4f76bf3
turn() { curl -s -X POST "http://127.0.0.1:5055/api/v1/restaurants/$RID/pos/voice/turn" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"deviceId\":\"desk-test\",\"turnId\":\"$2\",\"transcript\":\"$1\"}"; }

turn "table 1 chalu karo" t1
turn "pancakes"           t2
turn "do cold brew"       t3
turn "punch kar do"       t4
```

### What a correct run looks like — this is the actual output

```
── "table 1 chalu karo"   says: Table 1 chalu, boliye.        [tts]
── "pancakes"             says: Pancakes                      [tts]
                          says: floor_ack_tail_1              [device]
── "do cold brew"         says: floor_count_2                 [device]
                          says: Cold Brew                     [tts]
                          says: floor_ack_tail_2              [device]
── "punch kar do"         says: Table 1 ka order punch ho gaya. [tts]
```

Three things to actually look at, because they are the design working:

- **`[device]` vs `[tts]`.** Only the dish name is synthesised. Counts, the joiner and the
  tail are bundled clips. If a count or tail comes back `tts`, the two-clip ack has
  regressed into a live call per acknowledgement.
- **The tail rotates** (`tail_1`, then `tail_2`). Same tail every time is what makes Chotu
  sound like a machine.
- **The draft comes back from the server**, not the client. That is the whole point of C1.

### The one that matters most: no wrong write

Run the punch turn **twice with the same `turnId`**, as a phone on flaky wifi would:

```bash
turn "punch kar do" t4
turn "punch kar do" t4     # same id
```

The second must return the **identical** response — the replayed one. If it says "Order
pehle hi punch ho gaya" instead, the retry was re-executed rather than replayed, and the
idempotency has broken.

Then count, which is the real assertion:

```js
await Order.countDocuments({ restaurantId: RID, createdAt: { $gte: fifteenMinutesAgo } })
// must be 1
```

**Verified on 2026-10-16:** one order (`ORD-2810-2`, 1x Pancakes + 2x Cold Brew),
`punchedBy` set, four turns logged `done`, and the unique index
`restaurantId_1_deviceId_1_turnId_1` present. A doubled punch is two orders without that
index, and nothing warns — see #190.

### Guards worth re-checking after any change to the turn path

| Send | Expect |
|---|---|
| `items`, `cart`, `action`, `intent` or `draft` in the body | `400` `C1_DEVICE_DECIDED` |
| no `transcript` and no audio | `400` `C1_NO_SPEECH` |
| another store's id in the path | `403` |
| flag off for the store | `403` `C1_FLAG_OFF` |

All four confirmed on 2026-10-16.

## 4. The update endpoint

```bash
curl -s http://127.0.0.1:5055/api/v1/print-agent/version | python3 -m json.tool
```

There must be a **`chotu`** key of its own. It must never be read from `android`:
`com.restrobomb.chotu` is a different applicationId, so the print agent's APK would install
a *second* app beside Chotu and the phone would never update. Set
`CHOTU_ANDROID_VERSION` / `CHOTU_ANDROID_URL` at deploy to publish a build.

---

> **Do not add `--test-force-exit` to these commands.** It exits early and reports only part of a file: `draftTurn.test.js` showed 1 test with it and 39 without, all "passing". Use `--test-timeout` if a file might hang.

## 5. See the Chotu face on the bubble

The bubble wears `<Chotu>` where `flags.chotuNotes` is on and keeps the old orb everywhere
else. It is on for Sip & Kush on `restrobomb_test`, and the database is shared, so nobody needs
to flip it again.

1. In `server/.env`, set `MONGODB_URI_DEV` to the `restrobomb_test` connection string. `npm run
   dev` then uses it and refuses to start without it. The plain `MONGODB_URI` is production.
2. `cd server && npm run dev`, and confirm the log says `name=restrobomb_test [DEV DB`.
3. Start the dashboard, pointing it at the port from `PORT` in `server/.env`:
   ```bash
   cd client && DEV_API_TARGET=http://127.0.0.1:8000 npm run dev
   ```
   Use `VITE_API_BASE_URL=/api/v1` and an empty `VITE_SOCKET_URL` in `client/.env` so calls go
   through this proxy.
4. Log in as the Sip & Kush owner. The face sits bottom-right on every owner page.

**If the app says "Offline" and API calls return 403:** the proxy defaults to port 5000, and on a
Mac that is AirPlay, not our server. Set `DEV_API_TARGET` as above.

To turn the flag on anywhere else, use the exact store `_id`, as in section 2.

---

## 6. WhatsApp inbound — the 1-5 reply (#210, #211)

Chotu's night check-in asks "aaj ka din kaisa raha? 1 se 5 bhejo." This is the ear that hears
the answer. It reads ONLY the platform number — a store's own linked number carries e-bills to
customers, and a customer replying "4" to their bill is talking about their food.

**Without a phone**, the suites cover the whole path:

```bash
cd server
node --test --test-timeout=120000 src/services/whatsapp/inbound.test.js \
  src/services/whatsapp/sessionManagerInbound.test.js \
  src/services/chotu/__tests__/replyParser.test.js \
  src/services/chotu/__tests__/inboundListener.test.js \
  src/services/chotu/__tests__/inbound.mongo.test.js
```

`replyParser.test.js` is a table over 60-odd real replies — digits, `ek`..`paanch`, Devanagari,
`4/5`, `band karo`, `kam karo`, and the sentences that must NOT score the day.

**With a phone**, against `restrobomb_test` and Sip & Kush only:

1. The platform number must be linked (superadmin → WhatsApp) and the server must be the one
   holding the lease — `npm run dev` sets `WHATSAPP_DISABLE_BOOT=1`, so inbound is deaf there.
   Run `USE_DEV_DB=1 DISABLE_CRONS=1 node server.js` instead and watch for
   `[chotu] inbound listener attached`.
2. Message the platform number from the **owner's own phone**, as stored on the restaurant.
3. Each reply logs one `[chotu-inbound] {...}` line with its outcome:

| You send | Outcome | What changed |
|---|---|---|
| `4` | `scored` | `ChotuDay.replies` for that outlet's business day; shows in the notebook's Pichhle din |
| `band karo` | `stopped` | `ChotuPrefs.whatsapp = false` — `rules.js` then holds everything as `whatsapp_off` |
| `kam` | `quieter` | `ChotuPrefs.volume = 'less'` — morning and Monday stop, night and one alert stay |
| anything else | `helped` | nothing; one help line goes back |
| a number we do not know | `unknown_sender` | nothing, and **no reply at all** |

Two things that look like bugs and are not: a reply from a number that is not an owner or an
active manager of a Chotu-on store gets silence (we do not message strangers), and after a
`stop` the only thing Chotu ever says back is another stop confirmation — a score sent then is
still recorded, silently.

To undo a `stop` while testing:
`db.chotuprefs.updateOne({ restaurantId: ..., staffId: ... }, { $set: { whatsapp: true, volume: 'normal' } })`.

---

## 7. Strips and marks (#217, #218)

A strip is the same note the notebook shows, one line, on the one screen where you could do
something about it. **It is hidden when empty**, which is the normal state — a strip that is
always there stops being read within a week.

```bash
cd server && node --test --test-timeout=180000 src/routes/chotuStrip.test.js \
  src/services/chotu/__tests__/screens.test.js
cd client && npx vitest run src/components/chotu/__tests__/chotuStrip.test.jsx \
  src/components/chotu/__tests__/chotuMark.test.jsx \
  src/pages/owner/__tests__/chotuStripWiring.test.jsx
```

**The five screens**, and which notes reach them:

| Screen | Page | Notes it shows |
|---|---|---|
| `reports` | Reports → Sales | `sales`, `money`, `walkaway`, `review_radar`, `leak_watch` |
| `inventory` | Inventory (both the unified page and the legacy one) | `stock` |
| `cash` | Cash Register | `cash`, `bill` |
| `menu` | Menu | `menu` |
| `tables` | Table map **and** Waitlist — one screen, two pages | `tables`, `wait`, `orders` |

**POS and KDS get no strip, ever.** They are used under time pressure, where a banner reads as
something broken rather than as advice. `chotuStripWiring.test.jsx` walks every page file and
fails if one appears there.

A note may name its `screen` outright; when it does not, its `topic` decides. A topic that maps
to no screen (`wages`, `staff`) shows no strip anywhere — those notes live in the notebook and
on WhatsApp only.

**To see one**, insert a note for yourself on `restrobomb_test`:

```js
db.chotunotes.insertOne({
  restaurantId: ObjectId('69a9a9afd8c7faa0e4f76bf3'), staffId: ObjectId('69a9a9afd8c7faa0e4f76bf3'),
  role: 'owner', kind: 'alert', topic: 'stock', severity: 'attention',
  body: 'Paneer 600 g bacha, 7:40 tak chalega.', lang: 'hinglish',
  businessDay: '2026-11-13', dedupeKey: 'manual-test-1', status: 'unread',
  delivered: { app: null, whatsapp: null }, createdAt: new Date(), updatedAt: new Date(),
})
```

Open Inventory and it is there; open Reports and it is not. Add `refType: 'ingredient'` and a
real `refId` and it also comes back in `marks` — nothing renders those yet (see below).

**Known, and deliberate:** no note source writes `refType` / `refId` until B9 (#220-#227), so
`marks` is always empty today and `<ChotuMark>` is not yet placed on any row. The component and
its endpoint are built and tested; the first source that names a row is what lights them up.

---

## 8. The note sources (B9)

A source is handed the outlet and the day and returns note SPECS; `sources/runner.js` writes
them. It touches no database itself, so each one can be read and argued with as a question about
the shop rather than as a Mongo write. Adding a source to `sources/index.js` is the whole wiring —
everything it emits is a ChotuNote (C6), so it reaches the notebook, the strip, the mark and
WhatsApp with no further work.

The runner runs at the START of each slot, before `deliverSlot` reads its candidates. Get that
order wrong and every source-written note is a slot late.

```bash
cd server && node --test --test-timeout=240000 \
  src/services/chotu/__tests__/goalPace.test.js \
  src/services/chotu/__tests__/stockToManager.test.js \
  src/services/chotu/__tests__/walkawayCost.test.js \
  src/services/chotu/__tests__/sources.mongo.test.js
```

| Source | Ticket | Slot | Who | What it says |
|---|---|---|---|---|
| `goal_pace` | #223 | morning | owner | "Is hafte 2 lakh: ₹80,000 hua, ₹1,20,000 baaki. 4 din mein roz ₹30,000 chahiye." |
| `stock_manager` | #226 | sweep | **manager** | "Paneer khatam ho gaya." — escalates to the owner after 60 min unacted (B3.2) |
| `walkaway_cost` | #227 | night, monday | owner | "Aaj 7 party bina khaye chali gayi — takreeban ₹8,400 ka nuksan." |
| `wellbeing` | #222 | morning, monday | owner | "Aap 11 din se ek din bhi nahi ruke." / a win / the week's top biller |
| `leak_watch` | #225 | night | owner | "Ramesh ne aaj 6 bill par discount diya — ₹2,400." |
| `review_radar` | #219 | sweep | owner | lives in `places.service.js`, riding the Google refresh the sweep already pays for |

**Two rules a new source must obey, both pinned by tests in `sources.mongo.test.js`:**

1. **`topic` must be something `scope.js` routes.** That means a DOMAIN (`sales`, `stock`,
   `tables`, `menu`, `orders`, `kitchen`, `staff`, `money`) or an entry in `TOPIC_NEEDS`
   (`wages`, `leak_watch`, `review_radar`, `wellbeing`). A topic nothing routes reaches nobody
   the day an owner-side scope check is added, and the note vanishes with no error anywhere.
   `wait` is an **ask-path** topic, not a note topic — the walk-away note uses `tables`.
2. **`settledMatch`'s second argument is a Mongo RANGE OPERATOR**, `{ $gte: start, $lt: end }`.
   Hand it a `{ start, end }` pair and it builds `tokenMintedAt: { start, end }`, which matches
   nothing: the source then reports a day with no bills and no error. `businessWindow`'s `end` is
   the NEXT day's first instant, so it is always `$lt`, never `$lte`.

**Leak watch, specifically.** Detection is the easy half; the routing is the point. `leak_watch`
is owner-only in `scope.js`, the owner's own discounts are never reported back to the owner, and
an unnamed till is never accused. An auto-closed drawer reports nothing — `autoClosed` mirrors
actual to expected, so its variance is zero by construction and reporting it would be reporting
the cron rather than the till.

**Wellbeing, specifically.** The rest nudge counts drawers the OWNER opened or closed when there
are any, and the shop simply being open when there are none — and the wording changes with the
basis (`facts.basis` is `owner` or `shop`), because "you have not rested" and "the shop has not
closed" are different claims. An owner who opened four drawers and then took a break is **not**
told they have not rested, however long the shop stayed open. The nudge is weekly, never daily:
nagging about rest is the fastest way to get Chotu muted.

**Three things that look like bugs and are not:**

- **A walk-away note with no rupee figure.** A cost needs a real average bill and a real average
  party size. With no settled bills the note says how many parties left and names no money at
  all. A made-up number in the one note designed to be persuasive is how Chotu stops being
  believed.
- **One missing `partySize` drops the whole note to a per-party basis.** Half a per-head sum is
  worse than an honest per-party one. `facts.basis` says which was used: `per_head`, `per_bill`
  or `none`.
- **Stock alerts go to the manager and NOT to the owner.** The manager can send someone for
  paneer; the owner can only worry. The owner hears it an hour later, through the escalation
  ladder, and as follow-through rather than the same alert again.

**To watch one fire**, on `restrobomb_test`, set a revenue goal from the notebook and force a
morning slot, or drop an ingredient below its par and wait for a sweep. Each slot logs one
`[chotu-source] {...}` line per outlet with `written` / `duplicate` / `failed`.

Re-running a slot writes nothing twice: every spec carries a `dedupeKey`, and the unique index is
(restaurantId, staffId, businessDay, dedupeKey). That is what keeps the 15-minute sweep from
sending the same paneer alert four times an hour.

**Marks are live now.** `stock_manager` is the first source to name a row (`refType: 'ingredient'`),
so a manager on the Inventory page sees a dot beside that ingredient which opens the note in
place. Every other row renders nothing at all.

---

## 9. The notebook took over the Brain page (#214)

`/chotu` now has **two levels**, not fourteen tabs:

| Level | What is on it |
|---|---|
| **Aaj** | Chotu's score and its reasons, Goals, Abhi dhyaan do (≤3), Kya hua (the stream), Pichhle din |
| **Gehrai mein** | The twelve Brain panels, embedded and unchanged: Daily Pulse, Goals, Ask, Prep Sheet, Inventory, Bottlenecks, Menu Doctor, Offers, Churn, Forecast, Complaints, Staff, Pricing |

The Ask bar sits on both — asking is the one thing you always do.

**Nothing was deleted.** `/brain` still resolves: for a store with `flags.chotuNotes` on it
redirects to `/chotu?view=more`, carrying a `?tab=` through, so an old bookmark or a deep link
into one panel lands where that panel now lives. For a store **without** Chotu — which is every
store in production today — `/brain` renders exactly the page it always did, with its own title
and its own sidebar entry. `BrainRouteGate` is the switch, and while the restaurant is still
loading it renders Brain rather than guessing and bouncing the owner somewhere they did not ask
for.

The sidebar follows the same rule: the Business → Brain entry is retired once Chotu is on
(`retiredByFlag`), because a second entry competing with Chotu's is the thing the notebook
existed to remove. With the flag off it is untouched.

**The goals gap this closed:** goal create/edit lives in `ChotuGoalsPanel`, which was reachable
only from `/brain`. An owner on the notebook could see their goals and had no way to make one —
and notes point at goals. The Goals section now shows for any owner on full Chotu even with no
goals at all, carrying "Goal banao" (or "Badlo") straight to `?view=more&tab=goals`. A manager
sees no Goals section and no link, because goals are owner-only (B7.3) and a link to something
you may not create is worse than none.

```bash
cd client && npx vitest run src/pages/owner/__tests__/brainFoldIn.test.jsx \
  src/pages/owner/__tests__/chotuNotebook.test.jsx \
  src/layouts/__tests__/chotuNav.test.jsx
```

**Still open:** #216 (the Goals UI ticket) is not closed by this. The panel it describes already
existed on Brain; all that changed is that the notebook can now reach it.

---

## 10. The follower (#213)

The character on every owner page. Its rules are mostly about staying quiet:

| | |
|---|---|
| **Peek** | once per screen VISIT, eight seconds, then back to the orb. Not a timer that rotates forever — being read once is the goal, not looking alive |
| **Tuck** | slides to the edge and fades while somebody is scrolling or typing, and comes back 1.2 s after they stop |
| **Never** | on POS (`/pos`, `/qsr-pos`, `/take-order`, `/spot-map`), on the KDS (`/kitchen`, `/pickup-board`), or while a cart is open ANYWHERE |
| **Position** | wherever you drag it is where it stays, across reloads and across screens |
| **Mini chat** | "POOCHO" in the console header opens the same Ask the notebook uses |

```bash
cd client && npx vitest run src/components/chotu/__tests__/chotuFollower.test.jsx \
  src/components/sling/__tests__/slingBubbleFollower.test.jsx
```

**A peek suppressed by a cart does not come back when the cart closes.** The moment it was for has
passed, and a character popping out the instant an order is settled is exactly the jump-scare the
rule exists to prevent. (The first version got this wrong; the test caught it.)

**The mini chat's `screen`, precisely.** It gives each screen its own conversation — ask on
Reports and follow up there and the thread holds; walk to Menu and you start fresh instead of
continuing a conversation about numbers. It does **not** tell the model which screen you are
standing on: that needs a field on `POST /brain/ask` and a matching one in the Python agent, and
neither exists. The separation is real; the awareness is not.

Everything above is gated on `flags.chotuNotes`. A store without Chotu gets the bubble it has
always had, on every screen, unchanged.

---

## 11. The dark week (#229) — what is built, and what only you can run

**#229 is not code.** It is seven days of Chotu running against Sip & Kush on `restrobomb_test`
with WhatsApp going to one phone, and then fixing what that week finds. What is built here is the
apparatus that makes it safe to start and possible to judge.

### The safety valve

```bash
CHOTU_DARK_WEEK_TO="+91 9XXXXXXXXX" USE_DEV_DB=1 DISABLE_CRONS= node server.js
```

While that is set, **every** Chotu message — notes and inbound replies both — goes to that one
number instead, with a line on top naming who it was really for and the number it would have gone
to:

```
[DARK WEEK — Sip & Kush · owner · to 919876543210]
Aaj 7 party bina khaye chali gayi — takreeban ₹8,400 ka nuksan.
```

Three things about it worth knowing:

- **It does not touch the gateway.** The same gateway carries e-bills to customers; a redirect
  that caught those would send a stranger's bill to your phone. Only Chotu's own send path asks.
- **It silences nothing.** A held message teaches nothing. The point is to read what would have
  gone out, in the order it would have gone, at the hour it would have gone.
- **A typo refuses the start.** `CHOTU_DARK_WEEK_TO=true` would otherwise fail *open* — every
  message to its real recipient, with no symptom until somebody's owner gets a WhatsApp. The
  server now throws on anything that is not a phone number.

### Judging it

```bash
USE_DEV_DB=1 node src/scripts/chotu-dark-week-check.js --store "Sip" --days 7
```

Read-only, and it exits non-zero when the week has not passed, so it can be a cron. It measures
exactly the ticket's three conditions:

| | How |
|---|---|
| zero wrong numbers | every note body run back through the composer's own digit guard against its `facts` |
| zero cap breaches | what actually LEFT, per number per day, from `WhatsappSendLog` — not what the planner intended |
| every day scored | a `ChotuDay` with an integer score for each business day, plus how many you answered 1-5 |

**Run it daily, not once at the end.** A wrong number on day two is worth knowing on day two.

### What is still yours

Starting it, carrying the phone for seven days, and judging whether the notes were worth reading
— which no script measures. The gate is "zero wrong numbers, zero cap breaches, every day
scored"; everything above gets you a yes or a no on all three, and nothing above tells you
whether Chotu was any good.

---

## What cannot be tested without the hardware

Everything above proves the server decides correctly. None of it proves Chotu is usable in a
kitchen, and that is a different question.

| Needs | Ticket |
|---|---|
| Wake word in a real kitchen — false wakes/hour and misses (**gate 1**) | #162, #167 |
| The headset button opening a capture window, screen locked | #161 |
| mSBC vs CVSD per unit, by spectrogram — listings cannot be trusted | #163 |
| An order taken with the phone **in a pocket** (**gate 3**) | #166 |
| Chotu alive for a whole shift — socket token refresh is the known risk (**gate 2**) | #165 |
| Two lines never overlapping in one ear, audibly | #179 |
| Voiceprint threshold — `0.70` is a guess, never measured | #167 |
| Battery across a shift with SCO held open | #167 |
| **The captain still wants the earpiece in at the end** (**gate 5**) | #168 |

The first four are blocked on headsets being in hand. That is the only thing on this page
that money and a phone call fix.
---

## 12. CHO-005 / Issue #316 - Unified Chotu security and regression record

### Scope and safety
Local #316 verification used the development database (`tableos`). No production rollout or production outlet changes were performed. Existing Fast POS Chotu and kitchen voice flows must remain protected.

### Security and plan gates
- Owner/manager access and outlet matching were checked.
- Brain Ask verifies the authenticated user's restaurant against the requested restaurant.
- Notebook note retrieval is scoped by restaurant and staff identity.
- Chotu Off/Light/Full tiers and Brain feature gates have automated test coverage.
- Cross-tenant and unauthorized access cases have automated test coverage.

### Gehrai mein panels manually checked
Daily Pulse, Goals, Prep Sheet, Inventory, Kitchen Bottlenecks, Menu Doctor, Offers, Churn, Revenue Forecast, Complaints, Staff Insights and Pricing.

Observations:
- Goals displayed an unusual `INR12` suffix.
- Menu Doctor showed 100% margins; ingredient-cost accuracy needs validation.
- Staff Insights showed a blank metric for the test chef.
- Offer recovery amounts are estimates; offer activation was not tested.
- Empty states confirm rendering, not independent validation of every calculation.

### Ask Chotu and Notebook
- Two local top-item/revenue questions returned restaurant-specific answers through `tool_query_top_items`.
- Owner and manager Notebook context and selected-note tests passed.
- Foreign staff and foreign-outlet note access was rejected before calling the Brain client.
- Not every Ask tool, confirmation flow or action path has been tested.

### Automated verification already completed
- Combined Node run: 152 passed, 0 failed.
- Chotu tier, route gate and notes: 35 passed.
- Brain cross-tenant tests: 4 passed.
- Brain Ask security and route gates: 6 passed.
- Brain Notebook controller: 4 passed.
- Ask answer service: 21 passed.
- Brain fold-in frontend: 16 passed.
- Five Chotu Notebook/strip/component frontend suites: 90 passed.

Final combined frontend regression and final diff review are still required.

### Rollout and rollback
Production rollout is NOT performed.

Before rollout, obtain approval for exact outlet IDs, verify tier and feature overrides, deploy through the reviewed release process, and re-run security and regression checks.

Rollback: disable the relevant approved outlet feature flags; revert the reviewed deployment if needed; verify Fast POS Chotu and kitchen voice flows; record the affected outlet IDs and deployment version.

Do not change production flags or data without explicit authorization.

### Issue #316 status
Local automated and manual verification is recorded above. Final combined frontend regression completed: 106 tests passed across six files. Final diff was reviewed, and implementation was committed as `6b25bab96` and pushed to `vansh/chotu-security-316`. Production rollout remains pending review and explicit approval.
