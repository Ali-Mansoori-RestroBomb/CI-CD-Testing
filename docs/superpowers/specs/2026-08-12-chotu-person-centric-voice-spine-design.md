# Chotu S0 — the person-centric voice spine

Date: 2026-08-12
Status: design approved, plan pending
Branch context: `voice-engine` (merge of `sling-kds-voice` into `origin/main`)

## Why this exists

Everything built so far treats voice as a property of a **screen**. There is a mic on the
Fast POS page, a mic on the KDS page, a mic in the owner header. Chotu only ever speaks back
through the device you spoke into, and only ever after you speak first.

The product we actually want is different. Every staff member wears an earpiece connected to
their own phone. Chotu addresses **individuals** — he whispers to Ramesh at the tandoor, tells
the captain his naan is running five minutes late, and answers the captain when asked where
table 4's order has got to. He also **speaks first**, and then waits for an answer.

That is not a feature on top of the current build. It is a new spine underneath it. This spec
covers that spine, and nothing else.

## Goals

- One person = one addressable voice session, on their own phone, reachable by name.
- Chotu can initiate a conversation with a specific person and manage the open question.
- Chotu can answer questions about operational state ("kitna time lagega") in the ear.
- A voice action that **writes** is as trustworthy as a screen tap, or it does not happen.
- The design works for a chef with wet hands in a 90 dB kitchen, not only a captain at a terminal.

## Non-goals (each is its own later spec)

- Full station→chef rostering and load-aware routing (**S3**).
- Menu Q&A and guest-assist ear-whisper (**S2**, extends the existing P5/P6 addendum).
- Inventory by voice, and the multi-vendor supplier schema it needs (**S4**).
- The Kotlin Android app (**separate spec, parallel track** — see "Client shell").
- **Layer 3 in-session speaker lock** (`ACCEPT_HI` / `REJECT_LO` hysteresis, continuity window,
  drop-on-ambiguous) — fully designed in the 2026-07-18 spec, still P2 there, deliberately not
  pulled into S0. With own-phone/own-login the 1-to-1 verify already covers most of what the
  lock was protecting against; the lock earns its complexity on a shared mic, which is now the
  less common case.
- **Dropping the 22s open window for floor commands** — that addressing change is P2 in the
  2026-07-18 spec and stays there. S0 only adds the reply window described below, which is
  additive and does not touch existing floor behaviour.

### Decomposition map

The vision splits into five sub-projects. This spec is S0.

| | Sub-project | State |
|---|---|---|
| **S0** | Person-centric voice spine — *this spec* | new |
| **S1** | Captain order-taking by voice | ~80% built (B.1/B.2); needs the addressing change |
| **S2** | Guest-assist ear-whisper + menu Q&A | spec'd (P5/P6 addendum), not built |
| **S3** | Kitchen chef loop — rostering, routing, conversational status | ETA groundwork exists; roster does not |
| **S4** | Inventory by voice — PO + goods receipt | needs multi-vendor schema first |

S2, S3 and S4 are all blocked on S0: none can work without knowing who spoke and being able
to speak back to one person.

## Decisions locked

| Decision | Choice | Why |
|---|---|---|
| Identity | Own phone, own login | Session answers *who*; voiceprint drops from 1-to-N identify to 1-to-1 verify. Unenrolled staff still work day one. |
| Client shell | Kotlin app hosting the existing React UI in a WebView; voice fully native | All screens day one, no port, one UI codebase. Native where it must be native. Convert screens to Compose later with no big-bang migration. |
| Mic activation | Always-on wake word | Chosen deliberately with the battery cost accepted. Headset button stays wired to the same code path as a no-build fallback. |
| Unanswered question | Ask, then up to 3 re-asks on widening gaps, then escalate to a human | Status is left explicitly *unknown*, never a false "ready". Gaps widen so the asks spread across the dish's remaining cook time instead of landing inside one minute; exact intervals are pinned in the plan, not here. |
| Availability | Voice self-declare + auto-derived busy | No screen taps in a hot kitchen. |
| Voice output | Hybrid: on-device for fixed templates + earcons, server TTS for dynamic lines | The kitchen loop multiplies whisper volume per dish; paying per "ready hai kya?" would dwarf today's entire bill. |

