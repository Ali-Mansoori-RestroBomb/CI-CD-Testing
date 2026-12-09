# Sling Unified Voice — Phase B.2: Order Lifecycle by Voice

**Date:** 2026-07-17
**Branch:** `sling-kds-voice`
**Pilot store:** Sip & Kush only (sole store where punch/settle testing is allowed)
**Status:** Design approved — ready for implementation plan

## Context

Phase B.1 shipped voice control for the **build** half of the counter order flow on
Fast POS (`client/src/pages/owner/spotmap/OrderScreen.jsx`): add/remove items, variants,
add-ons, order modes, customer capture, hold, punch (armed "haan/na" confirm),
speak-total/order, and open-table handoff. One shared TTS mouth (`slingSpeaker.js`),
"chotu" wake gate, echo/zombie-VAD guards, always-on-until-OFF, and a global header mic.

**B.2 closes the loop** — the remaining order-lifecycle actions so a whole counter order
runs start-to-finish by voice: **settle, print bill, apply offer, cancel (full + single
item), add note**. All wire into handlers that already exist on the counter OrderScreen.

### What already exists (verified)

- **Grammar** (`server/src/services/voice/commandGrammar.js`) already recognizes `settle`,
  `print`, and `punch` intents on the `floor` surface, and `remove_item` via
  `REMOVE_TRAILERS` (`nikaal do / hata do / cancel karo / remove`).
- **Intent→action** (`server/src/services/voice/intentToAction.js`) already maps
  `settle → {action:'confirm_settle'}` and `print → {action:'print'}`.
- **Dead on the client:** `OrderScreen.jsx` `handleVoiceAction` has **no** `case` for
  `confirm_settle` or `print` — so "settle karo" / "bill nikaalo" currently do nothing.
  `remove_line` **is** wired (removes a line, reads back "… hata diya").
- **The SettleSheet is counter-only** — rendered when `showSettleSheet && !target.tableId`.
  Its confirm both **settles and prints** via `payAndPunch(paymentBody, manualDiscount,
  {offerId})` → `punchWithPayload`. Dine-in tables punch without a settle sheet
  (settled elsewhere on the spot map). **Dine-in settle is out of scope.**
- **Handlers available** on `handlersRef.current` (populated at render): `cart`, `total`,
  `lastCartItemId`, `menuById`, `removeLine`, plus (to be added) `setSelectedOfferId`,
  `offers`, `setLineNote`, `setCart`, `setCharges`.
- **Notes** are per-cart-line kitchen instructions: `setLineNote(cartLine, text)` sets
  `line.instructions` (existing, used by the on-screen "+ Note" editor).
- **Offers**: `selectedOfferId` state + `setSelectedOfferId`; `offers` array is already in
  scope (passed to SettleSheet). `punchWithPayload` picks up `selectedOfferId` via
  `effectiveOfferId` when no override is given.

## Scope

Five capabilities, all on the **counter** OrderScreen. Deterministic grammar only (no LLM
fallback for these intents). Money actions get an armed read-back + "haan/na" confirm,
mirroring the existing armed-punch pattern.

| Capability | Triggers (Hinglish) | Wires to |
|---|---|---|
| **Settle** | `settle karo`, `cash se settle`, `bill settle karo`, `payment le lo` | `payAndPunch({paymentMethod})` |
| **Print bill** | `bill nikaalo`, `print karo`, `bill de do` | alias → settle flow |
| **Apply offer** | `<offer> laga do`, `flat 10 lagao`, `offer apply karo` | `setSelectedOfferId` |
| **Cancel — single** | `<item> cancel karo` / `hata do`; bare `hata do` / `ye cancel` / `last item hata do` | `removeLine` (named or last) |
| **Cancel — full** | `poora order cancel`, `sab hata do`, `cart clear karo` | `setCart([])` (armed) |
| **Add note** | `<item> mein pyaaz mat`, `note kam teekha` | `setLineNote(line, text)` |

## Design

### 1. Settle (money-safe, voice-complete)

A new **armed settle state** (`awaitingSettleRef`) on OrderScreen with two sub-steps,
built on the same ref+timeout pattern as `awaitingPunchRef` / `pendingVariantRef`
(25s arm window):

1. **Method step** — "settle karo" with no method spoken →
   *"Total ₹X. Cash, UPI ya card?"*. The next utterance is parsed for `cash | upi | card`.
   If the method is spoken up-front ("cash se settle karo"), skip straight to step 2.
2. **Confirm step** — *"₹X cash — settle kar doon? Haan ya na"* →
   - **haan** (`isAffirmative`) → `payAndPunch({ paymentMethod }, null, {})`.
     `selectedOfferId` flows through automatically via `effectiveOfferId`.
   - **na** (`isNegative`) → "Theek hai, cancel", disarm.

**Guards:**
- Empty cart → "Cart khaali hai", never arms.
- Unrecognized method at step 1 → re-ask once (*"Cash, UPI ya card — boliye"*), then
  "Screen pe payment select karo" and open the SettleSheet for manual finish.
