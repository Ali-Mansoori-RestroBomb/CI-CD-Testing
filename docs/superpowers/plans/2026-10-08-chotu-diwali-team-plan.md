# Chotu — Diwali team plan (3 people, 30 days)

Launch: **Saturday 7 November 2026** · Written 8 October 2026 · Branch: `voice-engine`

Read with: `docs/superpowers/specs/2026-10-07-chotu-operating-model-design.md` (the vision and
the conflicts), `docs/superpowers/specs/2026-08-12-chotu-person-centric-voice-spine-design.md`
(S0, the spine that exists), and `docs/superpowers/plans/2026-10-08-chotu-diwali-launch.md`
(the single-threaded version of this plan — this document supersedes its week plan, not its
gates).

---

## 1. How to read this in two minutes

Three tracks, one per person, each able to work a full day without waiting on the other two.

| Track | Name | Owns | Needs hardware? |
|---|---|---|---|
| **P** | Pocket | The Android app, wake word, headsets, release, the real shift | Yes — all of it |
| **F** | Floor | The captain's side on the server: draft, ack, punch, guest-assist, billing | No |
| **K** | Kitchen | The chef's side on the server: queue, routing, dictation, replies, waste | No |

**Launch is Track P.** F and K add breadth; P decides whether there is a launch at all.

Everything F and K build lands **behind its own flag, off everywhere**. Whatever is proven by
2 November gets switched on for the watched shift as upside. Nothing in F or K is allowed to
become a launch gate.

---

## 2. What three people actually buys — stated honestly

More hands widen the product. They do not shorten the critical path, because the critical path
is physically serial and has one of each thing in it:

```
real wake-word recordings -> retrain -> one set of headsets -> one Android build
  -> one background audio path -> one store -> one captain -> one watched shift
```

A second person cannot record the same voices twice, cannot test on the same earpiece at the
same time, and cannot run a second real shift at Sip & Kush. So:

- **The launch deliverable does not change** from the single-threaded plan. It is still: a
  captain takes a dine-in order by voice with the phone in their pocket, Chotu confirms each
  line conversationally, punch sends it, Chotu asks the right chef, the chef says "ho gaya",
  the captain hears it.
- **What changes is how much is ready behind it.** With F and K running in parallel, five of
  the six things cut from the Diwali scope become buildable inside the month — guest-assist,
  chef dictation and sequencing, rich kitchen replies with waste, bill by voice, and recipe
  Q&A **as code**. They become *available*, not *launched*.
- **One cut stays cut for a reason three people cannot fix.** Recipe Q&A needs recipe method
  text that does not exist anywhere in the schema or the data. `Recipe` holds a bill of
  materials and nothing else — no method, no steps, no instructions field. Three developers do
  not produce that content; one person sitting with the head chef for a day does. Track K can
  build the field and the intent in half a day and it will answer "pata nahi" until someone
  fills it.

---

## 3. The three tracks, and who should own which

**Track P — Pocket.** Give this to whoever is strongest on Android and most willing to sit in a
kitchen with a laptop. It is the highest-risk, least-parallel, most physical work in the
project, and it is the one track where being a week late means there is no launch.

**Track F — Floor.** Give this to whoever is strongest on the Node server and the POS order
path. It is the biggest single body of work (the order draft has to move server-side) and it
touches `order.controller.js`, which is the most dangerous file in the repo to get wrong.

**Track K — Kitchen.** Give this to whoever can be trusted with a state machine and tests. It
is the most self-contained track: a work queue, a router, and a dialog, all testable from node
with no device and no API key.

Owners:

- Track P: `________________`
- Track F: `________________`
- Track K: `________________`

---

## 4. Day one, all three together: freeze the contracts

Nothing else starts until these five are written down and agreed, because every one of them is
a place where two tracks would otherwise each build half of something incompatible. Budget the
first morning. Write the agreed version into this file as an appendix.

**C1 — The device is dumb. The server decides everything.**
The phone captures audio, sends the utterance, and plays what comes back. It does not hold a
cart, does not resolve intents, does not apply actions. This is the single most important
decision in the plan: it is what makes the pocket case possible at all (the WebView cart dies
the moment the screen locks), and it is what lets F and K work without ever touching the app.
Contract: the device sends `{ deviceId, audio|transcript }` and receives `{ speak: [...] }`.
That is the whole interface.

