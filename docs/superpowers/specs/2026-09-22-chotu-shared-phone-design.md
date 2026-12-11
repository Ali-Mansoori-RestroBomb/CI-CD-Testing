# Chotu — several staff on one phone

Date: 2026-09-22 · Branch: `voice-engine` · Status: approved decisions, building

## Why

A counter or a small kitchen often has one phone and two or three people. Chotu
is person-centric (it asks *Rajesh*, not "the tandoor"), so one phone has to be
able to carry several people: hear questions meant for any of them, and know
which of them answered.

## Decisions (user, 2026-09-22)

1. **Each person checks in** by logging into the phone once. No owner-managed
   roster: every cook proves who they are with their own login.
2. **Voiceprints are recorded on that phone**, through the audio path Chotu will
   hear them on (earpiece or phone mic). Verification fails on channel mismatch,
   so a laptop recording would not match a Bluetooth earpiece.
3. **An unsure voice is asked "Kaun bol raha hai?"** Nothing is written until a
   known voice answers — a wrong match marks the wrong order ready.

## Design

### Check-in keeps each person's own login

The WebView holds one login cookie at a time. When a person finishes logging in,
the dashboard tells the app (`Chotu.personReady(staffId, restaurantId, name)`),
and the app stores that person's `rb_auth` cookie in its private storage.
"Check in another person" clears the WebView cookie **without logging out** — the
first person's server session stays valid — and shows the login page again.

Because every person keeps their own credential, the server needs no new trust
rules: each person has their own socket (their own `staff:<id>` room, their own
voice session for this device), and an answer is posted with the cookie of
whoever spoke, so the server credits the right person exactly as today.

A login for a different restaurant replaces the roster. "Check out" drops a
person's stored cookie and closes their socket; their server session is left to
expire (or is revoked by logout on the dashboard).

### Hearing the right person's name

With more than one person on the phone, every whisper is prefixed with the name
it is for ("Rajesh, Table 4 …"). The name clip is rendered once at check-in via
the existing `/floor/voice/speak` and cached on the phone, so it costs one TTS
call per person, not per whisper.

### Voiceprints on the phone

`speaker_encoder.onnx` (3.2 MB, waveform → 256-d unit vector, same model as the
web) ships in the APK. Enrolment: for a checked-in person, record three ~3 s
clips through the live route, embed, average, re-normalise. The print is kept
locally (per person, per channel: `sco` or `mic16k`) and uploaded with that
person's own cookie, so the server's enrolment rule (`staffId` from the login)
holds unchanged.

### Knowing who spoke

Only when more than one person is checked in. Each captured utterance is
embedded and compared with the prints of people on this phone, same channel
first. Accept when the best score is ≥ 0.70 AND beats the runner-up by ≥ 0.05;
otherwise Chotu says "Kaun bol raha hai?" (bundled clip) and reopens a short
reply window for the next utterance. A person with no print on this phone can
never be identified, so a shared phone asks everyone to enrol.

One person on the phone: behaviour is exactly as today (their login, no
identification step).

## Out of scope

- Voice attribution of POS commands (punching by voice) — answers first.
- Owner-managed rosters (rejected in favour of check-in).
- Server-side identification (prints stay compared on-device, as on the web).

## Build order

- A. Check-in / check-out, per-person stored login, one socket per person,
  name-prefixed whispers.
- B. Speaker encoder in the app + on-phone enrolment.
- C. Identification on shared phones + "Kaun bol raha hai?".
