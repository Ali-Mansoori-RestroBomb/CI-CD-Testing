# Fast POS — Mobile Usability + Customer Info Relocation + Owner Toggle

**Date:** 2026-04-20
**Scope:** `client/src/pages/owner/QsrPosPage.jsx` (used by **cafe** and **qsr** segments)
**Status:** Draft — awaiting user questions before execution

---

## 1. Problem statement (from user)

1. **Fast POS is unusable on mobile** — the layout is desktop-only; a cashier cannot punch orders on a phone or narrow tablet.
2. **Customer name + phone live at the bottom of the screen** — on a laptop this sits below the cart and is ignored; user calls it "useless." Customer capture is the single highest-value data point we collect, so it deserves a prominent home.
3. **Customer capture is always-on, even though it's "optional."** Some owners don't want it on screen at all (high-volume cafés, walk-in counters where it just slows staff down). Needs an owner-controlled on/off switch in Settings.

---

## 2. Current state (what exists today)

### Page: `client/src/pages/owner/QsrPosPage.jsx` (496 lines)

**Layout skeleton:**
```
┌─────────────────────────────────────────────────┐  h-screen
│ Top bar: "Quick POS" / "Configure Layout" tabs  │  shrink-0
├─────────────────────────────────────────────────┤
│ Category chips (horizontal scroll)              │  shrink-0
├─────────────────────────────────────────────────┤
│ Frequent-items strip (yellow, optional)         │  shrink-0
├───────────────────────────┬─────────────────────┤
│                           │  Cart (w-80 fixed)  │  flex-1
│ Menu grid                 │  ─ items            │
│ (2/3/4 cols responsive)   │  ─ Total            │
│                           │  ─ Spot|Takeaway    │
│                           │  ─ Table picker     │
│                           │  ─ Place Order btn  │
├───────────────────────────┴─────────────────────┤
│ Customer name [flex-1] · Phone [w-40]           │  shrink-0 (BOTTOM)
└─────────────────────────────────────────────────┘
```

**Concrete mobile-hostile choices:**
- `flex h-screen flex-col` with inner `flex min-h-0 flex-1` (horizontal) — cart sits right of grid at every viewport (line 307, 331).
- Cart sidebar is `w-80 shrink-0` → 320 px stolen from grid on a 360 px phone leaves almost nothing.
- Customer row is its own `shrink-0` bar at the bottom (lines 444–461) — pushed off-screen on short phones, and on laptops it's a dead zone below eye-line.
- Keyboard shortcuts (1–9, Tab, Enter, Esc, F1) are desktop-only — never disabled on touch, no equivalent touch affordance.
- Modal (`variantModal`) is `w-80` fixed → overflows on narrow phones.
- `getLabels(segment)` already handles cafe vs qsr language (Spot / Counter / Table).

**Customer info state:**
```js
const [customerName, setCustomerName] = useState('');
const [customerPhone, setCustomerPhone] = useState('');
```
Always rendered, always sent in `placeOrder` payload if non-empty (lines 126–127).

**Plan gating:** `hasPlanFeature(restaurant, 'fastPos')` — unchanged.

### Backend

- **Model** (`server/src/models/Restaurant.js:63`): `settings` is a flat object that already holds `fastPosFlow` (flow-builder tree, line 164). No `settings.fastPos` grouping yet.
- **Update endpoint** (`server/src/controllers/restaurant.controller.js:138`): `PATCH /restaurants/me` already merges `req.body.settings` into `current.settings`. So adding a new field is just a schema line + a UI control; no new controller work.
- **Order payload** (`server/src/controllers/order.controller.js:649`): `createManualOrder` already accepts optional `customerName` / `customerPhone`. No server change needed for the capture toggle — the client just chooses whether to show the inputs.

### Settings page (`client/src/pages/owner/SettingsPage.jsx`)

- Has a `restaurant.segment === 'qsr'` conditional card (line 197) and a "Dine-in table sessions" card. A "Fast POS" card fits cleanly alongside, visible for both cafe **and** qsr.

---

## 3. Goals & non-goals

**Goals**
1. Fast POS works one-handed on a phone (360 px) and comfortably on a 7" tablet — it must stay efficient on desktop too (current cashier workflow).
2. Customer name + phone surface above the fold with a clear visual weight.
3. Owner can disable customer capture entirely from Settings; when disabled, the inputs and storage round-trip disappear.
4. Keyboard shortcuts stay on desktop; touch users never see them but still get fast tap UX.

