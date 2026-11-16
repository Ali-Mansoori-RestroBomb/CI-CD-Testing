# Chotu F6 — Guest-assist, window-scoped

Ticket: #176 · Track F · flag `posVoiceGuestAssist` · base branch `voice-engine` · depends on F3 (merged, #188)
Plan: `docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md` §F6 · operating model `docs/superpowers/specs/2026-10-07-chotu-operating-model-design.md` Decision 1

**Upside, not launch. Never switched on in a real service until the DPDP notice at the table exists** —
a product decision. Built and tested on `restrobomb_test`; the flag stays off everywhere else.

## Why

The scene from the operating model: the guest asks the captain — not Chotu — *"aapke yahan spicy kya
hai? starter mein accha kya hai?"* Chotu hears it and whispers *"Spicy mein ye hai, special starter mein
ye hai — suggest karo."*

The wake word is the cost boundary (`UtteranceFlow`, on the device): only addressed speech is sent to
STT. Answering a question nobody addressed to Chotu removes that boundary, so it is replaced by a
**window**: listening opens at "table chalu kar do" and closes at the punch — roughly 10× cheaper than
all-shift listening. Outside a window the captain can still ask ("Chotu, spicy mein kya accha hai?").

**Privacy, non-negotiable:** guest audio is transcribed and discarded, never stored.

**Done when:** it works on `restrobomb_test`; the flag stays off in real service pending the notice.

## Decisions

- **Clients: server + Android.** The window lives on the phone, because the wake gate (and so the cost)
  lives there. The web `useSlingPosVoice` client is out of scope.
- **Answers are rules, no AI.** Keyword kinds + a menu query + a fixed line. Nothing is sent to an AI
  provider; an unrecognised question gets silence.
- **Hard timeout: 5 minutes**, fixed from opening (not sliding).
- **The server decides when a window opens**, so the flag is enforced server-side.
- **Wake-word speech inside a window is unchanged** — it is the captain talking to Chotu and takes the
  normal path.
- **The flag cannot be switched on from the dashboard.** It is not in `FLAG_WHITELIST` or `FlagsCard`;
  the only way on is a script that refuses any database but `restrobomb_test`.

## Window — device (Android)

### Opening

When the server resolves an utterance to `open_table` and the store's `posVoiceGuestAssist` is `true`, the
response carries:

```json
"guestWindow": { "table": 4, "maxSec": 300 }
```