## Architecture

Four components. Only the fourth is genuinely new.

### 1. Staff voice session

When a staff member opens the app and connects their earpiece, their phone registers a
session and joins socket room `staff:${staffId}`. That room is the address Chotu whispers to.
Presence is the socket; declared status lives on the session. Everything downstream targets a
session, never a browser tab.

### 2. Identity in two layers

- **Login** answers *who owns this device*.
- **Voiceprint** answers *is this actually him* — a 1-to-1 verify against that one staff
  member's enrollment.

An unenrolled staff member still works (session identity carries them); enrolling adds the
imposter check that stops a customer standing near the captain from issuing commands.
Enrollment moves out of owner-only settings into **per-staff self-enroll on their own phone**,
reusing the existing on-device encoder — raw audio never leaves the handset, only the
non-reversible embedding.

### 3. Directed whisper

Server picks the line, renders it (on-device template or server TTS), emits to
`staff:${staffId}`, that phone plays it to the earpiece. The existing "one mouth" logic —
queueing, dedupe, own-echo guard — becomes **per-session** instead of per-tab.

Whispers carry a **priority**. Routine lines defer while that person's own mic hears them
speaking, so Chotu does not talk over a captain mid-sentence with a guest. Only urgent lines
(order ready, guest waiting) interrupt. Deferred lines queue rather than vanish.

### 4. Dialog manager (new)

A server-side record of every open question: who was asked, what about, what reply would
satisfy it, when to re-ask, how many asks remain, who to escalate to.

Its core is a **pure function**: `(state, event, now) → nextState + actions`. No sockets, no
audio, no clock of its own. This is what makes the whole policy unit-testable, and it follows
the pattern already working in `settleTurn`, `wakeGate` and `posVoiceLogic`.

The dialog manager knows nothing about kitchens. The kitchen is simply its first consumer.

## Solo and team — one spine, two behaviours

Chotu serves both a one-person counter and a full brigade. These are **not two
architectures**; solo is the zero-configuration state of the same spine, which is why it costs
almost nothing to support.

**What decides the mode:** whether any station has named chefs in `stations[].staffIds`. Assign
nobody and there is no one to route to, so Chotu behaves as a solo assistant. Assign chefs and
the team behaviours switch on. This is deliberately *derived* rather than a separate setting —
it is exactly the condition that matters, it cannot flip unexpectedly mid-service (it changes
only when an owner edits the roster), and it means solo needs no setup at all.

| | Solo (individual) | Team |
|---|---|---|
| Chotu is | *my* assistant | the restaurant's coordinator |
| Punching, stock, answers | yes | yes |
| Routes work to someone else | never — there is nobody | yes, to the free chef on the station |
| Unanswered question | **surfaced on screen** | escalated to a human's ear |
| Delay propagation | not applicable — one person knows already | whispered to the captain |
| Biometric | **critical** — see below | important, several people in range |

**The one thing solo genuinely needs.** With nobody to escalate to, an unanswered question
would end in `escalated` having emitted no action at all — Chotu would simply go quiet and the
operator would never learn the thread died. That is the worst possible outcome, and it is the
same failure the escalation rule exists to prevent. So when there is no `escalateTo`, the
machine emits a **`SURFACE`** action instead: the question is raised on screen rather than
whispered to a person who does not exist. Same guarantee — a dropped thread always reaches a
human — delivered through the only channel a solo operator has.

Everything else degenerates correctly on its own: the whisper service already addresses one
person, and the kitchen consumer already falls back when nobody is free.

### Why the biometric is CRITICAL for solo, not optional

It is tempting to reason that one person on their own phone barely needs a voiceprint. That is
wrong, and backwards for the market this serves.

The threat in a solo shop is not telling two staff apart — it is **strangers within earshot**.
Many single-owner shops trade from a roadside counter or a street corner: crowd chatter,
passersby, other shopkeepers, vehicle noise, horns. That environment has *far more* unknown
voices in range than an indoor kitchen does, where everyone present is on the payroll. So the
biometric is the only thing standing between a passing conversation and the till.

