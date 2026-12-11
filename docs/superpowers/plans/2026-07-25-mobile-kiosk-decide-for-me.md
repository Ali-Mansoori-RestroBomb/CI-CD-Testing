# Mobile-Kiosk "Decide for me" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add top-of-menu **✨ Suggest me** (mood, both kiosk modes, plan-gated) and **↺ Your usual** (reorder, phone-kiosk only, repeat-gated) chips to the kiosk, reusing the mood engine + repeat-customer lookup.

**Architecture:** `getKioskConfig` exposes `moodEnabled`/`repeatCustomerEnabled`/`moodPresets`. `MenuScreen` renders a gated chip row; `KioskApp` owns the two flows — mood via a new `MoodSheet` + `getMoodSuggestions`, usual via `identifyCustomer` + device phone + a `UsualSheet`. Pure helpers (`resolveUsual`) are the tested seams; heavy `KioskApp` wiring is parse-checked + guarded by the existing kiosk suite.

**Tech Stack:** Node/Express (server); React + Vite (customer-pwa); server tests = vitest+supertest; pwa tests = vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-mobile-kiosk-decide-for-me-design.md`

## Global Constraints

- Phone mode gets both chips; wall-tablet gets **✨ Suggest me only** (mood isn't personal). "Your usual" is phone-only.
- All fetches fail-soft; the plain menu always works. Icons inline SVG, never emoji.
- `mode="tablet"` behavior unchanged except the (gated) Suggest-me chip; existing kiosk suite is the guard.
- Test runners: server `MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run <f>`; pwa `nvm use 22 && npx vitest run <f>`.

## Exact anchors (verified)

- Server: `public.controller.js getKioskConfig` (both return branches carry `selfOrderPaymentMode`/`selfOrderExperience`); `hasPlanFeature` imported; `PRD_MOODS`+`MOOD_LABELS` in `server/src/services/moodPresets.service.js`.
- Mood API: `getMoodSuggestions(rid,{mood,customMood})` → `{ suggestions:[{menuItemId,name,price,imageUrl,reason}] }` (`customer-pwa/src/api.js`).
- Usual API: `identifyCustomer(rid,{phone,name})` → `{ brain:{ last_order_items:[...] } }` (`customer-pwa/src/api.js`).
- Device identity: `loadCustomerForRestaurant`/`saveCustomerForRestaurant` (`customer-pwa/src/orderStorage.js`).
- Kiosk: `useKioskConfig` (config read by `KioskApp`), `useKioskCart.add(item,{variantKey,variantLabel,addOns,qty})`, `KioskApp.menuItemsById`, `setOpenItem` (opens `ItemSheet`), `MenuScreen` (`customer-pwa/src/kiosk/screens/MenuScreen.jsx`).

---

## Task 1: Kiosk config exposes flags + mood presets (server)

**Files:** Modify `server/src/controllers/public.controller.js`. Test `server/src/controllers/__tests__/kioskConfigDecide.test.js`.

**Interfaces:** `getKioskConfig` adds `moodEnabled`, `repeatCustomerEnabled` (booleans via `hasPlanFeature`), `moodPresets` (`[{mood,label}]`) to BOTH return branches.

- [ ] **Step 1: Failing test**
```js
test('kiosk-config exposes mood/repeat flags + presets', async () => {
  // seed a restaurant with mood + repeatCustomer plan features on
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.moodEnabled).toBe(true);
  expect(res.body.repeatCustomerEnabled).toBe(true);
  expect(Array.isArray(res.body.moodPresets)).toBe(true);
  expect(res.body.moodPresets[0]).toHaveProperty('mood');
  expect(res.body.moodPresets[0]).toHaveProperty('label');
});
```
(Use `plan: { tier:'custom', isActive:true, featureOverrides:{ kioskMode:true, mood:true, repeatCustomer:true } }`.)

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** — import at top of `public.controller.js`:
```js
import { PRD_MOODS, MOOD_LABELS } from '../services/moodPresets.service.js';
```
In `getKioskConfig`, after computing `selfOrderExperience`, add:
```js
    const moodEnabled = hasPlanFeature(restaurant, 'mood');
    const repeatCustomerEnabled = hasPlanFeature(restaurant, 'repeatCustomer');
    const moodPresets = PRD_MOODS.map((m) => ({ mood: m, label: MOOD_LABELS[m] || m }));