on both `POST /:rid/pos/voice/utterance` (`posVoice.controller.js`, today's phone route) and
`POST /:rid/pos/voice/turn` (`posVoiceTurn.controller.js`, P6's route). Flag off → the field is absent and
the phone behaves exactly as today.

### `GuestWindow` (new, pure Kotlin, `service/GuestWindow.kt`)

```
open(table: Int, nowMs: Long, maxSec: Int)   // (re)opens for this table; deadline = now + maxSec
close(reason: String)
isOpen(nowMs: Long): Boolean                 // false past the deadline
table: Int?
```

Closes on: a voice `punch` or `cancel_order` action; a `voice:guest_window_close` socket event for that
table; the deadline; the voice service stopping. `open_table` for a different table re-opens for the new
table.

### Listening inside the window (`ChotuService` + `UtteranceFlow`)

While the window is open and Chotu is not speaking, speech starts a capture with no wake word, with the
same pre-roll the reply listener uses. At speech end `UtteranceFlow.onSpeechEnd` routes:

| wake engine ready | armed (wake fired) | window open | TTS playing | goes to |
|---|---|---|---|---|
| any | any | any | yes | dropped (unchanged) |
| no | — | any | no | normal path (unchanged fallback) |
| yes | yes | any | no | normal path (unchanged) |
| yes | no | yes | no | **guest endpoint** |
| yes | no | no | no | dropped (unchanged) |

`UtteranceFlow` gains an optional `postGuest: (FloatArray) -> Unit` and `isGuestWindowOpen: () -> Boolean`
(defaults: no-op / `false`, so existing behaviour and tests are unchanged). The guest post's reply is only
logged (`suggested` true/false); the suggestion arrives as a normal `voice:whisper`.

## Guest endpoint — server

`POST /:rid/pos/voice/guest` — raw WAV (`express.raw`, 2 MB), same auth, `requirePlanFeature('posVoice')`,
same rid check and `settings.fastPos.voiceEnabled` check as `/utterance`.

1. Read `flags.posVoiceGuestAssist`. Not `true` → **404**, before any STT call.
2. Transcribe with the same Sarvam provider as `/turn`.
3. `parseGuestQuestion(transcript)` → kinds, or none.
4. None → reply `{ suggested: false }`. No whisper.
5. `suggestForGuest(restaurantId, kinds)` → up to 2 item names, or none.
6. Names → whisper `floor_guest_suggest` to `req.user.id`, priority `routine` (it waits for a pause while
   the captain is talking to the guest). Reply `{ suggested: true }`.

The reply never contains the transcript.

### Never stored — guaranteed

- Audio and transcript live only in the request's memory.
- The route never calls `turnLog`, `logMiss`/`VoiceMiss`, or the scope gate / `ChotuScopeAudit`, and writes
  no other model.
- No log line contains the transcript; logs carry only `{ kinds, suggested }`.
- Tested: after a guest request, `VoiceTurn`, `VoiceMiss` and `ChotuScopeAudit` are empty, and captured
  `console` output does not contain the guest's words.

### Question rules — `server/src/services/voice/guest/guestQuestion.js` (pure)

| kind | triggers (normalised, Hinglish) | menu filter |
|---|---|---|
| `spicy` | spicy, teekha/tikha, mirchi, hot | `spiceLevel ∈ { medium, hot }` |
| `starter` | starter(s), snack(s), appetizer | category matches `/starter|snack|appeti/i` |
| `special` | special, accha/acha/achha, best, famous, recommend | `isChefSpecial` or `isTodaysSpecial` |
| `veg` | veg, vegetarian, shakahari | `isVeg` |
| `jain` | jain | `isJain` |
| `dessert` | sweet, meetha/mitha, dessert | category matches `/dessert|sweet/i` |

Kinds combine ("starter mein accha" → `starter + special`; "spicy veg" → `spicy + veg`). `veg` is not
triggered by "non veg". No kind → table talk → silence.

### Answer — `server/src/services/voice/guest/guestAnswer.js`

`MenuItem` in this restaurant, `isAvailable: true`, matching every kind. Rank specials first
(`isChefSpecial || isTodaysSpecial`), then name. Top 2. If none match and `special` was one of several
kinds, drop `special` and try once more. Still none → no whisper (silence beats "nahi hai").

The topic word for the line is the first matching kind in this order: `spicy` → "Spicy", `starter` → "Starter",
`dessert` → "Meethe", `jain` → "Jain", `veg` → "Veg", `special` alone → "Special".

### Line — `server/src/services/voice/lines.js`

```
floor_guest_suggest: { device: false, fallback: 'ack_ok', text: (p) =>
  `${p.topic} mein ${joinNames(p.names)} — suggest karo.` }
```

"Spicy mein Chicken 65 aur Mirchi Paneer — suggest karo." · "Starter mein Hara Bhara Kabab — suggest
karo." Live TTS (dish names); listed under F6 as `tts` in the device-line inventory.

### Closing a window from the server

In `server/src/sockets/rooms.js` `emitToBoards`, on `order:new` (the one place every punch path passes),
before the existing `orderPunchedHook`: a lazily loaded, fire-and-forget `guestWindowCloseHook(rid, order)`
reads the flag and, when `true` and the order has `punchedBy`, emits
`voice:guest_window_close { table }` to `staff:<punchedBy>`. `table` is the order's `tableNumber` (or null,
which closes any open window on that phone). Never throws into the punch.

## Flag and guard rail

- `Restaurant.flags.posVoiceGuestAssist`: Boolean, default `false`, doc comment naming the DPDP gate.
- **Not** added to `FLAG_WHITELIST` (`superadmin.controller.js`) or `FlagsCard.jsx`.
- `server/src/scripts/enable-guest-assist.js --restaurant <id> [--apply] [--off]`: refuses unless
  `USE_DEV_DB=1` (which points `db.js` at `restrobomb_test` and never falls back to prod). Dry run by
  default.

## Failure handling

- STT failure, menu query failure, whisper failure → logged (`[guest-assist] …`, no transcript), reply
  `{ suggested: false }`; never a 5xx that the phone retries.
- Spine not up → no whisper.
- The close hook and the `guestWindow` field are soft: a failure never breaks a punch or an `open_table`.
- Phone: a failed guest post is logged and dropped — one unheard question, never a stuck window.

## Out of scope (F6)

AI answers · follow-up questions about one dish ("isme kya hai") · bestseller ranking · the web
`useSlingPosVoice` client · moving the phone to `/turn` (P6) · the DPDP notice itself · any customer-facing
UI.

## Tests

- **Server (`node:test`, no `mock.module`):**
  - `guestQuestion`: each kind, combinations, Hinglish spellings, "non veg" not `veg`, table talk → none.
  - `guestAnswer` (mongodb-memory-server): filters, specials first, unavailable excluded, other restaurants
    excluded, top 2, the one `special` fallback, none → empty.
  - `lines`: one-name and two-name text.
  - Endpoint: flag off → 404 and the STT stub never called; flag on → whisper `floor_guest_suggest` to the
    caller with topic + names; reply has `suggested` and no transcript; table talk → no whisper; never-stored
    assertions (three collections empty, no transcript in captured console).
  - `guestWindow` present only for `open_table` with the flag on, on `/utterance` and `/turn`.
  - Close hook: emits to `staff:<punchedBy>` with the flag on; nothing with it off or without `punchedBy`.
  - Enable script refuses without `USE_DEV_DB=1`.
- **Android (JVM unit tests):** `GuestWindow` open / close / deadline / re-open for another table;
  `UtteranceFlow` routing table above (existing `UtteranceFlowTest` stays green).
- **Manual on `restrobomb_test`** (Sip & Kush, real phone): open a table, ask "spicy kya hai", hear the
  whisper; punch; confirm the window closes and table talk is no longer sent.