- 25s arm timeout → silently disarm (next command handled normally).
- **Splits, loyalty redeem, and manual discounts stay on-screen** — voice covers the
  single-method common case; the SettleSheet remains the path for anything richer.

**Grammar/action changes:** extend the `settle` match to capture an optional `method`
(`cash | upi | card`, cued by `se` / `pe` / bare method word). `intentToAction` carries
`method` on the `confirm_settle` action. New client `case 'confirm_settle'` drives the
armed state.

### 2. Print bill

On the counter there is no bill until the order is punched (the SettleSheet prints at
settle time), so **`print` is an alias for settle**. Backend keeps returning
`{action:'print'}`; the new client `case 'print'` routes into the same armed-settle entry
as `confirm_settle`. "bill nikaalo" and "settle karo" are the same flow.

### 3. Apply offer

New `apply_offer` intent + grammar. Trigger: an utterance ending in an apply verb
(`laga do / lagao / laga dena / apply karo / apply kar do`) whose leading phrase is **not**
a resolvable menu item. Backend returns `{action:'apply_offer', phrase}`.

Client `case 'apply_offer'`:
- Fuzzy/token match `phrase` (normalized) against `offers[].name` and `offers[].code`.
- **One match** → `setSelectedOfferId(offer._id)`; read back *"\<offer name> laga diya"*
  plus the resulting discount if cheaply computable.
- **Multiple matches** → read back the matching names (*"\<A> ya \<B> — kaunsa?"*).
- **No match** → read available offer names (*"Offers: \<A>, \<B>"*), or "Koi offer nahi hai".
- Reversible; **no armed confirm** (it re-surfaces in the settle read-back total).

### 4. Cancel — single item vs full order (disambiguation)

Both use "cancel"/"hata". `matchCommand` resolves in this **order** (first match wins),
placed before the existing remove-trailer and add-item fallback:

1. **Full-order cue present** → `cancel_order`. Cue = a whole-order word
   (`poora | pura | saara | sara | sab | complete`) with `order`/`cart`, **or** `cart clear`.
   → armed confirm (destructive): *"Poora order cancel kar doon? Haan ya na"* → haan →
   `setCart([])` + clear charges + clear selected offer, earcon + "Order cancel kar diya".
   Empty cart → "Cart pehle se khaali hai".
2. **Item named** ("\<item> cancel karo / hata do / nikaal do") → `remove_item` (existing
   `REMOVE_TRAILERS`), qty-aware, no confirm — removes that line. *(Already works; kept.)*
3. **Bare / "this item"** (`cancel karo` / `hata do` / `remove` / `ye cancel` /
   `yeh hata do` / `aakhri item hata do` / `last item cancel`, no item resolvable) →
   `remove_item` with `target: 'last'`. Client removes `h.lastCartItemId`, reads back
   "\<item> hata diya". Empty cart → "Cart khaali hai". *(New — today bare "cancel karo"
   falls through to the add-fallback and does nothing.)*

`intentToAction` `remove_item` may carry `target: 'last'`. Client `case 'remove_line'`
extends: if `target: 'last'`, resolve the line via `h.lastCartItemId`; else by `itemId`.

### 5. Add note

New note detection in `commandGrammar`, checked **before** the add-item fallback so
"pizza mein pyaaz mat" is not parsed as an item to add. Patterns:
- `<itemPhrase> mein|me|ke-saath|pe <instruction>` where `<instruction>` contains a note
  cue (`mat | bina | kam | zyada | extra | no | without | halka | tez`), **or**
- bare `note <instruction>` / `instruction <text>`.

Backend returns `{action:'add_note', itemPhrase, note}`; `posVoice.controller.js` passes
the phrase through (item resolution happens client-side against the live cart, same as
remove).

Client `case 'add_note'`:
- Resolve `itemPhrase` → cart line via `h.menuById` + cart membership. If none named,
  target the **last-added** line (`h.lastCartItemId`).
- `h.setLineNote(line, note)`; read back *"\<item> pe note: \<text>"*.
- No matching line and cart empty / item not in cart → "Woh item cart mein nahi hai".

## Files touched

**Server**
- `server/src/services/voice/commandGrammar.js` — settle `method` capture; `apply_offer`,
  `cancel_order`, `add_note` detection; full-order-cue check + bare/last-item remove,
  all ordered before remove-trailer and add-fallback.
- `server/src/services/voice/intentToAction.js` — carry `method` on `confirm_settle`;
  `target` on `remove_item`; new `apply_offer` / `cancel_order` / `add_note` actions.
- `server/src/controllers/posVoice.controller.js` — pass through offer phrase and note
  `{itemPhrase, note}` (no server-side menu resolution needed for these).
- Tests: `server/src/services/voice/__tests__/commandGrammar.test.js`,
  `.../intentToAction.test.js` — Hinglish variants, homophones, disambiguation ordering.

**Client**
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — `handleVoiceAction`: new
  `awaitingSettleRef` armed state; `case 'confirm_settle' | 'print' | 'apply_offer' |
  'cancel_order' | 'add_note'`; extend `case 'remove_line'` for `target:'last'`. Expose
  `setSelectedOfferId`, `offers`, `setLineNote`, `setCart`, `setCharges` on
  `handlersRef.current`.
