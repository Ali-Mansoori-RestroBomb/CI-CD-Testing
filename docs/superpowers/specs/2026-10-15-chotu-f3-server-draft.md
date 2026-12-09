# F3 — the server-side order draft

Date: 2026-10-15 · Issue: #172 · Branch: `feat/chotu-f3-server-draft` (stacked on C1, #187)
Flag: `Restaurant.flags.posVoiceServerDraft`, default `false`
Contract: `docs/superpowers/specs/2026-10-14-chotu-c1-device-contract.md`

## What it is

`POST /:restaurantId/pos/voice/turn` (C1) lands here. One turn = one thing the
captain said. The server routes it with the existing floor grammar, applies it to
a draft held in Mongo, and answers with the lines Chotu speaks back. Nothing about
the order lives on the phone, so a locked screen, a killed WebView or a restarted
app loses nothing.

```
"table number char chalu kar do"  -> open draft for table 4      -> "Table 4 chalu, boliye."
"paneer tikka"                     -> add 1 Paneer Tikka          -> "Paneer Tikka punch kar diya hai, aage bolo."
"char naan"                        -> add 4 Naan                  -> "4 Naan likh liya, aur bolo."
"order padh do" / query_order      -> read-back                   -> "Table 4 — Paneer Tikka aur 4 Naan."
"punch kar do"                     -> createManualOrder, one order -> "Table 4 ka order punch ho gaya."
```

## Pieces

| Piece | File |
|---|---|
| Draft model | `server/src/models/VoiceDraft.js` |
| Turn replay log | `server/src/models/VoiceTurn.js` |
| Draft store (all Mongo writes) | `server/src/services/voice/draft/draftStore.js` |
| Turn → draft logic (no Express, no Mongo) | `server/src/services/voice/draft/draftTurn.js` |
| Line → whisper envelope | `server/src/services/voice/draft/speakLines.js` |
| Controller / composition root | `server/src/controllers/posVoiceTurn.controller.js` / `.instance.js` |

## Decisions

**The draft is keyed by `(restaurantId, deviceId)`.** At most one *active* draft
per device, enforced by a partial unique index on `{ restaurantId, deviceId }`
where `active: true`. `staffId` is recorded but not part of the key: the phone is
the captain's, and keying by device is what lets a restarted app pick its draft
straight back up.

**Opening a different table while the current one has unpunched lines is
refused**, spoken: "Table 4 ka order abhi punch nahi hua." Silently abandoning a
half-taken order is a lost order. An empty draft is simply replaced. "Cancel kar
do" abandons the draft on purpose.

**Turn idempotency: the device mints the turn id** (decided here, as C1 left
open). `X-Chotu-Turn-Id` header, or `turnId` in a JSON body; optional. A seen id
replays the stored response without re-applying anything; a concurrent duplicate
while the first is still running gets `409 C1_TURN_IN_FLIGHT`. This covers a
doubled "char naan" (8 naan) as well as a doubled punch — the clientOpId-on-punch
alternative would have covered only the punch. Rows expire after a day.

As a backstop for devices that send no id, **punch is a state transition**:
`open → punching` is one conditional update, so two concurrent punches of one
draft produce one order. A failed punch goes back to `open`, lines intact.

**Punch calls the existing path.** `createManualOrder` is invoked with a synthetic
req/res, exactly as the offline replay does (`offline.controller.js`
`invokeController`), so pricing, KOT, session, `order:new` and therefore
`onOrderPunched` (C4) are the same code the Fast POS punch runs. No parallel
order-writing logic.

**Every new line is live TTS with a bundled fallback.** The device has no clips
for lines that did not exist yesterday, so none of the new lines is marked
`device: true`. Each carries a `fallback` naming an existing bundled clip
(`ack_ok` for a success, `ack_not_understood` for a problem) used when Bulbul
fails, so the earpiece never goes silent. Every envelope carries `lineId`, as C1
requires.

**The per-line ack rotates its tail** ("punch kar diya hai, aage bolo", "likh
liya, aur bolo", "ho gaya, aage?") so it does not sound like a machine. The tail
is chosen from the line count, deterministic for tests. F5 (#173) splits it into
clips: see `2026-10-15-chotu-f5-two-clip-ack.md`.

**Variants.** A dish with Half/Full is never guessed: "Paneer Tikka — Half ya
Full?" and nothing is added until the captain says it again with the size.
Legacy AC/non-AC zone variants are picked from the table, as the punch does.

**Gates.** Same as `/pos/voice/utterance` (`requireOrdersTableMap`,
`requireActivePlan`, `requirePlanFeature('posVoice')`) plus the flag, then the C9
scope gate on every turn, before anything is applied. JSON turns need no STT key;
an audio turn without one is `503 C1_STT_UNAVAILABLE`.

## Out of scope here

Order-status questions and "Sling, …" asks over the turn route (they answer "samajh
nahi aaya" for now), the captain-to-cashier handoff UI (the draft is in Mongo, so
a screen can read it later), the add-vs-punch grammar fix (F4), two-clip acks and a
persisted TTS cache (F5, `2026-10-15-chotu-f5-two-clip-ack.md`).
