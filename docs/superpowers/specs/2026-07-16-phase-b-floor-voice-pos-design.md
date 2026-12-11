# Phase B — Floor Voice on Fast POS — Design

**Date:** 2026-07-16
**Status:** Design / approved in brainstorming; precedes the implementation plan.
**Branch:** `sling-kds-voice`.
**Parent spec:** `2026-07-14-sling-unified-voice-floor-kitchen-design.md` (this is Phase B of that roadmap).
**Predecessor:** `2026-07-16-phase-a-voice-engine-spine-design.md` (the pure engine + measurement this builds on).

---

## 1. Why this phase exists

Phase A proved the pure voice engine on real audio: batch STT at ~300 ms p50, deterministic
grammar + menu resolution (exact / alias / acronym / token-containment / phonetic / fuzzy),
all unit-tested (89 tests) with a free vocabulary corpus. Nothing is wired to a live mic or a
real cart yet. Phase B makes it real on the **Fast POS** (`QsrPosPage.jsx`, the QSR/cafe counter
POS) and — critically — starts generating the **miss data** that the per-restaurant learning
loop and LLM fallback (later phases) feed on.

**Grounding win:** a working voice client already exists for the **kitchen** —
`client/src/pages/kitchen/voice/useKdsVoice.js` (browser mic → `@ricky0123/vad-web` VAD →
`pcmToWav` → `POST /kds/voice/utterance`), built from the *same* pure engine. Phase B clones that
proven pattern onto the POS surface rather than inventing a mic loop. This de-risks the client work.

## 2. Scope — B.1 (build now) vs B.2 (next)

**Everything is on the Fast POS page (`QsrPosPage.jsx`) — one surface, no screen switching.** The
staff never leaves the POS: voice builds the cart, punches, and (in B.2) settles/prints/discounts
the order that Fast POS just created, all from the same page.

| Capability | Intent | Phase | Notes |
|---|---|---|---|
| Add item + quantity | `add_item` | **B.1** | leading/trailing qty; ambiguous → clarify |
| Read total aloud | `query_total` | **B.1** | TTS read-back |
| Read current order | `query_order` | **B.1** | TTS read-back |
| Punch (send to kitchen) | `punch` | **B.1** | spoken read-back + confirm; returns `orderId` |
| Settle (record payment) | `settle` | **B.2** | money → read-back + confirm; on the just-punched order; Sip & Kush pilot only |
| Print bill / receipt | `print` | **B.2** | on the just-punched order |
| Apply offer / discount | `offer` | **B.2** | resolve offer by name (mirrors menu resolution) |
| Cancel one item | `cancel_item` | **B.2** | resolves against the CART, not the full menu |
| Cancel whole order | `cancel_order` | **B.2** | pre-punch = clear cart; confirm-gated |
| Add note / special instruction | `add_note` | **B.2** | free-text capture ("note: bina cheeni") |

**B.1** ships the clean build-and-punch loop using the `addToCart` / `updateQty` / `placeOrder`
handlers that already live in the page. It never moves money by voice.

**B.2** adds settle, print, offer/discount, cancel, and notes — all on Fast POS, which already
includes the **spot map + `SettleSheet`** (`client/src/pages/owner/spotmap/SettleSheet.jsx`). That
sheet already implements every B.2 money/offer action as handlers, so B.2 voice **drives the
existing handlers** rather than adding endpoints:
- offer → `selectOffer(offerId)` / `applyPromoCode()` (matches by offer name/code, mirrors menu resolution)
- discount → `applyDiscount(preset)` / `applyCustomDiscount()` (₹ or %)
- settle → `setPayMode('cash'|'upi'|'card'|'split')` + `handleSettle(print)` → `POST /tables/:id/bill-done` (session) or the parent `onConfirm` (cart)
- print → `handlePrintBill()` (bill, no payment) or `handleSettle(true)` (settle + print)

Cancel-item / cancel-order / notes act on the cart on the POS/spot order screen (`updateQty` /
`setCart([])` / a line-instructions field). The money and destructive actions read back + confirm,
and B.2 is piloted on Sip & Kush only.