**C2 — The whisper envelope, and the device-line deadline.**
Whispers stay exactly as they are today: `whisper({ staffId, lineId, params, priority, mode })`
against the registry in `server/src/services/voice/lines.js`. Two rules:
- New `lineId`s are **namespaced by track**: `floor_*` for F, `kitchen_*` for K. Appends only;
  nobody edits another track's block.
- A line with `mode: 'device'` is pre-rendered once and **bundled into the APK**. That means
  **every device-mode line either track will ever need must be named by end of week 1**, or it
  misses the recording session and cannot ship in the launch build. This is a hard calendar
  dependency and it is easy to miss. Dynamic lines (`mode: 'tts'`) can be added any time.

**C3 — Role is the surface.**
Nothing in the voice path reads `req.user.role` today; `surface` is hardcoded per endpoint, so
a chef on the app gets the captain's grammar. Track F lands the map in week 1 and both other
tracks depend on it: `owner | manager | supervisor | captain | cashier -> floor`,
`kitchen -> kitchen`. Agreed once, read everywhere.

**C4 — `onOrderPunched` keeps its signature.**
Track F owns the punch path up to and including the call. Track K owns everything after it.
Track F does not change what it passes; Track K does not reach back past it.

**C5 — One flag per slice, every one default false.**
Four new flags on `Restaurant.flags`, beside the four `posVoice*` flags already there
(`posVoiceSpine`, `posVoiceWakeWord`, `posVoiceBiometric`, `posVoiceRequireEnrollment`):

| Flag | Track | Covers |
|---|---|---|
| `posVoiceServerDraft` | F | The server-side order draft and the conversational ack |
| `posVoiceGuestAssist` | F | Window-scoped guest listening |
| `posVoiceBilling` | F | Bill and settle by voice |
| `posVoiceKitchenQueue` | K | Per-chef queue, dictation, sequencing, rich replies, waste |

Sip & Kush on `restrobomb_test` only. Nothing is turned on anywhere else, at any point, by
anyone, without an explicit OK.

---

## 5. Track P — Pocket

The launch. Slices in order; the order is not negotiable, because each one de-risks the next.

**P1 · Headset-button trigger · 1 day · week 1 · the insurance policy.**
S0 claims the headset button "stays wired to the same code path as a no-build fallback". It is
not built — there is no `MediaSession`, no media-button receiver, no `KEYCODE_HEADSETHOOK`
handling anywhere in the app or the manifest. Build it first. It takes the wake-word retrain
off the critical path: a captain presses the button on the earpiece cable instead of saying
"Suno Chotu". Against a fixed date this is the highest-value day of work available.
*Done when:* a button press on the earpiece opens a capture window with the screen locked and
the app in the background, and Chotu answers.

**P2 · Wake-word recording session + retrain · runs all month, starts day one.**
There is **no real corpus**: no `tools/wakeword/data` directory exists at all. The shipped
`suno_chotu.onnx` was trained entirely on two synthetic Piper voices, and `metrics.md` says so
itself in a header that begins "SUPERSEDED — do not tune from the table below" and ends by
calling its own perfect scores "an overfitting/leakage signal, not a success metric". The real
false-wake rate is unknown and unknowable until this session happens.
Needs: three or more speakers saying "Suno Chotu" **through the actual earpiece**; hard
negatives (ordinary kitchen and counter talk, "sunno" alone, "chotu" alone, staff names);
ambience from both the kitchen and the street side; then a retrain with the band-limit
augmentation (`gen_data.band_limit`) and a regenerated `metrics.md` with **an entire speaker
held out**. Expect two rounds. That is why it starts on day one and not in week 3.
*Done when:* `metrics.md` reports a threshold measured on real held-out speakers, not synthetic.

**P3 · Hardware bought and verified · week 1.**
Boom-arm single-ear headsets, one per person plus spares, and a phone per person. Each unit
checked individually for mSBC wideband versus CVSD narrowband by recording through SCO and
looking at where the energy stops. **The listing cannot be trusted — visually identical units
differ.** Enrolment must then happen over the same headset, because verification fails on
channel mismatch. *If the headsets are not already ordered, this is the biggest calendar risk
in the plan and it gates weeks 3 and 4.*

**P4 · Release signing and distribution · week 1 · do not leave this to the last week.**
There is no `keystore.properties`, no signed release build, and `versionName` is still
`"0.1.0"`. Create the keystore, produce a signed release, and add a `/chotu/version` endpoint
mirroring `/print-agent/version` so the app can be updated on a staff phone without a cable.
Without this there is no way to get the app onto a phone at all.

