# Chotu — the operating model

Date: 2026-10-07 (decisions 1 and 3 taken 2026-10-08) · Branch: `voice-engine`
Status: vision captured; guest-listening and acknowledgement decided; recipe content open

Supersedes nothing. This sits **above** `2026-08-12-chotu-person-centric-voice-spine-design.md`
(S0, the spine) and gives S1/S2/S3 the shape they were missing. S0 remains correct and is the
foundation everything here stands on.

## The vision, as stated

> Think of Chotu as a Jarvis. We are giving it for a restaurant to operate without screens.
> If there are six people in a restaurant it should feel like there are twelve — each one with
> a virtual assistant who is always there helping them.

Everyone on the floor wears an earpiece: captains, chefs, managers, waiters. The owner too if
they want. Chotu knows the restaurant in and out, and **helps each person in the way their job
needs** — the captain as a captain, the chef as a chef, the owner as an owner.

Order of build, as decided: **operation first** (Fast POS + kitchen), then inventory, then the
brain/owner layer.

## The captain's order, as it should go

This is the scene the product is judged against, in the words it was described in. Each step is
annotated with what exists today.

1. **"Suno Chotu, table number char chalu kar do."**
   Chotu: *"Table 4 chalu kar diya, kya order hai?"*
   → `open_table` intent EXISTS (`commandGrammar.js`, floor surface, with chained "then").
   → The acknowledgement does not; there is no `ack` line with an emitter.

2. **The captain walks to the table. The guest asks the captain — not Chotu — "aapke yahan
   spicy kya hai? starter mein accha kya hai?"** Chotu hears it and whispers:
   *"Spicy mein ye hai, special starter mein ye hai — suggest karo."*
   → **This is the single biggest change in the whole document.** Nothing like it exists, and it
   breaks the current cost and privacy model. See "Decision 1".

3. **The guest orders, with sequencing:** manchurian dry, paneer tikka, 4 naan, 2 chhaas —
   *"starter pehle aana chahiye, ye baad mein."*
   → Item grammar EXISTS and is rich: `add_multi`, `set_quantity`, `remove_item`, `add_note`,
     `apply_offer`, `query_variants`, `set_customer`, mode switches, `cancel_order`.
   → **Course sequencing by voice does not.** `Order.items[].courseOrder` and `waveProgress`
     already exist on the model, so the data has somewhere to land — there is simply no intent
     that sets it.

4. **Read-back and confirm:** *"Table 4 pe ye order hai — punch kar do?"* → "Punch kar do."
   → Confirm-before-punch EXISTS, but only inside the web page (`QsrPosPage.jsx`: armed state,
     "N items, punch kar doon? Haan ya na bolein"). It is browser state, not Chotu's.

5. **The kitchen. Ramesh is on tandoor, Suresh on sabzi and starters, and both already have
   work in progress.** Chotu arranges the dishes around that:
   - To Ramesh: *"Jo order chal raha hai uske baad ye 4 tandoori naan — table 4 ka. Starter
     pehle jayega, to main time batata rahunga."*
   - To Suresh: *"Jaise hi current starter ho jayega, ye karna hai. Main time update karta
     rahunga, aap batate rehna."*
   → Chotu picking the right chef EXISTS (`kitchenConsumer.pickChef`: first chef on the station
     whose session reads free, busy derived from questions in flight, else the head chef).
   → **Chotu telling the chef what to cook does not.** The `new_ticket` line exists
     ("X banao, table N") and nothing emits it. Today the chef still reads the KOT or the KDS.
   → **"After your current dish" does not exist.** There is no per-chef work queue — only a
     free/busy derivation. This is the S3 routing work.

6. **20-25 minutes later Chotu asks Suresh: "Manchurian ho gaya? Paneer chilli ho gaya?"**
   Suresh: *"Manchurian done. Paneer chilli over-cooked ho gaya tha, wapas banaya hai, 10
   minute lagegi."*
   → Asking at the predicted time EXISTS, including 3 re-asks on doubling gaps and escalation.
   → **Everything about that answer is beyond what we can parse.** `replyIntent` returns only
     `done` or null, and any negation or question returns null. This one sentence carries three
     facts: a partial completion, a waste event, and a revised ETA.
   → **`OpenQuestion` is one question per (order, station)** — id `${orderId}:${stationName}`.
     Partial completion has nowhere to be recorded.

7. **Chotu logs the waste** — paneer chilli made twice — and deducts the wasted dish's
   *ingredients*, not a note.
   → Not built. The path is clean and the rule is unambiguous: `stockMutator.service.js` is the
     only writer of `Ingredient.currentStock`, with `type: 'waste'` and a `referenceType`.
     S0 calls this out as a flagship win precisely because nobody walks to a screen to log one
     burnt dish.

8. **Chotu updates the captain:** *"Table 4 ka manchurian ready hai. Paneer chilli jal gaya
   tha, usko 10 minute aur lagega."*
   → The ready half EXISTS and already targets the right person: `readyNotice.js` prefers
     `punchedBy`, and `punchedBy` is recorded on both captain punch paths.
   → The delay half does not. `delay_notice` exists as a line with no emitter, and depends on
     step 6's parsing.