**Non-goals**
- No new POS features (combos, discounts, held orders, split bills) — pure usability pass.
- No change to `TreeFlowBuilder` / `fastPosFlow` (unrelated).
- No change to order model or backend business logic beyond the one new setting field.
- No change to cafe/qsr table-picker, spot/takeaway toggle, or variant flow.

---

## 4. Design

### 4.1 Responsive layout — "cart-as-sheet" pattern

Philosophy: at mobile widths, the cart is a **bottom sheet** that slides up on demand; at ≥`md` (768 px) it's the familiar right sidebar. Menu grid is always the primary real estate.

**Breakpoints** (Tailwind defaults):
- `< md` (< 768 px) — mobile: cart collapsed into a sticky footer bar with item count + total + "View cart" button. Tapping expands into a full-height sheet overlay; menu grid stays scrollable behind it.
- `≥ md` — current side-by-side layout kept, minor polish.

**Mobile structure:**
```
┌────────────────────────────┐
│ Tabs                       │
├────────────────────────────┤
│ Customer row (if enabled)  │ ← NEW position, always visible
├────────────────────────────┤
│ Category chips             │
│ Frequent strip (optional)  │
├────────────────────────────┤
│                            │
│ Menu grid                  │ ← full width, 2 cols
│                            │
├────────────────────────────┤
│ 🛒 3 items · ₹620 [Cart ▲] │ ← sticky footer (fixed bottom)
└────────────────────────────┘
       ↑ tap opens sheet
┌────────────────────────────┐
│ Cart sheet (slides up)     │
│  list + qty + Total        │
│  Spot|Takeaway + picker    │
│  [ Place Order ]           │
└────────────────────────────┘
```