Consequences, all of them deliberate:

- **`requireEnrollment` fails closed.** Unenrolled with the flag set returns `ok: false` with
  reason `enrollment_required`, rather than the default permissive behaviour. A street-side solo
  store should run with this on, so the operator is pushed to enroll instead of silently
  operating unprotected. Enrollment belongs in that store's onboarding, not as an afterthought.
- **Bias the threshold toward rejecting.** The cost asymmetry is stark: a false reject costs one
  repeated sentence; a false accept lets a stranger punch or settle an order. `verifyOwner`
  returns a `reason` (`verified` / `not_owner` / `unenrolled` / `enrollment_required`) so the UI
  can say which happened rather than failing mutely.
- **Wake training needs street negatives.** The corpus currently has synthetic and indoor real
  negatives. Roadside ambience — traffic, horns, overlapping crowd speech — is a distinct
  category and must be recorded into `data/negatives_raw/` before any claim about false-wake
  rates at a street counter means anything. This sits alongside the kitchen negatives already
  outstanding.

**Where the value actually sits differs by mode.** For a solo counter the kitchen loop is
pointless — the person cooking is the person selling — and the wins are voice punching (already
live on Flash POS, which renders the same `OrderScreen` the voice work lives in) and stock
capture. For a team, the routing and delay propagation are the whole point.

## Addressing and gates

Carried forward from the 2026-07-18 addendum, now applied per person:

| | Writes (add, settle, mark ready) | Whispers only (answers, status) |
|---|---|---|
| Gate | **Strict:** wake + voiceprint + grammar | **Liberal:** listen freely |
| Rationale | Wrong = corrupt bill or a false "ready" | Worst case is an unneeded whisper |

Additional rule for status writes: **a chef can only change an order Chotu actually asked him
about.** Ambient "ho gaya" with no matching open question does nothing.

### The reply window

Carried forward from the 2026-07-18 addendum, and load-bearing for the kitchen loop: **when
Chotu himself just asked, the next utterance is taken as the answer without a wake word**, for a
bounded window. Making Ramesh say "suno chotu" to answer a question Chotu just put to him would
be absurd, and the addressee is unambiguous — Chotu asked a specific person a specific thing.

The window does **not** weaken the strict gate: voiceprint and grammar still apply to the reply,
and the reply must still match an open question addressed to that person. Only the wake
requirement is lifted, and only until the window closes. After it closes, answering late needs
the wake word like any other command.

The July addendum used ~8s for a floor conversation. The kitchen wants longer — a chef with his
hands in a tandoor does not answer in eight seconds — so the window is a per-question parameter
rather than a global constant, defaulting to 90s for kitchen questions.

## Data model

**Reused as-is:** `Order.status`, `settings.kitchen.stations[]`, `MenuItem.prepTime`,
`predictEta` / `prepStats` / `kdsPlan`, Recipe BOM, and the `waste` path through
`stockMutator` + `StockLog`.

**New:**

- `StaffVoiceSession` — `{ staffId, restaurantId, deviceId, status: free|busy|break|away, lastHeardAt, connectedAt }`
- `OpenQuestion` — `{ askedOf, about: { orderId, itemId }, expecting, asksRemaining, nextAskAt, escalateTo, state }`
- **Station→chef link.** Today `stations[]` carries only a `chefCount` **number**. Named staff
  per station is the single biggest schema gap between what exists and this vision. S0 adds the
  field; S3 owns the routing logic and UI on top of it.

**Correction to the 2026-07-18 spec.** That document specifies `Staff.voiceprint`. What actually
shipped is `Restaurant.voiceEnrollments[]` carrying a `staffId` — the implementation is the
source of truth and this spec follows it. Do not "fix" it back to the Staff model.

That spec also said enrollment should happen "in the staff's real conditions — their earphones,
some noise". The `channel` field added here is that instinct made explicit and enforceable.

## Voice output path

Fixed phrases ("ready hai kya?", "shuru karo", confirmations) and earcons play **from device
cache**: free, instant, and they survive a wifi drop. Server TTS is reserved for lines carrying
real content — item names, totals, delay messages.