This spec covers both; the **implementation plan targets B.1 only**. B.2 gets its own plan.

## 3. Architecture

```
QsrPosPage.jsx (gated: hasPlanFeature(restaurant,'posVoice'))
  └── useSlingPosVoice({ restaurantId, enabled, menu, onAction })   NEW  (clone of useKdsVoice)
        · @ricky0123/vad-web MicVAD  → onSpeechEnd(float32)
        · pcmToWav(float32,16000)    → WAV blob
        · POST /restaurants/:rid/pos/voice/utterance  (Content-Type: audio/wav)  NEW route
        · earcon on add; play TTS (base64) on confirm/ambiguous
        · onAction(action) → calls in-scope addToCart / updateQty / placeOrder
                                          │
Server: POST /restaurants/:rid/pos/voice/utterance   NEW  (mirrors /kds/voice/utterance)
  requireOrdersTableMap + requireActivePlan + requirePlanFeature('posVoice')
  express.raw({ type:'audio/wav', limit:'2mb' })
  └── makePosVoiceController({ stt, tts, loadMenu, loadVoiceSettings, logMiss })  NEW
        · stt = createSarvamProvider({ mode: 'translit' })   ← NOT codemix (Phase A finding)
        · transcript → routeUtterance(transcript, { surface:'floor' })   REUSE pure engine
        · add_item → menuIndex(loadMenu(rid)).resolve(phrase)            REUSE resolver
        · intentToAction(intent, { qty, resolved, itemPhrase })          REUSE
        · on miss/ambiguous → logMiss(rid, {transcript, phrase, candidates})  NEW seam
        · returns { transcript, action }   (full descriptor, not just intent)
```

**Key deltas from the KDS pattern:**
- The KDS hook passes only `res.intent` to `onCommand`. POS needs the **full action** (`add_line`
  with `itemId`+`qty`, or `clarify` with candidates), so the POS route returns the
  `intentToAction` descriptor and the hook forwards the whole object to `onAction`.
- Menu resolution is POS-specific: the route builds a `menuIndex` from the restaurant's live menu
  (`GET /menu/order-items` shape — `_id`, `name`, `priceVariants[]`, `aliases`), cached per request.
- Surface is `'floor'` (the grammar already defines floor intents); no new surface value needed.

## 3a. Sling floor-bubble unification (voice is the bubble's ears)

Voice is **not a second assistant** — it is the missing input channel of the existing Sling floor
coach (`client/src/components/sling/SlingBubble.jsx` + `store/slingCoachStore.js`). The bubble
already: (a) **speaks** via `speakLine(restaurantId, text)` → `POST /floor/voice/speak`; (b) generates
proactive **upsell/combo/size-up suggestions** ("samose ke saath chai bhi bol de na"); (c) **drops
items into the Fast POS cart** through registered `addHandler` / `sizeUpHandler` on `slingCoachStore`
(`coach = { seedName, suggestions: [{ menuItemId, name, price }] }`); (d) reacts live to
`order:new` / `order:ready` / `bill:requested`. B.1 gives that same hat **ears**.

Consequences for this build (folded into the plan):
- **One voice out.** TTS read-back/confirmations reuse `speakLine`, not a new endpoint. Sling has a
  single voice for both proactive suggestions and command confirmations. (Drops the earlier
  `/pos/voice/callout` idea.)
- **One cart.** Voice `add_item` and the bubble's `addHandler` write to the same Fast POS cart, so
  Sling has one consistent view of the order.
- **One brain.** "Sling, …" wake-word utterances already route to `kind:'question'`; the POS
  controller forwards these to the brain `ask` flow that powers the bubble's answers.

### The upsell loop (the highest-value flow)

Sling coaches the **staff**, never the customer:

```
Sling (spoken)  "samose ke saath chai bhi pooch lo"    ← bubble suggestion (exists) + speakLine
Staff → customer "chai bhi lenge?"                     ← human upsell
Customer         "haan"
Staff (voice)    "haan"  /  "haan chai add kar do"      ← B.1 ears
Sling            → accept the PENDING coach suggestion via addHandler → item in cart
```