**P5 · Device-test the untested half · week 1.**
Everything built since 22 September that has never run on hardware: named asks, the socket
token refresh (without which Chotu goes deaf about fifteen minutes into a shift), the band
probe, output routing, the ready notice, the shared phone. Expect this to find bugs — every
device session so far has.

**P6 · Native capture against C1 · week 2.**
Wire the native audio path to the server draft endpoint Track F lands. Delete the dead
`applyAction` branch that claims adds and punches are "already applied by the web POS itself" —
it is false for natively captured audio. The `onResume`/`onPause` gate in `WebAppActivity`
stays as it is for navigation; it just stops mattering, because nothing load-bearing routes
through the WebView any more.
*Done when:* an order is taken start to punch with the screen locked the whole time.

**P7 · Measure, in the real kitchen · week 3.**
Wake rate at the pass and at the counter against gate 1. Voiceprint threshold calibrated from
real voices — it is a guessed 0.70 with a 0.05 margin today and has never been measured.
Battery across a full shift with SCO held open.

**P8 · The watched shift · week 4.**
One captain, one or two chefs, one service, someone watching the whole time, fixing only.

---

## 6. Track F — Floor

**F1 · Role becomes the surface · week 1 · C3 · unblocks K.** Small, and everything downstream
assumes it.

**F2 · The `voice:speaking` wire, both ends · week 1 · half a day.**
`whisper.service.js` has a complete deferral rule — `speakingUntil`, `isSpeaking`,
`markSpeaking`, a `deferred` queue — and **nothing calls it**. The Android half is already
finished and emits `voice:speaking`; no server listener exists and nothing in `client/src` calls
`setSpeaking`. Connect both ends. This is the eighth time this project has produced correct code
that nothing calls; it is worth half a day to stop the pattern, and it protects every whisper
that follows by stopping two lines overlapping in one ear.

**F3 · The server-side order draft · week 2 · the biggest slice in the plan · `posVoiceServerDraft`.**
`open_table` -> add / set quantity / remove / note -> per-line conversational ack -> read-back
-> `punch`, all server-side, all working with the screen locked. This is what makes the pocket
real, and it also buys restart survival and the captain-to-cashier handoff for free.
*Done when:* "table number char chalu kar do", "paneer tikka", "char naan", "punch kar do" from
a locked phone produces one correct order and one spoken acknowledgement per line.

**F4 · The add-vs-punch fix · week 2 · a test per row · do not skip this one.**
A live defect, found from the user's own sentence and verified by running `matchCommand`:
`phraseInTokens` matches a contiguous run **anywhere** in the token list, and the fixed-command
pass runs **before** the `add_item` fallback. So:

| Utterance | Matches today | Should match |
|---|---|---|
| `paneer tikka punch kar do` | `punch` | add paneer tikka, then punch |
| `table number char pe paneer tikka punch kar do` | `punch` | open table 4, add, punch |
| `do manchurian punch kar do` | `punch` | add 2 manchurian, then punch |
| `paneer tikka laga do` | `punch` | add paneer tikka |
| `char naan daal do` | `punch` | add 4 naan |
| `paneer tikka add karo` | `add_item` | unchanged |
| `punch kar do` | `punch` | unchanged |

The dish is silently dropped. It is not silent corruption only because `QsrPosPage` arms a
confirm first. Fix: a commit phrase counts only when it is the **entire** utterance — the
discipline `PUNCH_HOMOPHONES` already follows. One test per row above.

**F5 · Conversational ack, built to last · week 2 · `posVoiceServerDraft`.**
Compose each ack from two clips — a dynamic item name plus a bundled tail — so rotating the
phrasing costs nothing. Pre-render the finite menu at store-enable time so the first use is
instant. Persist the TTS cache: today's is a 500-entry in-memory LRU keyed by exact text, per
process, cold after every restart.

**F6 · Guest-assist, window-scoped · week 3 · `posVoiceGuestAssist` · upside, not launch.**
Listening opens at "table chalu kar do" and closes at the punch — the decision already taken,
and the reason it is affordable. Guest audio is transcribe-and-discard, never stored; the DPDP
notice at the table is a product question, not a code one, and it must be answered before this
flag is ever turned on in a real service.

**F7 · Bill by voice · week 3 · `posVoiceBilling` · upside, not launch.**
The grammar already exists (settle with method and table, print, query total). Keep it behind
an explicit spoken confirm, and do not point it at a real till until the voiceprint threshold
from P7 is a measured number. It is a money action.