**Those cached phrases are pre-rendered with Bulbul once and bundled — NOT synthesised by the
device's own TTS engine.** This carries forward the 2026-07-18 decision verbatim: the marginal
cost is ₹0 either way, but system TTS is a different, more robotic voice on exactly the lines
staff hear most, and "no quality regression" is a first-class requirement. Same voice
everywhere, at no running cost.

**Provider seam.** `providers/piper.js` is already a complete self-hosted TTS provider but is
never selected — `tts.instance.js` hardcodes Sarvam. S0 makes the provider selectable, which is
what lets a self-hosted voice replace Bulbul later by config alone.

**On voice cloning.** The path is deliberately left open, but note: the data this system
accumulates is staff *input* speech from many speakers plus Bulbul's *output*. Training on
Bulbul output is distilling Sarvam's model and is not a sound basis for a plan. A Piper voice
needs the opposite — a few hours of **one consented speaker**, recorded clean, reading varied
Hinglish. That is a deliberate recording session, not a by-product. It blocks nothing.

## Worked flows

**Kitchen (Chotu speaks first).** Naan punched → KOT routes to tandoor (existing
`kotStationRouting`) → Chotu picks the tandoor chef whose session is `free` → whispers the
ticket → "shuru kar diya" passes the strict gate → `Order.status = preparing`. `predictEta` +
`prepStats` set the follow-up time. "Ek jal gayi" writes a **waste** `StockLog` through
`stockMutator`, which — because the naan has a Recipe BOM — deducts the burnt naan's
*ingredients*, not a free-text note. "5 min aur" whispers a delay to the captain's session.
"Ho gaya" → `status = ready` → captain's ear.

This makes voice an inventory-accurate wastage path, which no one uses today because nobody
walks to a screen to log one burnt naan.

**Captain (Chotu answers).** "Table 4 ka order kahan hai, kitna time lagega" → read `kdsPlan`
for the order's tickets, `predictEta` for remaining time → answer in the ear. Mostly wiring:
the knowledge already exists. This replaces the captain physically walking to the pass.

## Failure modes

- **Mis-heard status write** — strict gate, plus the open-question binding above. Every voice
  write lands on the KDS screen where a human can see and undo it. Voice never becomes a
  channel that bypasses the visible record.
- **Attribution** — the `OpenQuestion` binds a reply to a specific order, so "ho gaya" resolves
  against the question asked, not a guess. Two genuinely open → Chotu asks which. A reply from
  a session that was not asked does not satisfy the question.
- **Talking over a guest** — priority + deferral (see Directed whisper). This is the failure
  most likely to get the earpiece removed.
- **Connectivity** — open questions live server-side, so a dropped socket loses no state.
  Presence gets a grace period before "away". On reconnect Chotu re-states the one pending
  question rather than replaying everything missed.
- **Battery death mid-shift** — accepted risk of always-on wake. Session drops, open questions
  escalate to a human rather than hanging. Mitigation is hardware sizing and a spare per person.
- **Duplicate / stale writes** — reuse the KDS's existing version-conflict (409) handling.

## Hardware requirements

Form factor: **boom-arm ear-hook, single ear.** The boom puts the mic near the mouth, which is
what makes speech usable at 85–95 dB. Single ear is mandatory — the captain must still hear the
guest and the chef must hear the kitchen.

**Strongly preferred: HFP 1.6 with mSBC / wideband speech (16 kHz).** When Android uses a
headset mic it switches to the Hands-Free Profile; classic HFP (CVSD) is 8 kHz narrowband. The
wake model is trained at 16 kHz (`n_fft=512, hop=160, 32 mels, 1.0 s window`) and `wakeWord.js`
feeds it 16 kHz PCM, so narrowband audio does not match the training distribution.

**Verification test.** Do not trust the listing or `adb` output — visually identical generic
units differ. Record a few seconds through the headset over SCO and inspect the spectrogram:
energy stopping dead at ~4 kHz means CVSD narrowband; energy up to ~8 kHz means mSBC wideband.
Unambiguous and device-agnostic.

**Three mitigations make narrowband a degradation rather than a failure. Do all three.**