```
Add `moodEnabled, repeatCustomerEnabled, moodPresets` to BOTH the `{ enabled:false, ... }` and the main `res.json({...})`.
(The `.select(...)` already pulls `plan`; confirm `hasPlanFeature` reads `restaurant.plan` — it does elsewhere in this file.)

- [ ] **Step 4: Run → PASS.**  **Step 5: Commit** `feat(kiosk): expose mood/repeat flags + presets in kiosk-config`.

## Task 2: `MoodSheet` component

**Files:** Create `customer-pwa/src/kiosk/screens/MoodSheet.jsx`. Test `customer-pwa/src/kiosk/__tests__/moodSheet.test.jsx`.

**Interfaces:** `MoodSheet({ presets, suggestions, loading, onPick, onCraving, onAddItem, onClose })` — top-anchored 80vh sheet; preset chips (`presets[].label` → `onPick(preset.mood)`); a craving text box + submit → `onCraving(text)`; `suggestions` list (`name · ₹price · reason`, tappable → `onAddItem(menuItemId)`); loading + empty states. Inline SVG.

- [ ] **Step 1: Failing test**
```jsx
it('renders presets and fires onPick', () => {
  const onPick = vi.fn();
  render(<MoodSheet presets={[{mood:'comfort_food',label:'Comfort'}]} suggestions={[]} onPick={onPick} onCraving={()=>{}} onAddItem={()=>{}} onClose={()=>{}} />);
  fireEvent.click(screen.getByText('Comfort'));
  expect(onPick).toHaveBeenCalledWith('comfort_food');
});
it('renders suggestions with reason and adds', () => {
  const onAddItem = vi.fn();
  render(<MoodSheet presets={[]} suggestions={[{menuItemId:'m1',name:'Pad Thai',price:180,reason:'warm & filling'}]} onPick={()=>{}} onCraving={()=>{}} onAddItem={onAddItem} onClose={()=>{}} />);
  expect(screen.getByText('Pad Thai')).toBeInTheDocument();
  expect(screen.getByText(/warm & filling/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('Pad Thai'));
  expect(onAddItem).toHaveBeenCalledWith('m1');
});
it('craving submit fires onCraving', () => {
  const onCraving = vi.fn();
  render(<MoodSheet presets={[]} suggestions={[]} onPick={()=>{}} onCraving={onCraving} onAddItem={()=>{}} onClose={()=>{}} />);
  fireEvent.change(screen.getByPlaceholderText(/craving/i), { target: { value: 'something cheesy' } });
  fireEvent.click(screen.getByTestId('mood-craving-submit'));
  expect(onCraving).toHaveBeenCalledWith('something cheesy');
});
```

- [ ] **Step 2: Run → FAIL.**  **Step 3: Implement** `MoodSheet.jsx` (presentational, matches `ItemSheet` container styling). **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): MoodSheet (preset moods + craving)`.

## Task 3: Chip row in `MenuScreen`

**Files:** Modify `customer-pwa/src/kiosk/screens/MenuScreen.jsx`. Test `customer-pwa/src/kiosk/__tests__/menuDecideChips.test.jsx`.

**Interfaces:** `MenuScreen` accepts `showSuggestMe`, `showYourUsual`, `onSuggestMe`, `onYourUsual`. Renders a chip row above the grid when either is true; each chip fires its callback. Neither → no row.

- [ ] **Step 1: Failing test** — render `MenuScreen` (mock its data props minimally) with `showSuggestMe`/`showYourUsual` and assert chips present + click fires callback; with both false assert `queryByTestId('kiosk-decide-chips')` is null. (If `MenuScreen` is heavy to mount, extract a pure `decideChips(showSuggestMe, showYourUsual)` → array of chip descriptors and test that + parse-check the render.)

- [ ] **Step 2: Run → FAIL.**  **Step 3: Implement** — add the props + a `data-testid="kiosk-decide-chips"` row with the two buttons (inline SVG ✨ / ↺). **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): decide-for-me chip row in MenuScreen`.

## Task 4: Mood flow wired into `KioskApp`

**Files:** Modify `customer-pwa/src/kiosk/KioskApp.jsx`. Test: none new (contract via Task 2 + parse-check + kiosk suite).

**Interfaces:** `KioskApp` renders the mood chip (`config.moodEnabled`), owns `showMoodSheet`/`moodSuggestions`/`moodLoading`; `onPick(mood)`/`onCraving(text)` call `getMoodSuggestions(restaurantId, {mood}|{customMood})`; `onAddItem(menuItemId)` → `const item = menuItemsById[id]; if variants/modifiers → setOpenItem(item) else cart.add(item,{qty:1})`.

- [ ] **Step 1:** Import `getMoodSuggestions` (api) + `MoodSheet`. Add state + handlers. Pass `showSuggestMe={config?.moodEnabled}` + `onSuggestMe={() => setShowMoodSheet(true)}` to `MenuScreen`; render `<MoodSheet .../>` when `showMoodSheet`.
- [ ] **Step 2:** Implement `onAddItem`: resolve `menuItemsById[id]`; if `item.priceVariants?.length || item.modifierGroups?.length` → `setOpenItem(item)` (existing customization path) else `cart.add(item, { qty: 1 })`. Fetch errors → set an empty-suggestions + a soft message.
- [ ] **Step 3:** Parse-check + kiosk suite green:
  `./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null && nvm use 22 && npx vitest run src/kiosk/__tests__/`
- [ ] **Step 4: Commit** `feat(kiosk): wire mood suggestions into KioskApp`.

## Task 5: "Your usual" wired into `KioskApp` (phone only)

**Files:** Modify `customer-pwa/src/kiosk/KioskApp.jsx`; Create `customer-pwa/src/kiosk/screens/UsualSheet.jsx`; add pure helper to `customer-pwa/src/kiosk/kioskMode.js`. Test `customer-pwa/src/kiosk/__tests__/resolveUsual.test.js` + `usualSheet.test.jsx`.

**Interfaces:**
- `resolveUsual(identifyResult)` → `identifyResult?.brain?.last_order_items?.length ? identifyResult.brain.last_order_items : null` (pure).
- `UsualSheet({ items, onAddAll, onClose })` — lists last-order items, "Add all" → `onAddAll()`; a "some items unavailable" note when passed `unavailableCount>0`.
- `KioskApp` (phone mode): on menu stage, `loadCustomerForRestaurant(restaurantId)` → if phone, `identifyCustomer(...)` → `resolveUsual` → set `usual` + `showYourUsual`. `onYourUsual`: `usual` present → open `UsualSheet`; else open a phone prompt → `identifyCustomer` → `saveCustomerForRestaurant` + open sheet. `onAddAll` → for each item resolve `menuItemsById[item.menuItemId]`, `cart.add` the available ones.

- [ ] **Step 1: Failing tests** for `resolveUsual` (has items → array; empty/missing → null) and `UsualSheet` (renders items + Add-all fires).
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** the helper + `UsualSheet` + the `KioskApp` wiring (phone-only guards on `mode === 'phone'`; the chip only shows when `config?.repeatCustomerEnabled` AND a `usual` is resolved).
- [ ] **Step 4:** Helper/UsualSheet tests PASS; `KioskApp` parse-check + full kiosk suite green.
- [ ] **Step 5: Commit** `feat(kiosk): your-usual reorder in phone kiosk`.

---

## Self-Review

- **Spec coverage:** config flags/presets → T1; mood UI → T2, wiring → T4; chips → T3; usual → T5. ✅
- **Bifurcation:** Suggest-me gated by `config.moodEnabled` (both modes); Your-usual gated by `mode==='phone' && config.repeatCustomerEnabled && usual` → T4/T5. ✅
- **Reuse, no new backend:** `getMoodSuggestions` + `identifyCustomer` unchanged; only two flags + preset list added to config (T1). ✅
- **Testable seams:** `MoodSheet`/`UsualSheet` (presentational) + `resolveUsual` (pure) are unit-tested; heavy `KioskApp` wiring is parse-checked and guarded by the existing kiosk suite — flagged honestly in T4/T5. ✅
- **Type consistency:** suggestion `menuItemId` used in T2/T4; `moodPresets` `{mood,label}` in T1/T2; `last_order_items[].menuItemId` in T5. ✅
- **Fail-soft:** every fetch has a soft fallback; the plain menu is always usable. ✅
