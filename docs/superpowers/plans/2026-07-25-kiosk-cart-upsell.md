# Kiosk Cart Upsell — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add a "You might also like" strip to the kiosk cart, fed by the existing whole-cart upsell endpoint, on both kiosk modes. No new backend.

**Architecture:** `UpsellStrip` (presentational) + `CartScreen` props + `KioskApp` fetch/add. A pure `cartItemIds` helper is the tested seam; heavy `KioskApp` wiring is parse-checked + guarded by the kiosk suite.

**Tech Stack:** React + Vite (customer-pwa); vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-kiosk-cart-upsell-design.md`

## Global Constraints

- Both kiosk modes; strip hidden when suggestions empty. Icons inline SVG, never emoji.
- Fail-soft fetch (`[]`); never block cart/checkout. `trackUpsell` fire-and-forget.
- `mode` behavior otherwise unchanged; kiosk suite is the regression guard.
- Test runner: `nvm use 22 && npx vitest run <file>` from `customer-pwa/`.

## Exact anchors (verified)

- `customer-pwa/src/api.js` — `getUpsellCheckoutSuggestions(rid, cartItemIds)` → array of `{menuItemId,name,price,imageUrl}`; `trackUpsell(rid,{suggestedItemId,source})`.
- `customer-pwa/src/kiosk/screens/CartScreen.jsx` — signature ~line 64; sticky footer starts ~line 208 (`border-t border-stone-200`); insert the strip just before it.
- `customer-pwa/src/kiosk/KioskApp.jsx` — cart stage render (`case 'cart'`), `menuItemsById`, `setOpenItem`, `cart` (`useKioskCart`, `items[].itemId`).

---

## Task 1: `UpsellStrip` + `cartItemIds` helper

**Files:** Create `customer-pwa/src/kiosk/screens/UpsellStrip.jsx`; add `cartItemIds` to `customer-pwa/src/kiosk/kioskMode.js`. Test `customer-pwa/src/kiosk/__tests__/upsellStrip.test.jsx` + extend `kioskMode.test.js`.

**Interfaces:**
- `cartItemIds(items)` → distinct `itemId`s (`[...new Set((items||[]).map(i=>i.itemId).filter(Boolean))]`).
- `UpsellStrip({ suggestions, onAdd })` → null when empty; else heading + up to 3 cards (name·₹price·Add) → `onAdd(menuItemId)`.

- [ ] **Step 1: Failing tests**
```jsx
// upsellStrip.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import UpsellStrip from '../screens/UpsellStrip.jsx';
it('renders suggestions and fires onAdd', () => {
  const onAdd = vi.fn();
  render(<UpsellStrip suggestions={[{menuItemId:'m1',name:'Fries',price:60}]} onAdd={onAdd} />);
  expect(screen.getByText('Fries')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Fries'));
  expect(onAdd).toHaveBeenCalledWith('m1');
});
it('renders nothing when empty', () => {
  const { container } = render(<UpsellStrip suggestions={[]} onAdd={()=>{}} />);
  expect(container).toBeEmptyDOMElement();
});
```
```js
// kioskMode.test.js — add
import { cartItemIds } from '../kioskMode.js';
describe('cartItemIds', () => {
  it('distinct item ids', () => expect(cartItemIds([{itemId:'a'},{itemId:'a'},{itemId:'b'}])).toEqual(['a','b']));
  it('empty safe', () => expect(cartItemIds()).toEqual([]));
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**
`kioskMode.js`:
```js
export function cartItemIds(items) {
  return [...new Set((items || []).map((i) => i.itemId).filter(Boolean))];
}
```
`UpsellStrip.jsx` (presentational; returns `null` when `!suggestions?.length`; heading "You might also like"; horizontal-scroll row of `suggestions.slice(0,3)` cards, each a `<button onClick={() => onAdd(s.menuItemId)}>` with image/name/₹price + an "Add" pill; inline SVG only).

- [ ] **Step 4: Run → PASS.**  **Step 5: Commit** `feat(kiosk): UpsellStrip + cartItemIds helper`.

## Task 2: `CartScreen` renders the strip

**Files:** Modify `customer-pwa/src/kiosk/screens/CartScreen.jsx`. Test `customer-pwa/src/kiosk/__tests__/cartUpsell.test.jsx`.

**Interfaces:** `CartScreen` accepts `upsellSuggestions` + `onAddUpsell`; renders `<UpsellStrip>` just above the sticky footer.

- [ ] **Step 1: Failing test** — render `CartScreen` (minimal cart props) with `upsellSuggestions=[{menuItemId:'m1',name:'Fries',price:60}]` + `onAddUpsell` and assert "Fries" is present and clicking it fires `onAddUpsell('m1')`; with `upsellSuggestions=[]` assert "Fries" absent.
  (Provide the CartScreen required props minimally — `cart={{items:[],count:0,total:0}}`, `tip=0`, handlers as no-ops.)

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** — add `upsellSuggestions = []`, `onAddUpsell` to the signature; `import UpsellStrip from './UpsellStrip.jsx'`; render `<UpsellStrip suggestions={upsellSuggestions} onAdd={onAddUpsell} />` immediately before the sticky-footer `<div ... border-t border-stone-200 ...>` (~line 208), inside the same flex column so it sits above the totals.

- [ ] **Step 4: Run → PASS.**  **Step 5: Commit** `feat(kiosk): render upsell strip in CartScreen`.

## Task 3: `KioskApp` fetch + add wiring

**Files:** Modify `customer-pwa/src/kiosk/KioskApp.jsx`. Verified by parse-check + kiosk suite.

**Interfaces:** KioskApp fetches checkout suggestions on the cart stage and passes `upsellSuggestions` + `onAddUpsell` to `CartScreen`.

- [ ] **Step 1: Import** `getUpsellCheckoutSuggestions`, `trackUpsell` (api) and `cartItemIds` (extend the existing `./kioskMode.js` import). Add state `const [upsell, setUpsell] = useState([]);`.

- [ ] **Step 2: Fetch effect** — memoize the id list and fetch when on the cart stage:
```js
const cartIds = useMemo(() => cartItemIds(cart.items), [cart.items]);
useEffect(() => {
  if (stage !== 'cart' || !restaurantId || cartIds.length === 0) { setUpsell([]); return; }
  let cancelled = false;
  getUpsellCheckoutSuggestions(restaurantId, cartIds)
    .then((list) => { if (!cancelled) setUpsell(Array.isArray(list) ? list : []); })
    .catch(() => { if (!cancelled) setUpsell([]); });
  return () => { cancelled = true; };
}, [stage, restaurantId, cartIds]);
```

- [ ] **Step 3: Add handler + wire CartScreen:**
```js
const onAddUpsell = useCallback((menuItemId) => {
  const item = menuItemsById[menuItemId];
  if (item) {
    if (item.priceVariants?.length || item.modifierGroups?.length) setOpenItem(item);
    else cart.add(item, { qty: 1 });
  }
  trackUpsell(restaurantId, { suggestedItemId: menuItemId, source: 'checkout_upsell' });
}, [menuItemsById, cart, restaurantId]);
```
Pass `upsellSuggestions={upsell}` + `onAddUpsell={onAddUpsell}` to `<CartScreen ...>`. (Note: opening `ItemSheet` from the cart stage — the cart stage doesn't currently render `ItemSheet`; add an `{openItem && <ItemSheet .../>}` to the cart stage mirroring the menu stage, OR for cart-upsell keep it simple and always `cart.add` with the base variant. **Decision: keep simple — cart.add base for upsell adds**; a full customize-from-cart is a later polish. Implement `onAddUpsell` as `cart.add(item,{qty:1})` + track, dropping the ItemSheet branch to avoid adding sheet plumbing to the cart stage.)

- [ ] **Step 4: Parse-check + kiosk suite:**
```
./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null && nvm use 22 && npx vitest run src/kiosk/__tests__/
```
Expected: parse OK; suite green.

- [ ] **Step 5: Commit** `feat(kiosk): wire cart upsell fetch + add in KioskApp`.

---

## Self-Review

- **Spec coverage:** strip → T1; CartScreen render → T2; fetch/add + track → T3. ✅
- **Simplification noted:** upsell adds use `cart.add` base variant (no ItemSheet from the cart stage) — recorded in T3 as a deliberate scope trim; a customize-from-cart-upsell is a future polish. Update the spec's "Add" note to match.
- **Both modes / no backend:** strip is mode-agnostic; endpoint self-gates; only reused. ✅
- **Testable seams:** `UpsellStrip` + `cartItemIds` unit-tested; `CartScreen` render tested; KioskApp wiring parse-checked + kiosk-suite-guarded. ✅
- **Fail-soft:** fetch → `[]`; track fire-and-forget; missing map entry no-op. ✅
