# Chotu — Diwali launch plan

Target: **Saturday 7 November 2026** (30 days from 8 October) · Branch: `voice-engine`
Spec: `docs/superpowers/specs/2026-10-07-chotu-operating-model-design.md`

## What "launch" means here

One store — **Sip & Kush** — one captain, one or two chefs, flags on nowhere else. A watched
first shift, not a product release. Everything stays behind `flags.posVoiceSpine` and the
`posVoice` plan feature, both off everywhere else, exactly as today.

### The Diwali deliverable, stated so it can be judged

> At Sip & Kush, a captain takes a dine-in order by voice **with the phone in their pocket**.
> Chotu confirms each line conversationally. The captain says punch, the order goes to the
> kitchen, Chotu asks the right chef when the dish should be ready, the chef answers "ho gaya",
> and the captain hears that the order is ready.

That is the spine of the vision — steps 1, 4, 5 (chef selection), 6 (binary answer) and 8 of the
captain scene. It is demonstrable, it is useful on its own, and it is honestly reachable in 30
days.

### Explicitly NOT in the Diwali scope

Cut deliberately, each for a stated reason — not forgotten:

- **Guest-assist listening** (Chotu hearing what the guest asks the captain). New cost model, a
  DPDP notice at the table, and the hardest acoustics in the whole vision. This is the first
  thing to build *after* launch, not before.
- **Chotu dictating tickets to chefs, and course sequencing.** Needs a per-chef work queue that
  does not exist (S3).
- **Rich kitchen replies** — partial completion, "10 minute lagegi", waste logging. Needs
  `OpenQuestion` per dish plus an LLM extraction step. Keep the binary "ho gaya" that works.
- **Bill and settle by voice.** A money action; it needs the biometric gate, and the voiceprint
  threshold is uncalibrated.
- **Chef recipe Q&A.** Blocked on content that does not exist (`Recipe` is a BOM only).
- **Owner and manager layers.** Later by the user's own build order.

## The honest risk, stated once

Diwali week is peak trade. It is the week a restaurant can least afford a captain fighting with
an earpiece, and the week any defect costs the most. Two mitigations are planned rather than
hoped for: the first real shift runs in **week 4, not on launch day**, and the headset-button
trigger (below) means the launch does not depend on the wake word being good enough. If the
week-4 shift goes badly, the right call is to show Chotu at Diwali and start real use the week
after.

## Start with these three, today — they have the longest leads

Everything else can be compressed. These cannot.

**1. Wake-word recording session at Sip & Kush.** `tools/wakeword/data` is **empty**. There is no
real training data at all, so the false-wake rate is unknown and unknowable until this runs. It
needs: at least three speakers saying "Suno Chotu" **through the actual earpiece**, hard
negatives (ordinary kitchen and counter talk, "sunno", "chotu" alone, names), and ambience from
both the kitchen and the street side. Then retrain with the band-limit augmentation and
regenerate `metrics.md`. This may need two rounds, which is exactly why it starts on day one.

**2. Hardware, bought and verified.** Boom-arm single-ear headsets, one per person plus spares,
and a phone per person. Each unit must be checked for mSBC wideband versus CVSD narrowband by
recording through SCO and looking at where the energy stops — **the listing cannot be trusted,
visually identical units differ**. Enrolment must then happen over the same headset. If the
headsets are not already ordered, this is the biggest calendar risk in the plan.

**3. The headset-button trigger — the insurance policy.** S0 claims the headset button "stays
wired to the same code path as a no-build fallback". It is **not built**: there is no
`MediaSession`, no media-button receiver, no `KEYCODE_HEADSETHOOK` handling anywhere in the app.
Building it is roughly a day, and it takes the wake-word retrain off the critical path — a
captain presses the button on the earpiece cable instead of saying "Suno Chotu". For a fixed
launch date this is the highest-value day of work available, so it goes first.

## Week by week

### Week 1 · 8–14 Oct — de-risk, and start what has a lead time
- Wake-word recording session + first retrain (track runs all month).
- Hardware ordered; mSBC/CVSD verified on the units that arrive.
- **Headset-button trigger** built and tested on device.
- **Release signing + distribution**: create `keystore.properties`, a signed release build, and
  a `/chotu/version` endpoint mirroring `/print-agent/version`. Not left to the last week —
  without it there is no way to get the app onto a staff phone or update it.
- **Slice 1**: role becomes the surface; the `voice:speaking` listener on the server and the
  `setSpeaking` call from the web. Small, and the second one protects everything after it.
- **Device-test the untested half** that has never run on hardware: named asks, the socket-token
  refresh (without which Chotu goes deaf ~15 min into a shift), output routing, the ready notice.
  Expect this to find bugs — every device session so far has.

### Week 2 · 15–21 Oct — the slice that proves the pocket
- **Server-side order draft**: `open_table` → add / quantity / remove / note → per-line
  conversational ack → read-back → `punch`, all working with the screen locked.
- **The add-vs-punch fix** with a test per row of the collision table in the spec.
- **Two-clip composed ack** plus **menu pre-render** at store-enable time, and a persisted TTS
  cache (the current one is a 500-entry in-memory LRU, per process, cold after restart).
- Wake retrain round two if round one misses the gate.

### Week 3 · 22–28 Oct — make it hold together
- Full loop on device, from the pocket: order taken → punched → chef asked → captain told.
- Wake measurement in the real kitchen and at the counter, against the gate below.
- Voiceprint threshold calibrated from real voices (currently a guessed 0.70 / 0.05 margin).
- Battery across a full shift with SCO open.

### Week 4 · 29 Oct–4 Nov — one real shift, watched
- One captain, one or two chefs, one service, someone watching the whole time.
- Fix what it finds. This week is for fixing, not for building.

### 5–6 Nov — go/no-go, then freeze
No new work. Either it passes the gates or the scope drops to what does.

## Go/no-go gates

Measured, not judged:

1. **Wake:** ≤2 false wakes per hour and ≤10% missed, in the real kitchen. *If this fails, launch
   on the headset button* — that is what makes it a gate rather than a wall.
2. **Chotu stays alive for a full shift** — no going deaf, no silent socket death.
3. **An order taken entirely from the pocket**, screen never unlocked, start to punch.
4. **No wrong write.** Not one order marked ready that was not, not one dish punched that was not
   asked for. This is the one gate with no fallback.
5. **The captain still wants the earpiece in at the end of the shift.** Ask them.

## What is needed from the user

- **Are the headsets and phones ordered?** This gates weeks 3 and 4 and cannot be compressed.
- **Who records the wake word**, and when — three or more voices at Sip & Kush, this week.
- **Which captain and which chefs** run the week-4 shift.
- **Recipe method content**: still open, but it only blocks a post-launch slice.

## After Diwali, in order

Guest-assist listening (window-scoped) → chef ticket dictation with course sequencing → rich
kitchen replies and waste by voice → bill by voice → recipe Q&A → inventory → the owner and
manager layers.