---

## 7. Track K — Kitchen

The most self-contained track. All of it is testable from node with `createMockVoiceProvider`,
no device and no API key.

**K1 · Per-chef work queue · week 1-2 · `posVoiceKitchenQueue` · the thing that does not exist.**
Today `pickChef` walks the station's chefs and takes the first whose session is `free`, falling
back to the head chef. There is no notion of what a chef is already cooking, so there is nothing
to arrange around. Build the queue: per chef, ordered, with what is in progress and what is
waiting. Everything else in this track is a reader of it.

**K2 · Load-aware arranging · week 2 · `posVoiceKitchenQueue`.**
The vision line is "aapka jo order chal raha hai uske baad ye char tandoor naan" — a dish placed
*after* current work, not instead of it. Needs K1 plus the existing `courseOrder` on order items
and in `waveProgress`, which is already there and already snapshotted, so sequencing has
somewhere to land.

**K3 · Dictated tickets · week 2-3 · `posVoiceKitchenQueue`.**
Chotu reads the ticket to the chef instead of the chef reading a screen. Six `lineId`s exist in
`lines.js` and are emitted by nothing (`new_ticket`, `delay_notice`, `ask_ack_start`, `ack_ok`,
`ack_not_understood`) — start there. Note the C2 deadline: any of these that should be
`mode: 'device'` must be named in week 1 to make the recording session.

**K4 · Rich replies · week 3 · `posVoiceKitchenQueue`.**
"manchurian done, paneer chili thoda over cooked ho gaya tha to maine wapas banaya hai aur 10
minute lagegi" is one sentence carrying three facts: one dish done, one remade, one new ETA.
Needs an `OpenQuestion` per dish rather than per ticket, plus an extraction step. **Keep the
binary "ho gaya" path working the whole time** — it is what the launch depends on, and it must
not regress while this is built beside it.

**K5 · Waste by voice · week 3 · `posVoiceKitchenQueue`.**
The remade paneer chili is a waste entry. It **must** go through `updateIngredientStock` in
`stockMutator.service.js`. Any other write to `Ingredient.currentStock` breaks menu
availability, `StockLog`, aggregator sync and the brain forecast loop. This rule is not
negotiable and there is no exception for voice.

**K6 · Ready notice: fix the priority · week 1 · ten minutes.**
`readyNotice.js` sends `priority: 'routine'`; S0 specifies `urgent`. Routine whispers are
deferrable, so "table 4 ready" can queue behind chatter — which is the one thing S0 says must
never happen. Change it, and add the test.

**K7 · Recipe Q&A · week 4 or after · `posVoiceKitchenQueue` · code only.**
Add a method field to `Recipe` and the intent to ask for it. Half a day. It answers "pata nahi"
until someone sits with the head chef and fills it in — see section 2.

---

## 8. Week by week, all three tracks

### Week 1 · 8–14 Oct — de-risk, and name every device line
| P | F | K |
|---|---|---|
| Contract morning · P1 headset button · P2 recording session + first retrain · P3 hardware ordered and verified · P4 release signing + `/chotu/version` · P5 device-test the untested half | Contract morning · F1 role as surface · F2 the speaking wire both ends · start F3 | Contract morning · K6 ready-notice priority · K1 per-chef queue |

**Week 1 has one hard deadline that is not a slice:** every `mode: 'device'` line any track will
need, named and handed to P before the recording session. Lines named after it cannot be in the
launch build.

### Week 2 · 15–21 Oct — the pocket, proven
| P | F | K |
|---|---|---|
| P6 native capture against the draft · wake retrain round two if round one missed | F3 server draft finished · F4 add-vs-punch with tests · F5 two-clip ack, pre-render, persisted cache | K1 finished · K2 load-aware arranging · start K3 |

**End of week 2 — joint checkpoint, all three:** an order taken from a locked phone, punched,
and landing on the right chef's queue. If this slips, F6, F7, K4, K5 and K7 all drop and
everyone converges on the spine. Say so out loud on the 21st.

### Week 3 · 22–28 Oct — hold it together, then widen
| P | F | K |
|---|---|---|
| P7 measure: wake in the real kitchen, voiceprint calibration, battery over a shift | F6 guest-assist (flag off) · F7 bill by voice (flag off) | K3 finished · K4 rich replies · K5 waste through the mutator |