"haan" with a pending `coach` suggestion **accepts that suggestion** (via `slingCoachStore.addHandler`)
— the staff need not re-name the item. Naming a different item ("nahi, cold coffee") falls through to
normal `add_item` resolution. Every accept/ignore is a `VoiceMiss`-style signal, so Sling learns which
upsells land at THIS restaurant.

## 3b. Multi-role, one app, permissions inherited

Every floor role — manager, supervisor, captain, waiter, cashier — uses the **same app with their own
login**, so voice mounts **once** on the shared Fast POS surface and inherits each login's context:

- **Permissions ride the real action routes, not the mic.** Voice only *returns* an action; the client
  then calls the existing gated route (`/orders/manual` to punch, `/…/settle` to settle), which enforces
  role exactly as it does for taps. A login that cannot tap-settle cannot voice-settle — structurally,
  not by a voice-side check. B.2 settle stays manager/cashier-only for this reason.
- **Context = the login's current table.** Fast POS spot mode tracks `selectedTableId`; voice writes to
  whatever cart/table that device is on (counter cart, or the captain's selected table). Device = login
  = scope.
- **Each person hears only their own Sling.** Per-device single-listener (`arbitration.js`, Phase A)
  keeps five simultaneous users on five separate carts with no cross-talk.

## 4. Data flow (one add-item utterance)

```
staff: "do cutting"
  → VAD cuts the phrase → WAV → POST utterance
  → Sarvam translit → "do cutting"
  → routeUtterance(_, {surface:'floor'}) → { kind:'command', intent:'add_item', qty:2, itemPhrase:'cutting' }
  → menuIndex.resolve('cutting') → { itemId:'m3', name:'Masala Chai', via:'alias' }
  → intentToAction('add_item', {qty:2, resolved}) → { action:'add_line', itemId:'m3', qty:2 }
  → response { transcript:'do cutting', action:{...} }
  → hook: onAction → addToCart(menuItem('m3'), 'chai', 'Cutting', price) ×2  + *earcon* + line flash
```

Ambiguous (`"coffee"` → Cold/Filter) returns `{ action:'clarify', reason:'ambiguous_item',
candidates:[...] }` → hook shows 2 chips + speaks "Cold ya Filter coffee?"; the staff's next
utterance or tap resolves it, and that resolution is logged as a miss/correction pair.

## 5. Confirmation & safety

| Action | Feedback | Confirm? |
|---|---|---|
| add_item (resolved) | earcon + cart-line flash | no |
| add_item (ambiguous) | TTS "X ya Y?" + chips | pick, then add |
| query_total / query_order | TTS read-back | no |
| punch (B.1) | TTS "N items, punch karun?" | yes — voice "haan" or tap |
| settle (B.2) | TTS read-back amount + method | yes — always (money) |
| cancel_item / cancel_order (B.2) | TTS "cutting hata dun?" / "sab cancel?" | yes |

Money and destructive actions always read back and require an explicit confirm. **B.2 settle is
piloted on Sip & Kush only** (the sole non-live store) until trusted. Punch is reversible-ish
(kitchen can be told) but still confirm-gated because it fires a KOT.

## 6. Plan gating — `posVoice` (Pro+)

Voice COGS (STT-dominated, ~₹500/restaurant/mo at usage) is 4–5× the Marketing-Kit annual price,
so it is a **premium tier** feature, gated separately from `fastPos`:

- Add `posVoice: false` to `ALL_FALSE` in **both** `client/src/config/plans.js` and
  `server/src/config/plans.js`; enable it in the Pro/Enterprise (and QSR/cafe Pro) overrides.
- Client: `hasPlanFeature(restaurant, 'posVoice')` gates the mic UI in `QsrPosPage.jsx`.
- Server: `requirePlanFeature('posVoice')` on the POS voice route.
- Add `FEATURE_LABELS` / `FEATURE_DESCRIPTIONS` / `FEATURE_PRICES_INR` entries + a `FEATURE_KEYS_*`
  group so it appears in the superadmin plan builder.

## 7. Miss-logging — the learning-loop seam (built in B.1)

Every unresolved, ambiguous, or corrected utterance is captured per-restaurant from day one, even
though *promotion* to aliases and the LLM fallback are later phases. Without this, we can't learn.

- New `VoiceMiss` collection (Mongo): `{ restaurantId, surface, transcript, itemPhrase,
  outcome: 'miss'|'ambiguous'|'wrong'|'corrected', candidates[], chosenItemId?, createdAt }`.
- The controller calls `logMiss(...)` on miss/ambiguous. When the staff then resolves (picks a chip
  or taps the right item), the client posts the correction → `chosenItemId`, `outcome:'corrected'`.
- This is a **data-capture seam only** in B.1: no promotion, no bandit, no LLM. Later phases read
  this collection to promote per-restaurant aliases (counts/confirmation) and to seed the
  gpt-4o-mini fallback. (Deep RL is explicitly rejected — see parent §; supervised correction wins.)

## 8. Testing

- **Pure engine** — already covered (89 unit tests + free vocabulary corpus). Unchanged.
- **POS controller** (`makePosVoiceController`) — unit test with a mock STT + in-memory menu:
  add_item resolves, ambiguous → clarify + logMiss called, punch → confirm action, unknown → miss.
- **`useSlingPosVoice` hook** — unit test with injected `createVad` / `postUtterance` / `playAudio`
  (same injectable-deps pattern as `useKdsVoice`): onSpeechEnd → posts WAV → onAction fired; earcon
  on add; TTS played on confirm. Run under the finder/PWA node-22 toolchain note if needed.
- **Live pilot** — Sip & Kush ONLY (never punch/settle on any other live store). Manual accent
  passes feed new rows into `harness/variants.json` (the miss-mining flywheel, by hand for now).

## 9. Cost & the wake-word economics note

Activation is **always-on wake-word "Sling…"** (chosen). With browser VAD, every gated utterance
is sent to STT to check for the wake word — fine to prove on Sip & Kush, but at floor scale that is
the streaming-cost blow-up flagged in the parent spec (§9a). The sustainable version gates the wake
word **on-device** (Porcupine-style; the "Chotu" idea in the KDS roadmap) *before* STT. So: ship
always-on-VAD + wake-filter now; slot in on-device wake word as a cost optimization later. STT stays
**batch translit** (Phase A: ~300 ms p50, accurate); streaming is deferred pending the real WS protocol.

## 10. Out of scope (later phases)

- On-device wake word (Porcupine) — cost optimization for scale.
- Per-restaurant alias **promotion** from `VoiceMiss` (counts/confirmation) — reads B.1's data.
- gpt-4o-mini fallback tier for the true long tail — reads B.1's data; provider-agnostic behind a seam.
- Streaming STT (needs Sarvam's real WS protocol; batch is fast enough now).
- Delivery capture, inventory voice, native app.

## 11. Related fix (same Phase A lesson)

The **KDS** voice instance (`server/src/controllers/kdsVoice.instance.js:17`) still passes
`mode: 'codemix'` — the exact native-script bug Phase A caught. KDS voice is likely returning
Devanagari and silently not matching. One-line fix to `translit`; POS uses `translit` regardless.
Fix KDS in the same pass (low risk, high value) unless deferred.

## 12. Risks & open points

- **Ambiguity rate on real menus.** Flashy names + phonetic folding can raise clarify frequency.
  The `VoiceMiss` data tells us early; disambiguation UX (chips) keeps a wrong item off the bill.
- **VAD false triggers on a noisy floor.** Always-on picks up ambient speech; the "Sling" wake
  filter is the guard, but every trigger costs an STT call until on-device wake word lands.
- **Settle is the `SettleSheet` on the spot map (B.2), inside Fast POS.** Voice drives its existing
  handlers (offer/discount/pay/settle/print); the integration is mode-aware (`session` vs `cart`),
  which B.2's plan handles explicitly. No separate screen.
- **Menu freshness.** The route builds the menu index per request from live data; large menus may
  warrant a short cache (mirror the brain 10-min pattern) if latency shows.
