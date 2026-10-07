# Chotu — handover note

For a developer picking this up cold. Written 2026-10-07, against branch
`voice-engine` at `8a5f733a` (merged up to date with `main`, 233 commits ahead).

Nothing here is deployed. Nothing here is on `main`. Every part of it is behind
a per-restaurant flag that is **off everywhere in production**.

---

## 1. What Chotu is

A voice agent for restaurant staff. Each person wears a Bluetooth earpiece
connected to their own phone, which runs a small Android app. Chotu speaks to
**people**, not screens:

- A cook is asked, about when the dish should be ready: *"Token 1, Americano aur
  2 Cappuccino ready hai?"*
- They answer *"ho gaya"* — no wake word needed right after a question — and the
  order is marked ready.
- The captain who punched that order hears *"Table 4 ka Americano aur 2
  Cappuccino ready hai."*
- Nobody answers? Chotu asks again (1 min, 2 min, 4 min), then tells the head
  chef instead. If there is nobody else to tell, it raises it on screen. Going
  silent is the one outcome never allowed.

Design documents, in reading order:

| File (under `docs/superpowers/specs/`) | What it covers |
|---|---|
| `2026-08-12-chotu-person-centric-voice-spine-design.md` | The core model: people, questions, re-asks, escalation. Read this first. |
| `2026-08-12-chotu-android-client-design.md` | The phone app. |
| `2026-09-22-chotu-shared-phone-design.md` | Several staff on one phone. |
| `2026-07-18-sling-voice-biometric-speaker-lock-design.md` | Voiceprints. |
| `2026-07-17-sling-voice-ondevice-wakeword-design.md` | The "Suno Chotu" wake word. |

---

## 2. Where the code is

**Server** (`server/src/`)

| Path | What it is |
|---|---|
| `services/voice/dialog/` | The spine. `dialogMachine.js` is pure policy — when to ask, who may answer, when to escalate. Everything else obeys it. |
| `services/voice/dialog/spine.instance.js` | Wires the machine to Mongo, sockets and the order write. |
| `services/voice/dialog/onOrderPunched.js` | A punched order → one question per kitchen station. |
| `services/voice/dialog/readyNotice.js` | Who hears "ready". |
| `services/voice/lines.js` | Everything Chotu can say. |
| `services/voice/whisper.service.js` | Sends one line to one person. |
| `services/voice/voicePrefs.js` | Earpiece vs loudspeaker, per person. |
| `sockets/voiceSession.socket.js` | A staff socket becomes an addressable person. |
| `controllers/posVoice.controller.js` | Speech in → an answer to a question, or a POS command. |

**Phone app** (`chotu-android/`, Kotlin). It is **not** a rebuilt dashboard: it
hosts the real React dashboard in a WebView and adds only what a browser cannot
do — background microphone, wake word, earpiece audio.

| Path | What it is |
|---|---|
| `ui/WebAppActivity.kt` | Hosts the dashboard; check-in; permissions. |
| `ui/ChotuBridge.kt` | The small JS↔native channel. |
| `service/ChotuService.kt` | The long-running half: sockets, mic, playback. Start here. |
| `service/ReplyListener.kt` | Hears an answer without a wake word. |
| `audio/ScoLink.kt`, `audio/OutputRoute.kt` | Earpiece link; earpiece vs loudspeaker. |
| `audio/BandProbe.kt` | Measures whether the earpiece really gives 16 kHz. |
| `speaker/` | Voiceprints: encoder, maths, local store, enrolment. |
| `wake/` | "Suno Chotu" detection. |

**Dashboard** (`client/src/`): `services/chotuNative.js` (tells the app who
logged in), `pages/owner/VoiceEnrollPage.jsx` (the "Chotu voice" page),
`components/sling/VoiceOutputChoice.jsx`, `pages/owner/voice/` (the browser's
own voice path, which predates the phone app).

---

## 3. What is done

### Verified working on a real phone (Redmi Note 10 Pro, Android 13, ZEB-THUNDER PRO earpiece)

The whole kitchen loop, on 2026-09-22, order ORD-2809 on the test database:
punch → question created for the right person → Chotu asks in the earpiece →
*"Haan, ho gaya."* with no wake word → order marked ready, kitchen screen and
dashboard updated. Along the way these were found broken on the device and
fixed:

- The app pointed at a port with no page, had no way to reach its own settings,
  and never started listening after login.