- Tests: extend `client/src/pages/owner/voice/__tests__` (armed-settle sub-steps,
  read-backs, guards, offer/cancel/note dispatch). Follow the existing pattern of a pure
  logic helper where practical to keep dispatch unit-testable.

## Testing

TDD per capability:
1. **Grammar parse** — each new/changed intent with Hinglish spelling/accent variants and
   the cancel disambiguation matrix (single vs full vs bare/last).
2. **Intent→action** — action shape assertions (method, target, phrase/note pass-through).
3. **Client dispatch** — armed-settle method→confirm→`payAndPunch`, print alias,
   offer match/ambiguous/none, cancel single/last/full (+ armed confirm), note
   named/last/miss. Assert TTS read-backs and guard messages.
4. **Live-verify on Sip & Kush only** — real mic round-trip for a full order:
   add → apply offer → cancel one item → note → settle by voice. No punch/settle on any
   other live store.

## Out of scope

- Dine-in session settle by voice (no counter SettleSheet there).
- Split payment, loyalty redeem, manual discount by voice (stay on-screen).
- Cancelling an already-punched order (post-punch lifecycle).
- Estimate/pre-bill print without settling.
- LLM long-tail fallback for these intents (deterministic grammar only).
- On-device wake word (tracked separately as Phase B.next).

---

## Addendum B.2.1 — Quantity adjust (set qty + remove-N), 2026-07-17

Folded into the same branch. Driven by the live `VoiceMiss` log from the 07-17 Sip & Kush
pilot, where staff repeatedly tried to **correct a count** and it missed:
`"Cappuccino ki quantity ek kar do"`, `"ek rakho"`, `"ek hi rakho"`,
`"Cappuccino ek nikal do, ek rakho"`, `"Paneer sizzler chaar kar do"` (already-in-cart).

### 1. `set_quantity` — set a cart line to an absolute count

New floor intent, detected in a grammar pre-check placed with the other B.2 pre-checks
(before the fixed-command loops and the add fallback). **Explicit markers only** — this must
NOT change the existing, tested trailing-qty add (`"samosa chaar kar do"` = add 4) and must
not collide with `hold_order` (`"hold pe rakho"`):

- **`quantity` marker:** `"<item> ki quantity N (kar do)"`, `"<item> quantity N"`,
  `"quantity N kar do"` (no item → last line). itemPhrase = tokens before `ki`/`quantity`;
  `N` = first number after `quantity`.
- **number + `rakho` marker:** utterance ends in `rakho` / `hi rakho` / `rakhna` **and**
  contains a number. `"ek rakho"` / `"ek hi rakho"` → qty 1, last line;
  `"cappuccino do rakho"` → qty 2, item cappuccino. (`"hold pe rakho"` has no number →
  never matches; `hold_order` still wins.)

Bare `"<item> N kar do"` / `"<item> N"` with **no** `quantity`/`rakho` marker stays
`add_item` (unchanged, tested). Staff who want to *set* say `"quantity N"` or `"N rakho"`.

**Pipeline:** grammar produces `{ intent:'set_quantity', qty, itemPhrase }` → `toCommand`
already carries `qty`/`itemPhrase` → controller resolves the item like add
(`needsItem` extended to include `set_quantity`) → `intentToAction`:
- resolved item → `{ action:'set_qty', itemId, qty, resolvedName }`
- empty itemPhrase → `{ action:'set_qty', target:'last', qty }`
- ambiguous / unresolved → the same `clarify` shapes as add.

**Client `case 'set_qty'`:** target/itemId → find the cart line; set its quantity absolutely
via a new `setLineQty(line, qty)` helper (qty ≤ 0 removes the line). If an itemId isn't in
the cart, treat "set to N" as **add N** (graceful). Read back `"<item> N kar diya"`.

### 2. Remove-N — honor quantity on remove (decrement, not delete)

Purely a client fix — the grammar/action already carry `qty` on `remove_item`
(`"do cappuccino nikaal do"` → `{ action:'remove_line', itemId, qty:2 }`), but the client
currently deletes the **whole** line. Extend `case 'remove_line'`: when
`0 < action.qty < line.quantity`, `setLineQty(line, line.quantity - qty)` and read back
`"N <item> hata diya"`; otherwise remove the whole line as today. `target:'last'` and
no-qty removes are unchanged.

### New client helper

`setLineQty(cartLine, qty)` in `OrderScreen.jsx` (next to `setLineNote`): sets the matched
line's `quantity` to `qty` absolutely; `qty <= 0` drops the line. Exposed on `handlersRef`.

### Out of scope (follow-on polish)

- `"aur ek"` / `"ek aur"` (add one more) and Gujarati verb forms (`karto`/`karita`) — a
  separate small pass; not part of this quantity-adjust slice.
- Setting quantity on a specific picker/variant line when the same item has several lines
  (targets the first matching line for now).
