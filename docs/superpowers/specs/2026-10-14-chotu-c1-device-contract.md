# Contract C1 — the device is dumb; the server decides everything

Date: 2026-10-14 · Branch: `voice-engine` · Status: **frozen, build to it**
Owner: Sahil · Consumers: **#172 (F3, Swati)** and **#166 (P6, Sahil)**
Module: `server/src/services/voice/turnContract.js` (+ tests)

## Why this exists

`WebAppActivity` sets `live` in `onResume` and clears it in `onPause`. Every
WebView-routed POS action is therefore dropped the instant the phone locks — and
"from the pocket" is the entire premise of the Diwali launch. The cart cannot be
React state. Moving the draft to the server is what makes the pocket case
possible at all, and it buys restart survival and the captain-to-cashier handoff
on the way.

This document is the seam between the two tickets that meet here. F3 builds the
server side, P6 builds the device side, and neither waits for the other: both
build to the shape below, and integration is a day's work rather than a
dependency. **P6 is built against a mock of this endpoint from week 1.**

## The one rule

> The device sends what was said. The server decides and applies everything. The
> device plays back what it is given, in order.

The device holds no cart, resolves no intent, applies no action. Enforced in code,
not by convention: `parseTurnRequest` **rejects with 400** a body carrying any of
`action`, `intent`, `cart`, `items`, `draft`, and `buildTurnResponse` **throws** if
the server tries to hand an action back. Those two guards are the contract.

## The endpoint

```
POST /api/v1/restaurants/:restaurantId/pos/voice/turn
```

`TURN_ROUTE` in `turnContract.js` is the only place that path is written. Gates
are the same as the existing utterance route — `requireOrdersTableMap`,
`requireActivePlan`, `requirePlanFeature('posVoice')` — plus
`flags.posVoiceServerDraft`, default false.

### Request — two content types, one meaning

**`Content-Type: audio/wav`** (the device in the field)
- raw body, `express.raw({ type: 'audio/wav', limit: '2mb' })`, matching the existing route
- `X-Chotu-Device-Id: <deviceId>` — **required**; a turn is always attributable to one device
- `X-Chotu-Turn-Id: <turnId>` — optional, device-minted; see *Turn idempotency* below

**`Content-Type: application/json`** (the web mirror, the tests, the P6 mock)
```json
{ "deviceId": "dev-1", "transcript": "char naan", "turnId": "dev-1:42" }
```

Both parse to:
```js
{ deviceId: string, audio: Buffer|null, transcript: string|null, clientTurnId: string|null }
```

Errors, all carrying `status` and `code`:

| code | status | when |
|---|---|---|
| `C1_CONTENT_TYPE` | 415 | neither audio/wav nor application/json |
| `C1_NO_DEVICE` | 400 | no device id in header or body |
| `C1_NO_AUDIO` | 400 | audio/wav with an empty body |
| `C1_NO_SPEECH` | 400 | json with no transcript |
| `C1_DEVICE_DECIDED` | 400 | body carried `action`/`intent`/`cart`/`items`/`draft` |
| `C1_BAD_TURN_ID` | 400 | turn id present but not 1-64 chars of `[A-Za-z0-9_.:-]` |
| `C1_TURN_IN_FLIGHT` | 409 | same turn id is still being applied (retry shortly) |
| `C1_FLAG_OFF` | 403 | `flags.posVoiceServerDraft` is off for this store |
| `C1_STT_UNAVAILABLE` | 503 | audio turn, no STT provider configured |

### Response

```js
{
  turnId: string,        // required — ties a later reply to what was said
  transcript: string|null,
  speak: WhisperPayload[],   // ordered; may be empty
  draft?: object             // optional, read-only projection
}
```

`speak` entries are **the existing whisper envelope, unchanged** (contract C2) —
the same shape `whisper.service.js` already emits on `voice:whisper`, so a turn
response and a pushed whisper are the same thing to the device: one player, one
queue, one line at a time.

```js
{ mode: 'device', lineId, params? }                 // bundled clip, free and instant
{ mode: 'tts',    lineId, text, audio? }            // live Bulbul, base64
{ mode: 'device', lineId, params, text }            // tts failed, bundled fallback
{ mode: 'file',   lineId }                          // clip cached on the phone (a name)
```

Validation (`buildTurnResponse`, all `C1_BAD_WHISPER` unless noted):
- `speak` must be an array
- `mode` must be `device | tts | file`
- **`lineId` is required on every entry, including tts** — that is what lets the
  device fall back to a bundled clip, and what makes a missing clip a findable bug
  rather than silence in an earpiece
- a `tts` entry must carry `audio` or `text`
- a missing `turnId` is `C1_NO_TURN_ID`
- an `action` on the response is `C1_SERVER_DECIDES`

**`draft` is the one exception** to the forbidden-keys list, in the response only:
it is a projection of state the server owns, for a screen that happens to be on.
The server stays the source of truth; the client renders. The device ignores it.

## Why a new route instead of changing the old one

`/pos/voice/utterance` returns `{ transcript, kind, action }` for the **client** to
apply, and the screen-on Fast POS flow still depends on that. It keeps working
unchanged. The two coexist and `flags.posVoiceServerDraft` decides which a client
calls, so the launch can fall back to the old path without a code change.

## What F3 (#172) owns behind this

Everything: the draft store keyed by `(restaurantId, deviceId|staffId)`,
`open_table` → add / qty / remove / note → per-line ack → read-back → `punch`,
and calling the existing punch path. The per-line ack is conversational, not
silent-until-punch — "paneer tikka punch kar diya hai, aage bolo".

Unchanged by this contract: C3 (`surfaceForRole`), C9 (`scope.js` runs before
anything is answered or acted on), C4 (`onOrderPunched` keeps its signature).

## What P6 (#166) owns in front of it

Native capture → POST the turn → hand `speak` to the existing `Player`, which
already queues strictly in order and drives the own-echo guard. Also: delete the
dead `applyAction` branch whose comment claims adds and punches are "already
applied by the web POS itself" — false for natively captured audio, and the reason
nothing happens today when the phone is locked.

## Turn idempotency — decided in #172

The device mints the turn id (`X-Chotu-Turn-Id`, or `turnId` in a JSON body).
When present it is also the response's `turnId`. A turn id the server has
already answered for this device is **replayed** — same response, nothing applied
again; one still being applied is `409 C1_TURN_IN_FLIGHT`. Replay rows live a
day. This covers a doubled "char naan" as well as a doubled "punch kar do"; a
punch-only `clientOpId` would have left duplicate adds unguarded.

Without an id the turn still works (server-minted `turnId`), and punch is
guarded by state instead: the draft moves `open → punching` in one conditional
update, so a repeated punch never makes a second order. **P6 should send an id
on every turn** — mint once per utterance, reuse it on every retry.

F3's own design note: `docs/superpowers/specs/2026-10-15-chotu-f3-server-draft.md`.