- It never asked for the microphone, Bluetooth or notification permissions.
- It fetched its token on the UI thread, which Android kills.
- No earpiece meant silent waiting; it now falls back to the phone mic.
- Voice commands were all rejected (it sent the wrong kind of token).
- **No real order ever reached Chotu** — the hook hung off a function nothing
  calls any more.
- A dashboard tab closing marked the person's phone "away" permanently.
- Chotu could ask but **nothing passed answers back** to the question.

### Built and unit-tested, but never run on a phone

Everything after that session. Treat all of it as unproven:

| Feature | Notes |
|---|---|
| Named asks per order+station | *"Token 1, Americano aur 2 Cappuccino ready hai?"*. One question per station, not per dish; order ready only when every station has answered. |
| Socket token refresh | Chotu went deaf ~15 min into a shift (token expiry, no retry after a server kick). Fixed; **this one matters, nothing works for a full shift without it.** |
| Earpiece band measurement | Replaces a guess that always said "8 kHz". |
| Per-person audio output | auto / earpiece / loudspeaker, follows the person across phones. |
| "Ready" notice to the captain | Fires from all four ways an order becomes ready. |
| Several staff on one phone | Check-in with each person's own login, name-prefixed whispers, voiceprint enrolment on the phone, identification, "Kaun bol raha hai?" when unsure. |

Tests: **141 Android**, **420 server** (voice, kitchen, sockets, speaker) — all
passing at `8a5f733a`. `sessionInvoiceClassic` fails 2 on this branch **and on
plain `main`**; it is pre-existing and unrelated.

---

## 4. What is NOT done

**Blocking a pilot:**

1. **No wake-word training data at all.** `tools/wakeword/data` is empty. The
   model in use misfires on ordinary talk — you can see it in stray recordings
   reaching the server. This needs a recording session at the store: at least 3
   speakers saying "Suno Chotu" **through the actual earpiece**, plus words that
   sound close, plus kitchen and street noise. Then retrain (`tools/wakeword/`,
   export with `--e2e`) and check: at most 2 false wakes/hour, at most 10%
   missed.
2. **The device test of everything in section 3's second table.** A browser
   covers the commands and the writes (see "Testing in a browser" below), but
   nothing you are meant to *hear* — install, talk
   for ~5 s (reads the measured band), punch a two-dish order, let the token age
   past 15 minutes and restart the server to prove the reconnect.
3. **Voiceprint threshold is uncalibrated.** Accepting at 0.70 with a 0.05
   margin comes from the browser's 1-to-1 check. In a quick test, one voice
   scored 0.735 and 0.659 on two short clips — so short answers may often get
   "Kaun bol raha hai?". The phone logs every decision (`who spoke: … best … next
   …`); record two real people through the real earpiece and set the numbers
   from that.

**Known gaps, by design or deferred:**

- *"Abhi nahi"* / "5 more minutes" does nothing. The answer is ignored and the
  normal re-ask schedule continues. No snooze, and the captain is not told.
- Swiggy/Zomato orders never get a ready notice (it is a rider pickup).
- `setSpeaking` ("the staff member is talking to a guest, hold whispers") exists
  on both sides but nothing on the web ever calls it.
- Voice attribution of POS commands (who punched by voice) is not built.
- The phone's wake word is the only gate on a single-person phone; the browser's
  voiceprint check (`posVoiceBiometric`) is separate and web-only.
- Stages S2–S4 of the spine (fuller rostering and load-aware routing, captain
  upsell whispers, inventory by voice) are not started.

---

## 5. Running it locally

Two servers, both against the **test** database:

```bash
# API, test DB, first ask after 60s instead of ~19 min
cd server && PORT=5055 VOICE_FIRST_ASK_SEC=60 npm run dev

# Dashboard — proxies /api and /socket.io to the API, so ONE origin serves everything
cd client && DEV_API_TARGET=http://localhost:5055 npx vite --host 127.0.0.1 --port 5173
```

`npm run dev` sets `USE_DEV_DB=1`, which points at `MONGODB_URI_DEV`
(`restrobomb_test`). It also sets `DISABLE_CRONS=1`; Chotu's 30-second tick is
deliberately exempted from that when `USE_DEV_DB=1`, or questions would be
created and never spoken.

Phone over USB:

```bash
adb reverse tcp:5173 tcp:5173                     # phone's localhost → your Mac
cd chotu-android && ./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb logcat | grep -E "Chotu"                      # every decision is logged
```

