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

**`Content-Type: application/json`** (the web mirror, the tests, the P6 mock)
```json
{ "deviceId": "dev-1", "transcript": "char naan" }
```

Both parse to:
```js
{ deviceId: string, audio: Buffer|null, transcript: string|null }
```

Errors, all carrying `status` and `code`:

| code | status | when |
|---|---|---|
| `C1_CONTENT_TYPE` | 415 | neither audio/wav nor application/json |
| `C1_NO_DEVICE` | 400 | no device id in header or body |
| `C1_NO_AUDIO` | 400 | audio/wav with an empty body |
| `C1_NO_SPEECH` | 400 | json with no transcript |
| `C1_DEVICE_DECIDED` | 400 | body carried `action`/`intent`/`cart`/`items`/`draft` |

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

## Open, and deliberately not decided here

- **Turn idempotency.** `turnId` is currently server-minted. If the device retries
  a turn over a flaky link it will be applied twice. Needed before the watched
  shift (#168), because gate 4 is "no wrong write" and a duplicated "punch kar do"
  is exactly that. Decide in #172: either the device mints the id and the server
  dedupes on it, or punch alone carries a client op id, the way the offline op log
  already does with `clientOpId`.