1. **Match the channel for enrollment.** Speaker verification fails on *mismatch*, not on
   bandwidth. Enrolling on a clean 16 kHz phone mic and verifying over an 8 kHz SCO link shifts
   the embedding and collapses cosine similarity into false rejects. Therefore **enrollment
   happens over the headset, on the same channel used to verify.** `voiceEnrollments[]` is
   already an array with labels, so a staff member can hold one voiceprint per headset/channel
   and re-enroll in seconds after a device change. Costs nothing.
2. **Band-limit augmentation in wake training.** Add a low-pass-to-4 kHz-and-resample-up
   augmentation to `tools/wakeword/gen_data.py` so the model learns both wideband and narrowband
   "Suno Chotu" and stops caring which link it gets. Small change to an existing file, one run
   on an existing pipeline — and it rides along with the proper retrain the current overfit
   model needs before the pilot anyway.
3. **Detect at runtime.** The Kotlin app queries the actual SCO sample rate when the link opens
   and logs it, so the field tells you which units really negotiate mSBC instead of you
   inferring it from poor accuracy.

Also verify: real dual-mic / CVC noise cancellation, battery sized for a full shift with a
continuously open SCO link, and grease/heat tolerance.

## Privacy and consent

Voiceprints are biometric data under India's DPDP Act, and an always-on floor mic captures
guest speech. Therefore: explicit staff consent at enrollment; staff can delete their own
voiceprint; guest audio is transcribe-and-discard, never stored.

## Testing

- **Dialog manager** — pure state machine, unit-tested with a fake clock. "Asks three times on
  widening gaps, escalates on the fourth, never marks ready without a matching open question"
  is fully covered without sockets or audio.
- **Sessions and attribution** — integration tests against socket rooms, mirroring
  `order.socket.test.js` and `posVoice.controller.test.js`.
- **Wake and biometric** — existing suites (`wakeGate`, `speakerEmbed`) carry forward.
- **Live protocol (cannot be automated, and decides whether this works)** — real headset, real
  kitchen, on Sip & Kush only: false-wake count across a shift, wake hit-rate at the pass vs
  the tandoor, battery at hour 6, and whether anyone pulls the earpiece out. "Does it work"
  stays open until this runs, whatever the unit tests say.

Carried forward from the 2026-07-18 spec and worth repeating because it is easy to skip: **all
thresholds are tuned on held-out real pilot data, never on synthetic.** The current wake model's
own README is a standing example of what synthetic-only evaluation is worth.

## Scope of S0

**In:** staff voice sessions; per-staff self-enroll and 1-to-1 verify (**enrolled over the
headset**, per the channel-matching rule above); directed whisper with priority and deferral;
the dialog manager; the TTS provider seam; the station→chef schema field; the band-limit
augmentation in wake training.

Plus **one thin kitchen consumer** so the slice is demonstrable end to end: a single named
station, one question type ("ready hai kya?"), one status write, one escalation.

**Out:** S2 (menu Q&A, guest assist), S3 (full rostering and routing), S4 (inventory voice),
and the Kotlin app (parallel spec).

## Open risks

0. **Two unproven acoustic environments, not one.** A restaurant kitchen at 90 dB *and* a
   roadside counter with traffic and crowd speech. They fail differently: the kitchen is loud
   but the voices in it are all enrolled staff, while the street is full of unknown voices at
   conversational volume. The first stresses the wake model, the second stresses the biometric.
   Both need their own recorded negatives and their own measured false-accept rate.
1. **Wake accuracy at 90 dB is unproven.** The current model's eval is same-distribution and
   overfit by its own README; `tools/wakeword/metrics.md` is additionally stale (it documents
   the 57 KB baseline, while the shipped model is 1.1 MB after three retrains). Kitchen-noise
   performance is genuinely unknown until measured. The retrain that fixes this is also where
   the band-limit augmentation lands, and it should regenerate `metrics.md` — real kitchen
   negatives and a held-out speaker are what make the numbers trustworthy.
2. **Always-on SCO battery** — accepted, but unvalidated against a real 10–12 hour shift.
3. **Per-person hardware cost** — one headset per staff member, plus spares.