On a Xiaomi phone, enable **Install via USB** in Developer options or the install
is refused. The app defaults to `http://127.0.0.1:5173`; if the page fails to
load it opens its own Setup screen, where the address can be changed.

Turning it on for a store (test database — see the rules below):

```bash
cd server
USE_DEV_DB=1 node src/scripts/enable-voice-spine.js "Sip & Kush" --apply   # flags.posVoiceSpine
USE_DEV_DB=1 node src/scripts/enable-posvoice.js  "Sip & Kush" --apply     # plan feature posVoice
USE_DEV_DB=1 node src/scripts/assign-station-chefs.js "Sip & Kush" --list  # who Chotu asks
```

**Chotu is a no-op until a kitchen station has people assigned to it.** That is
deliberate — better silence than questions aimed at nobody. Note that stations
claim dishes by named dish → category → course, exactly as printed kitchen
tickets do, so a dish may resolve to a station you did not expect; `--list` and
the logs tell you which.

Flags: `posVoiceSpine` (the agent), `posVoiceWakeWord`, `posVoiceBiometric`,
`posVoiceRequireEnrollment` (fail closed when nobody is enrolled — meant for a
one-person roadside counter). Plan feature: `posVoice`.

### Testing in a browser, without a phone

Most of this can be exercised on a laptop. The dashboard has its own microphone
(the mic button in the header, `components/sling/GlobalVoiceMic.jsx`, shown when
the `posVoice` plan feature is on), and it posts speech to the **same endpoint**
the phone uses, `POST /restaurants/:rid/pos/voice/utterance`. So the server
treats a browser exactly as it treats the app.

What you **can** do in a browser:

- Speak POS commands ("do cutting", "table 4 pe do cappuccino").
- **Answer a question Chotu has asked you**, and see the order turn ready. Punch
  an order, wait for the ask to fall due (~1 min with `VOICE_FIRST_ASK_SEC=60`),
  then say "ho gaya" into the dashboard mic within the 90-second window. The ask
  fires on the server's own schedule whether or not anyone is listening, so the
  answer window opens even though you never heard the question.
- The wake word ("Suno Chotu", flag `posVoiceWakeWord`, model under
  `client/public/wake/`) and the voiceprint check (`posVoiceBiometric`), both of
  which run in the browser — `pages/owner/voice/`.
- Every dashboard half: the "Chotu voice" page, where Chotu speaks (auto /
  earpiece / loudspeaker), recording your voiceprint.

What you **cannot** do in a browser — know this before concluding something is
broken:

- **You will not hear anything Chotu says.** Questions, the "ready" notice and
  names are whispered to a person's socket room, and the web client never joins
  it: there is no `voice:register` or `voice:whisper` anywhere in `client/src`.
  Hearing Chotu needs the Android app.
- Nothing about the earpiece: the Bluetooth link, the 8 kHz vs 16 kHz
  measurement, the loudspeaker fallback, identifying who spoke on a shared
  phone. All of that lives in the app.

So: use a browser for the grammar, the commands, the writes and the dashboard —
it is much faster to iterate on. Use the phone for anything you are meant to
*hear*. If you want the dashboard to receive whispers too, it is a small piece
of work (register a voice session on the staff socket and play `voice:whisper`
through the browser), and it would make testing considerably easier.

---

## 6. Rules to work by (from the owner)

- **Never touch production data.** Test on **Sip & Kush** and the
  **`restrobomb_test`** database only. Every script here honours `USE_DEV_DB=1`
  and prints which database it is on — read that line before you confirm
  anything. One of these scripts once wrote to production because it ignored
  that variable.
- **New features ship flag-gated and off**, Sip & Kush first.
- **Do not push to `main`.** Push this branch freely; ask before merging.
- No emoji in the product; inline SVG icons only.

---

## 7. Suggested order of work

1. Install the current build on a phone and run the device test (section 4,
   item 2). Expect to find bugs — every device session so far has.
2. Fix whatever that turns up, then do the Sip & Kush recording session and
   retrain the wake word. Until that exists, nothing can be piloted.
3. Calibrate the voiceprint threshold from real recordings.
4. Decide what "abhi nahi" should do. It is the most obvious hole a cook will
   find in the first hour.

One pattern worth knowing, because it has now bitten this project six times:
**code that is correct but that nothing calls.** The reply path, the punch hook,
the Setup screen, the permission requests, the bridge call after login and the
reply window were each written, reviewed and tested in isolation — and each was
unreachable in the running app. When you add something, grep for the symbol and
prove something actually calls it, then run it on the device.
