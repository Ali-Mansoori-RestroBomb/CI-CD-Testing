# Contract C2 — the device-mode line inventory

Date: 2026-10-15 · Ticket **#177** · Branch: `voice-engine` · Owner: Sahil
Feeds: **#162 (P2, the recording session)** · Enforced by
`server/src/services/voice/__tests__/deviceLineAssets.test.js`

## Why this list has a deadline

A `device` line is a fixed phrase rendered **once** with Bulbul and bundled into
the APK: free at the point of use, instant, and it still works when the kitchen
wifi drops. A `tts` line is synthesised live and costs a call every time.

The consequence is a calendar one. **A line named after the clips are rendered
cannot be in that build.** Dynamic `tts` lines can be added any day; device lines
cannot. So the complete set has to be known before #162 records, and #162 is
already late.

## The set today — 7 lines, all bundled, now with known provenance

| lineId | Says | Bundled |
|---|---|---|
| `ask_item_ready` | "Ready hai kya?" | conditional — bundled clip when no dish names are known, live TTS when they are |
| `ask_ack_start` | "Shuru karo." | yes |
| `ack_ok` | "Theek hai." | yes |
| `ack_not_understood` | "Samajh nahi aaya." | yes |
| `ask_who` | "Kaun bol raha hai?" | yes |
| `escalate_no_answer` | "Jawab nahi mila." | yes |
| `escalate_session_lost` | "Connection chala gaya." | yes |

All seven have clips in `chotu-android/app/src/main/assets/lines/`, and the set
matches the registry exactly in both directions — no device line without a clip,
no orphan clip left behind by a rename. That is now a test, not a hope.

### What was wrong with them, and is now fixed

The clips were rendered on 2 September and 22 September with **no record of which
provider made them**. The render script itself warns that a non-Bulbul run
produces placeholders which must be re-rendered "before any store uses this
build", and there was no way to tell from the files: Piper and Bulbul both
default to 22050 Hz mono 16-bit here, so the format proves nothing.

Re-rendered with Bulbul (`bulbul:v3`, speaker `rohan`) and
`assets/lines/manifest.json` now records the provider, model, speaker, timestamp
and a sha256 of the exact wording each clip was made from.

That hash closes a second hole, the quieter one: **nothing linked a line's text to
its clip.** Edit `ack_ok`'s wording, forget to re-render, and the device keeps
saying last month's sentence in someone's ear forever — no test, no warning, and
nobody finds out until a shift. The drift guard now fails the build instead.

## F3 (#172) adds nineteen lines and **zero** new device lines

Good news for the recording session. Swati's draft work adds `draft_table_opened`,
`draft_line_added`, `draft_line_removed`, `draft_qty_set`, `draft_note_added`,
`draft_readback`, `draft_punched`, `draft_already_punched`, `draft_cancelled`,
`draft_punch_failed`, `draft_no_table`, `draft_empty`,
`draft_pending_other_table`, `draft_unknown_table`, `draft_which_item`,
`draft_which_variant`, `draft_not_in_order`, `draft_unavailable` and
`draft_not_supported` — **all `device: false`**, each naming an existing bundled
clip to fall back on (`ack_ok` when the turn worked, `ack_not_understood` when it
did not), read by `draft/speakLines.js`.

That is the right call: every one of them carries a table number, a dish name or a
quantity, so none could have been a fixed clip anyway.

## Still to be named — and these are the whole point of the deadline

### 1. The three ack tails · needed by **F5 (#173)** · 3 clips

F5's deliverable is a **two-clip** ack: a dynamic item-name clip plus a **bundled
tail**, so rotating the phrasing costs nothing. Today `draft_line_added` renders
the dish and the tail as **one** TTS string, so every acknowledgement — after
every dish, all service — is a full live call.

For F5 to do what it says, the three tails in `ACK_TAILS` have to become bundled
device lines. If they are not recorded in #162, F5 cannot compose in the launch
build and every ack stays a live call.

| Proposed lineId | Wording as it stands today |
|---|---|
| `floor_ack_tail_1` | "punch kar diya hai, aage bolo." |
| `floor_ack_tail_2` | "likh liya, aur bolo." |
| `floor_ack_tail_3` | "ho gaya, aage?" |

### 2. A "Chotu is listening" cue · needed by **P1 (#161)** and the wake word · 1 clip

**Nothing tells the captain that Chotu woke up.** There is a status notification
and some setup copy, but no sound — and the entire premise is a phone in a pocket
with the screen off. Press the headset button or say "Suno Chotu" and today
nothing happens audibly until an answer arrives, so there is no way to tell a
missed wake from a slow one. In a kitchen that is the difference between the
captain repeating themselves and the captain giving up on the earpiece, which is
gate 5.

| Proposed lineId | Proposed wording |
|---|---|
| `floor_listening` | "Boliye." |

A short tone would also work and is cheaper to the ear when it fires fifty times
a service. **This is a product decision and it is the one thing in this document
that needs an answer before #162 records.**

## Everything else stays `tts`, deliberately

K1/K2 (#174/#175) place dishes around a chef's current work, F6 (#176) whispers
menu suggestions, F8 (#181) quotes waiting times, K3 dictates tickets — every line
in all of them carries a dish, a number or a name, so none can be a fixed clip.
They each name an existing bundled fallback instead, the way the `draft_*` lines
do.

Per-person **name** clips on a shared phone are `mode: 'file'`: rendered once at
check-in and cached on that phone, never bundled. One TTS call per person, not per
whisper. Already handled; nothing to record.

## The rule, for anyone adding a line from here on

1. Carries a dish, number, name or time → `device: false`, and **name a
   `fallback`** clip that already exists. No deadline.
2. Fixed phrase a person hears many times a shift → candidate for `device: true`,
   and it must be in this document **before #162 records**.
3. Namespace by track: `floor_*`, `kitchen_*`. Appends only; nobody edits another
   track's block.
4. After adding a `device: true` line, run
   `node --env-file=.env src/scripts/render-chotu-lines.js` from `server/`. It is
   driven by `LINES`, so it picks the line up on its own and rewrites the manifest.
   `deviceLineAssets.test.js` fails until you do.

## Count for #162

**7 recorded and verified. 4 proposed, pending the wording call above → 11 total.**