**Menu grid cols:** `grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4` (today it's `2 / sm:3 / lg:4` — tighten the jump so tablets get 3 cols).

**Tile size:** reduce `p-4` to `p-3 sm:p-4`; keep the numbered badge but hide on mobile (`hidden sm:inline`).

**Variant modal:** change `w-80` to `w-[90vw] max-w-sm` so it fits on any device.

**Place Order success (`tokenFlash`):** current full-screen green works on mobile — just reduce `text-8xl` to `text-7xl sm:text-8xl`.

**Kitchen-printer-style safe areas:** add `pb-safe` / `env(safe-area-inset-bottom)` on the sticky footer so it clears iOS home indicator.

### 4.2 Customer info — new home at the top

Render a single compact row immediately below the tabs:

```jsx
<div className="shrink-0 border-b bg-white px-3 py-2">
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
    <input
      type="text"
      placeholder="Customer name"
      className="flex-1 rounded-lg border px-3 py-2 text-sm"
    />
    <input
      type="tel"
      placeholder="Phone (optional)"
      className="rounded-lg border px-3 py-2 text-sm sm:w-44"
      inputMode="tel"
    />
  </div>
</div>
```

Rationale:
- Top-of-screen = universally seen first.
- Stacks vertically on very narrow phones (`< sm`), keeps inline at ≥640 px.
- `inputMode="tel"` triggers numeric keyboard on mobile.
- Delete the bottom bar (lines 444–461) entirely; state stays in the parent component so both breakpoints share it.
- When disabled by owner toggle, this entire block is omitted — no wasted pixels.

Keep "Customer name" as the main label (not "optional") to reinforce the user's framing that this is the most valuable capture; phone remains labelled "(optional)" because some walk-ins decline.

### 4.3 New owner setting — `settings.fastPos.captureCustomer`

**Model change** (`server/src/models/Restaurant.js`, inside the `settings` block, near the existing `fastPosFlow`):
```js
fastPos: {
  captureCustomer: { type: Boolean, default: true },
},
```

Grouping under `fastPos` (not flat) leaves room for future Fast-POS-specific settings (e.g. `showKeyboardHints`, `defaultOrderMode`) without polluting the top-level `settings` namespace. Does not collide with existing `fastPosFlow` — that stays as-is to preserve backward compatibility with the flow-builder API.

**Controller:** already handled by the generic `PATCH /restaurants/me` merge at `restaurant.controller.js:138`. No code change.

**Settings UI** (`client/src/pages/owner/SettingsPage.jsx`): new card, visible when `hasPlanFeature(restaurant, 'fastPos')`:

```jsx
<Card className="mb-6">
  <h2>Fast POS</h2>
  <p>Counter-style quick order screen (cafe + QSR).</p>
  <Toggle
    label="Capture customer name & phone"
    description="Show a name + phone row at the top of Fast POS. Turn off for high-volume counters where typing slows staff down."
    checked={captureCustomer}
    onChange={(val) => savePatch({ settings: { fastPos: { captureCustomer: val } } })}
  />
</Card>
```

(Use the same Card / Button / Input primitives as the rest of the page — there is no shared Toggle yet, so we either add a simple one or use a labelled checkbox matching existing patterns.)

**Default:** `true` — matches today's behaviour so existing cafes/QSRs see no change until they opt out.

### 4.4 QsrPosPage integration

```js
const captureCustomer = restaurant?.settings?.fastPos?.captureCustomer ?? true;
```

- When `false`: skip the customer row entirely and keep `customerName` / `customerPhone` empty; the order payload already ignores empty values.
- Keep the state hooks even when disabled so we don't re-mount inputs if the owner flips the setting mid-session (rare but cheap).

---

## 5. File change list

| File | Change |
|------|--------|
| `server/src/models/Restaurant.js` | Add `settings.fastPos.captureCustomer` field (default true) |
| `client/src/pages/owner/QsrPosPage.jsx` | Relocate customer row to top; replace horizontal cart with responsive sheet; tighten mobile tile sizes; fix variant modal width; read `captureCustomer` setting |
| `client/src/pages/owner/SettingsPage.jsx` | Add "Fast POS" card with the capture-customer toggle (plan-gated) |
| `CLAUDE.md` | Note the new setting + updated Fast POS layout in the appropriate section (per the `feedback_update_claudemd` rule) |

**No new files.** No new API routes. No migration script needed (default value covers existing docs on first read).

---

## 6. Build sequence

Phase 1 — **Settings plumbing** (backend + Settings UI, shippable independently)
1. Add `settings.fastPos.captureCustomer` to the Mongoose schema.
2. Add the Fast POS card + toggle to `SettingsPage.jsx`.
3. Verify PATCH round-trip in dev.

Phase 2 — **Customer row relocation** (no layout overhaul yet)
4. In `QsrPosPage.jsx`, move the customer row from the bottom bar to directly under the tabs.
5. Read `captureCustomer` from restaurant settings; conditionally render.
6. Delete the old bottom bar.

Phase 3 — **Responsive layout**
7. Switch the horizontal `flex` split to `md:flex md:flex-row`, stack on mobile.
8. Add the sticky mobile cart footer + slide-up sheet.
9. Adjust grid cols, tile padding, variant modal width.
10. Add `inputMode="tel"` and safe-area padding.

Phase 4 — **Polish & QA**
11. Manual test on iPhone SE (320 px), standard phone (390 px), 7" tablet, desktop.
12. Verify keyboard shortcuts still work on desktop and are silent on touch.
13. Verify cafe spot-picker still reachable in the mobile sheet.
14. Update CLAUDE.md.

Each phase is one PR — independent, reviewable, reversible.

---

## 7. Risks & open questions

**Risks**
- Mobile sheet pattern is new in this codebase — easy to get wrong (scroll-lock, focus trap, back-button handling). Will keep it dead-simple: a fixed-position overlay with a backdrop; no focus trap (staff users, short-lived).
- Changing the horizontal `flex` could regress desktop spacing — the cart being `w-80 md:flex` keeps desktop identical.
- Onscreen keyboard on mobile will cover the customer row unless we ensure it's above the fold — that's why placing it at the top is critical (phone keyboard pushes page up; top input still reachable with a small scroll).

**Open questions (for user)**
1. **Customer info placement preference** — top under the tabs (proposed) or as a collapsible panel attached to the cart? Top is more visible; panel saves a sliver of vertical space.
2. **Default for the new toggle** — on (proposed, matches today) or off? On preserves current behaviour; off would be a UX message that capture is opt-in.
3. **QSR-only vs cafe + qsr** — the setting applies to both because both use `QsrPosPage`. Confirm or scope to one segment.
4. **Kitchen/cashier roles** — today the POS is owner/manager/supervisor. Should the new toggle also be writable by `manager`, or owner-only? (Matches Settings page conventions either way.)
5. **Keyboard shortcut banner** — today shortcuts are undocumented in the UI. Worth adding a small "?" hint now that non-desktop users will also see the page, or leave as-is?

---

## 8. Out of scope (explicitly deferred)

- Offline mode / queued orders when network is flaky (different project).
- Bill-splitting, holds, voids, item-level discounts.
- Separate cafe vs QSR code paths — today they share `QsrPosPage` and that's fine.
- Barcode / card-reader integration.
- Kiosk mode is unrelated (separate `/kiosk` route).