9. **The captain serves the ready dish, then: "Chotu, table 4 ka bill kar do"** — and the bill
   comes off the printer.
   → `settle` (with method and table) and `print` intents EXIST. Printing already queues a
     `PrintJob` to the agent. This is close to wiring — but it is a money action, so it needs
     the biometric gate and a confirm, per S0's strict-gate rule.

10. **A chef can ask: "Paneer chilli ka recipe kya hai?"**
    → **The content does not exist.** `Recipe` holds ingredients and quantities only — a bill of
      materials for stock deduction. There is no method, no steps, no instructions field
      anywhere in the model. Answering this needs someone to author the method per dish, or an
      explicit decision to let Chotu generate it (which is a different and riskier product:
      a generated method is not that kitchen's recipe).

Later, out of scope here but part of the same arc: the **owner** asks about sales, best and
worst sellers, menu changes, which offers to run, whether a new branch is viable. The
**manager** asks which table is about to free and who to seat from the waitlist.

## What this changes architecturally

Five shifts. The first three gate everything else.

### 1. The order draft moves to the server

Today the cart is React state inside the WebView, and the POS voice endpoint returns an
*action* for a client to apply. That cannot survive the thing the vision depends on most — the
phone staying in the pocket. `WebAppActivity` sets its `live` reference in `onResume` and clears
it in `onPause`, so the moment the screen locks, every WebView-routed action is dropped with
"no live dashboard". The grammar resolves perfectly and then lands nowhere.

So: **a server-side order draft**, keyed to (staffId, tableId). Voice lines accumulate on it,
`courseOrder` is set on it, the read-back is generated from it, and "punch kar do" commits it.
The dashboard renders the same draft when a screen happens to be open.

This is not only about the lock screen. It also gives us: survival across an app restart or a
battery swap mid-order, and the handoff the shop actually wants — the captain starts the order
on his phone, the cashier settles it at the till.

### 2. Role becomes the surface

Today the grammar is chosen by **which endpoint the audio was posted to**: `surface: 'floor'` is
hardcoded in the POS controller, `'kitchen'` in the KDS controller. Nothing in the voice path
reads `req.user.role`. The Chotu app always posts to the floor endpoint, whoever is wearing the
earpiece — a chef's "ho gaya" works only because `dialogReply` runs first and matches his open
question, not because Chotu knows he is a chef.

For "helps each person the way their job needs", the surface has to be a function of the
person — their role, and probably their station assignment. This is a contained change in one
place and a prerequisite for everything else.

### 3. The kitchen reply becomes a sentence, not a yes

Step 6 is the hardest *language* problem in the vision and the one most likely to be
underestimated. One utterance carried a partial completion, a waste event and a new ETA. The
current matcher is a deliberately narrow pure function that returns `done` or nothing.

The shape that fits: keep the pure matcher as the fast, free path for the common "ho gaya", and
fall back to the LLM for anything richer — the same ladder the POS already uses for item
resolution, with the same learning write-back. Each extracted fact is then applied through its
own existing write path (status, `stockMutator` waste, delay notice).

`OpenQuestion` also has to become **per dish**, not per station, or partial answers cannot be
recorded at all.

### 4. Chotu starts talking first, a lot more

Today Chotu speaks twice per ticket: the ask, and the ready notice. In the vision he dictates
tickets, announces sequencing, gives running time updates, suggests upsells mid-conversation and
reports delays. Per person. All shift.

Two consequences, both already visible in the code:

- **The deferral rule stops being optional.** S0 names "Chotu talks over a captain mid-sentence
  with a guest" as the failure most likely to get the earpiece removed. The logic is written and
  tested — and it is **dead at both ends**: nothing in the web calls `setSpeaking`, and the
  server has no `voice:speaking` listener, so `markSpeaking` is never called and `isSpeaking` is
  always false. Every whisper currently fires immediately. At two lines per ticket that is
  survivable; at this volume it is the whole product.
- **Volume needs a budget per person per shift**, decided deliberately rather than discovered in
  a pilot.

### 5. Everyone wears one

All floor staff on earpieces means N concurrent SCO links, N phones, N wake models running, and
a per-person hardware and battery cost. The shared-phone work already built covers the opposite
case (several people on one phone) and stays useful for a counter, but the default assumption
here is one phone per person.

## Decisions taken (2026-10-08)

**Decision 1 — how Chotu hears the guest: window-scoped listening.** Chotu listens continuously
only between "table char chalu kar do" and the punch, and falls back to captain-triggered
("Chotu, spicy mein kya accha hai?") outside that window.

This matters because today the wake gate **is** the cost boundary: only wake-gated utterances
reach STT (`UtteranceFlow`). Step 2 of the scene removes that boundary by design — the guest
asked the captain, not Chotu, and said no wake word. Scoping it to the minutes a captain is
actually at a table keeps the scene intact at roughly a tenth of all-shift cost, and the
boundary is one the captain already declares out loud, so nothing new has to be learned.

Consequences to honour: S0's "guest audio is transcribe-and-discard, never stored" still holds
and must stay true; the window needs a hard timeout so a captain who walks away without punching
does not leave a mic open; and a table-side notice is needed under DPDP.

**Decision 2 — recipe method content.** Still open. `Recipe` carries a BOM only.

**Decision 3 — Chotu acknowledges every line, conversationally.** Not silent-until-punch. Every
accepted line gets a short spoken confirmation in the captain's ear:

> "Paneer tikka punch kar diya hai, aage bolo."

The register is a **walkie-talkie with a colleague**, not a terminal reading back a form. Stated
plainly by the user: *"it should not feel robotic, it should feel conversational — I am walking,
talking to some person sitting out there somewhere."* That rules out one fixed template repeated
two hundred times a shift.

Three things follow, and they are design constraints, not polish:

- **Compose the ack from two clips, not one string.** A dynamic item-name clip plus a bundled
  device clip for the tail ("aage bolo" / "aur?" / "theek hai, bolo"). `Player` already queues
  clips strictly in order, so rotating the tail costs nothing and gives the variation that stops
  it sounding mechanical. Building the whole sentence dynamically instead would multiply the
  cache by the number of tail variants for no benefit.
- **Pre-render the menu.** The ack names a dish, so it is dynamic TTS — but a restaurant has a
  finite menu. Render every item's ack clip once when a store is switched on, and even the first
  "paneer tikka punch kar diya" is instant rather than a round trip mid-conversation. Latency is
  what makes this feel conversational or not.
- **The TTS cache must be persisted.** `synthesizeCached` is an in-memory LRU keyed by exact
  text, capped at 500 entries, and it is per-process — so under PM2 cluster each worker holds its
  own, and every restart is cold. That is fine for two lines per ticket and wrong for an ack on
  every line. Pre-rendered clips belong on disk or in object storage.

### The add-vs-punch collision (found 2026-10-08, live today)

The user's own example sentence exposed a real defect. `phraseInTokens` matches a grammar phrase
as a contiguous run **anywhere** in the utterance, and the fixed-command pass runs before the
`add_item` fallback. Several of `punch`'s phrases are also the natural way to ask for an item.
Measured against the shipped grammar:

| utterance | intent today | intended |
|---|---|---|
| `paneer tikka punch kar do` | `punch` | add paneer tikka |
| `table number char pe paneer tikka punch kar do` | `punch` | add paneer tikka |
| `do manchurian punch kar do` | `punch` | add 2 manchurian |
| `paneer tikka laga do` | `punch` | add paneer tikka |
| `char naan daal do` | `punch` | add 4 naan |
| `paneer tikka add karo` | `add_item` | add paneer tikka |
| `punch kar do` | `punch` | punch |

So four natural phrasings commit the order instead of adding the dish. It is not silent
corruption — `QsrPosPage.jsx` arms a confirmation first ("N items, punch kar doon?"), or says
"Cart khaali hai" on an empty cart — but the dish is dropped and the captain is answered with a
question about something they did not ask for. That is exactly the robotic failure Decision 3
exists to prevent, and it is reachable on Fast POS today.

**The rule to apply:** a commit phrase counts only when it is the *entire* utterance (after
fillers are stripped). With an item phrase present, the intent is add. `PUNCH_HOMOPHONES` already
takes exactly this whole-utterance approach for mis-hearings of "punch", so the fix is to extend
that discipline to the real phrases rather than invent a new mechanism. Needs a test per row of
the table above.

## Build order

Each slice is independently useful and flag-gated off. Numbers 1 and 2 are prerequisites for
everything after them.

1. **Role as the surface** + the `voice:speaking` wire at both ends. Small, and 2 protects
   everything built after it.
2. **Server-side order draft**, with `open_table` → add/qty/remove/note → per-line
   conversational ack → `punch`, all working with the phone locked. This is the slice that proves
   "from the pocket". Includes the add-vs-punch fix above, the composed two-clip ack, and the
   menu pre-render.
3. **Bill and settle by voice**, behind the strict gate with a confirm.
4. **Chotu dictates the ticket** (`new_ticket`) with course sequencing, and a per-chef queue so
   "after your current dish" is real.
5. **Rich kitchen replies**: per-dish `OpenQuestion`, partial completion, delay with minutes,
   `delay_notice` to the captain.
6. **Waste by voice** through `stockMutator`.
7. **Guest-assist menu answers**, window-scoped per Decision 1.
8. **Chef recipe Q&A**, blocked on Decision 2 (content).

Then inventory, then the owner/manager brain layer — both already have orchestrators to build on
(`cart_upsell.py`, `floor_signals.py`, and the ~22 brain endpoints).

## What is already proven, and what is not

Proven once on real hardware (2026-09-22): punch → question to the right chef → spoken answer
without a wake word → order marked ready. That is the spine, and it holds.

Not proven on any device: the named asks, the token refresh that stops Chotu going deaf mid
shift, output routing, the ready notice, and the shared phone. All unit-tested only.

Not started: everything in the "needs building" column above, plus the two standing blockers
from S0 that no amount of this work removes — **no wake-word training data exists** (the corpus
is empty, so false-wake rate at a counter is unknown), and there is **no signed release build or
distribution path** for the app.