### Week 4 · 29 Oct–4 Nov — one real shift
| P | F | K |
|---|---|---|
| P8 the watched shift. Fixing only. | On call for what the shift finds. No new slices. | On call for what the shift finds. K7 if genuinely idle. |

Whatever from F6, F7, K4 and K5 is proven by 2 November may be switched on **for that shift
only, at Sip & Kush only**. Anything not proven stays off and ships dark.

### 5–6 Nov — go/no-go, then freeze
No new work from anyone. Either it passes the gates or the scope drops to what does.

---

## 9. How three people stay out of each other's way

**Branches.** Each track works on its own branch off `voice-engine`: `voice-engine/pocket`,
`voice-engine/floor`, `voice-engine/kitchen`. Merge **into `voice-engine` at least daily** — a
three-way merge of the voice path after a week of divergence will cost more than the week
saved. Nothing goes to `origin/main` without an explicit per-time OK; pushing your own branch
is free and expected.

**File ownership.** These files are shared and will conflict. One owner each; everyone else
appends to their own block and pings the owner before touching anything else:

| File | Owner | Rule |
|---|---|---|
| `services/voice/commandGrammar.js` | F (floor phrases), K (kitchen phrases) | Append to your own surface's array. Never reorder the other's. |
| `services/voice/lines.js` | append-only, all three | Namespace by track: `floor_*`, `kitchen_*`. One block each. |
| `services/voice/whisper.service.js` | P | It is the device contract. |
| `services/voice/dialog/dialogMachine.js` | K | |
| `controllers/order.controller.js` | F | The punch path. The most dangerous file here. |
| `chotu-android/**` | P | Nobody else, all month. |

**Tests are part of the slice, not after it.** A slice without tests is not done. F4 in
particular is seven named rows and seven tests.

**One daily standup, fifteen minutes, three questions:** what merged yesterday, what is blocked
on another track, and has any device-mode line been invented since the recording session.

---

## 10. Rules nobody may break

- **Test only on Sip & Kush, and only on `restrobomb_test`.** No exceptions, no "just to check".
- **Never write to production without explicit permission.**
- **Every new feature flag-gated off everywhere.** Sip & Kush first, alone.
- **No push to `origin/main` without an OK each time.** Your own branch, freely.
- **No emoji anywhere in the UI — inline `<svg>` only.**
- **`Ingredient.currentStock` moves only through `stockMutator.service.js`.** See K5.
- **Guest audio is transcribed and discarded, never stored.** Voiceprints are biometric data
  under the DPDP Act and stay on the device.

---

## 11. Go/no-go gates — unchanged, and they are Track P's

Measured, not judged. Three people does not soften any of these.

1. **Wake:** ≤2 false wakes per hour and ≤10% missed, in the real kitchen. *If this fails,
   launch on the headset button.* That is what makes it a gate and not a wall.
2. **Chotu stays alive for a full shift** — no going deaf, no silent socket death.
3. **An order taken entirely from the pocket**, screen never unlocked, start to punch.
4. **No wrong write.** Not one order marked ready that was not, not one dish punched that was
   not asked for. **This is the one gate with no fallback.**
5. **The captain still wants the earpiece in at the end of the shift.** Ask them.

## 12. The risk, stated once

Diwali week is peak trade — the week a restaurant can least afford a captain fighting an
earpiece, and the week any defect costs most. Two mitigations, planned rather than hoped for:
the first real shift runs in **week 4, not on launch day**, and the headset button means the
launch does not depend on the wake word being good enough. If the week-4 shift goes badly, the
right call is to show Chotu at Diwali and begin real use the week after.

## 13. Needed from the user, in order of urgency

1. **Are the headsets and phones ordered?** Gates P3, and through it weeks 3 and 4. Cannot be
   compressed.
2. **Track owners** — names against P, F and K in section 3.
3. **Who records the wake word, and when** — three or more voices at Sip & Kush, this week.
4. **Which captain and which chefs** run the week-4 shift.
5. **The DPDP notice at the table** — needed before F6 is ever switched on in a real service,
   not before it is built.
6. **Recipe method content** — one day with the head chef. Blocks K7 only, and K7 is already
   last.

## 14. After Diwali, in the user's own build order

Operation first (what this plan does), then inventory by voice, then the brain layer — Chotu as
the central brain. The owner side (sales, best and worst sellers, menu changes, which offers to
run, new-branch viability) and the manager side (which table is freeing, the waitlist) come
after inventory, as asked.
