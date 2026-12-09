# Kiosk Post-Order Engagement — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A post-order engagement card on the kiosk token screen — loyalty preview, WhatsApp-ready reassurance, and "Join WhatsApp for offers" opt-in — all reusing existing engines via three new kiosk-config flags + the existing `recordScan`.

**Architecture:** `getKioskConfig` exposes `loyaltyEnabled`/`loyaltyEarnPer100`/`whatsappAlertsEnabled`/`marketingOptInEnabled`. Pure `loyaltyPreview` + a `recordMarketingScan` api helper are the tested seams. `TokenScreen` renders the card from props; `KioskApp` computes the props + wires opt-in.

**Tech Stack:** Node/Express (server); React + Vite (customer-pwa). Server tests = vitest+supertest; pwa tests = vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-kiosk-post-order-engagement-design.md`

## Global Constraints

- Reuse only — no new backend logic beyond surfacing flags. Icons inline SVG, never emoji.
- Every part flag/phone-gated; card hidden when all parts off. Opt-in is best-effort (never blocks).
- Both kiosk modes. `mode` behavior otherwise unchanged; kiosk suite is the guard.
- Test runners: server `MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run <f>`; pwa `nvm use 22 && npx vitest run <f>`.

## Exact anchors (verified)

- Server: `public.controller.js getKioskConfig` (both branches carry the selfOrder/mood flags); `hasPlanFeature` imported; loyalty `settings.loyalty.{enabled,earnPointsPer100}`; `settings.whatsappOrderAlerts`; `marketingKit` plan feature.
- Marketing opt-in: `POST /public/restaurants/:id/marketing/scan` → `recordScan({ phone, name, whatsappOptIn, surface })`.
- Kiosk: `TokenScreen` (`customer-pwa/src/kiosk/screens/TokenScreen.jsx`) props `{token,paid,amount,autoResetSeconds,onReset,onOrderMore}`; `KioskApp` token render (~`case 'token'`), `placedOrder.total`, `customer.{name,phone}`, `config`, `resetToAttract`.

---

## Task 1: Kiosk config — engagement flags (server)

**Files:** Modify `server/src/controllers/public.controller.js`. Test `server/src/controllers/__tests__/kioskConfigEngagement.test.js`.

**Interfaces:** `getKioskConfig` adds `loyaltyEnabled`, `loyaltyEarnPer100`, `whatsappAlertsEnabled`, `marketingOptInEnabled` to both branches.

- [ ] **Step 1: Failing test**
```js
test('kiosk-config exposes engagement flags', async () => {
  // seed plan featureOverrides: { kioskMode, loyaltyProgram:true, marketingKit:true }
  // settings: { kiosk:{enabled:true}, loyalty:{enabled:true, earnPointsPer100:5}, whatsappOrderAlerts:true }
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.loyaltyEnabled).toBe(true);
  expect(res.body.loyaltyEarnPer100).toBe(5);
  expect(res.body.whatsappAlertsEnabled).toBe(true);
  expect(res.body.marketingOptInEnabled).toBe(true);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** — extend the `.select(...)` in `getKioskConfig` to include `settings.loyalty settings.whatsappOrderAlerts` (confirm not already there). Compute after the existing flags:
```js
    const loyaltyEnabled = hasPlanFeature(restaurant, 'loyaltyProgram') && restaurant.settings?.loyalty?.enabled === true;
    const loyaltyEarnPer100 = restaurant.settings?.loyalty?.earnPointsPer100 ?? 0;
    const whatsappAlertsEnabled = restaurant.settings?.whatsappOrderAlerts === true;
    const marketingOptInEnabled = hasPlanFeature(restaurant, 'marketingKit');
```
Add all four to BOTH `res.json` branches.

- [ ] **Step 4: Run → PASS.**  **Step 5: Commit** `feat(kiosk): expose engagement flags (loyalty/whatsapp/marketing) in config`.

## Task 2: Client helpers — `loyaltyPreview` + `recordMarketingScan`

**Files:** Modify `customer-pwa/src/kiosk/kioskMode.js`, `customer-pwa/src/api.js`. Test: extend `customer-pwa/src/kiosk/__tests__/kioskMode.test.js`; new `customer-pwa/src/__tests__/recordMarketingScan.test.js`.

**Interfaces:**
- `loyaltyPreview(total, per100)` → `Math.floor((Number(total)||0)/100 * (Number(per100)||0))`.
- `recordMarketingScan(restaurantId, { phone, name, whatsappOptIn, surface })` → POST `/public/restaurants/:id/marketing/scan`, returns the promise.

- [ ] **Step 1: Failing tests**
```js
// kioskMode.test.js
import { loyaltyPreview } from '../kioskMode.js';
describe('loyaltyPreview', () => {
  it('floor(total/100*rate)', () => { expect(loyaltyPreview(250,5)).toBe(12); expect(loyaltyPreview(0,5)).toBe(0); expect(loyaltyPreview(100,0)).toBe(0); });
});
```
```js
// recordMarketingScan.test.js
import { vi, it, expect } from 'vitest';
vi.mock('../api.js', async (o) => o); // no — test the real fn against a mocked axios instance
```
(Prefer: mock the `api` axios instance's `post`; assert `recordMarketingScan` posts to `/public/restaurants/r1/marketing/scan` with `{ phone, name, whatsappOptIn:true, surface:'kiosk' }`. Follow the existing api-test style in the repo; if none, assert via a `vi.fn` injected axios `post` spy by importing the module's `api`.)

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**
`kioskMode.js`:
```js
export function loyaltyPreview(total, per100) {
  return Math.floor((Number(total) || 0) / 100 * (Number(per100) || 0));
}
```
`api.js`:
```js
export function recordMarketingScan(restaurantId, { phone, name, whatsappOptIn, surface } = {}) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/scan`, {
    phone: phone?.trim(), name: name?.trim() || undefined, whatsappOptIn: !!whatsappOptIn, surface: surface || 'kiosk',
  }).then((r) => r.data);
}
```

- [ ] **Step 4: Run → PASS.**  **Step 5: Commit** `feat(kiosk): loyaltyPreview + recordMarketingScan helpers`.

## Task 3: `TokenScreen` engagement card

**Files:** Modify `customer-pwa/src/kiosk/screens/TokenScreen.jsx`. Test `customer-pwa/src/kiosk/__tests__/tokenEngagement.test.jsx`.

**Interfaces:** `TokenScreen` accepts `pointsPreview = 0`, `whatsappPhone = ''`, `optInAvailable = false`, `optInDone = false`, `onOptIn`. Renders an engagement card with the applicable parts; the card is absent when all parts are off. Phone masked to last 4.

- [ ] **Step 1: Failing test**
```jsx
it('shows loyalty preview + whatsapp line + opt-in, and fires onOptIn', () => {
  const onOptIn = vi.fn();
  render(<TokenScreen token={42} paid amount={250} autoResetSeconds={0}
    pointsPreview={12} whatsappPhone="9812345678" optInAvailable onOptIn={onOptIn} />);
  expect(screen.getByText(/12 points/)).toBeInTheDocument();
  expect(screen.getByText(/WhatsApp you/i)).toBeInTheDocument();
  fireEvent.click(screen.getByText(/Join WhatsApp/i));
  expect(onOptIn).toHaveBeenCalled();
});
it('shows the done state and no card when nothing applies', () => {
  const { rerender } = render(<TokenScreen token={1} autoResetSeconds={0} optInAvailable optInDone />);
  expect(screen.getByText(/You're in/i)).toBeInTheDocument();
  rerender(<TokenScreen token={1} autoResetSeconds={0} />);
  expect(screen.queryByText(/points/i)).toBeNull();
});
```

- [ ] **Step 2: Run → FAIL.**  **Step 3: Implement** — add the props; render a card (below the paid/unpaid badge, above the buttons) with: loyalty line when `pointsPreview>0`; "We'll WhatsApp you at ••• ••• {last4}" when `whatsappPhone`; a Join button (→ `onOptIn`) when `optInAvailable && !optInDone`, or a "You're in" line when `optInDone`. Card element absent when none apply. Inline SVG icons. **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): post-order engagement card on TokenScreen`.

## Task 4: `KioskApp` wiring

**Files:** Modify `customer-pwa/src/kiosk/KioskApp.jsx`; extend the api mock in `kioskApp.order.test.jsx` + `kioskApp.reset.test.jsx`.

**Interfaces:** KioskApp computes `pointsPreview`/`whatsappPhone`/`optInAvailable`/`optInDone` + `onOptIn` and passes them to `TokenScreen`.

- [ ] **Step 1:** Import `loyaltyPreview` (extend `./kioskMode.js` import) + `recordMarketingScan` (extend `../api.js` import). Add state `const [optInDone, setOptInDone] = useState(false);`. In `resetToAttract`, add `setOptInDone(false)`.

- [ ] **Step 2:** Add the opt-in handler:
```js
const handleOptIn = useCallback(() => {
  if (!customer?.phone) return;
  recordMarketingScan(restaurantId, { phone: customer.phone, name: customer.name, whatsappOptIn: true, surface: 'kiosk' })
    .then(() => setOptInDone(true))
    .catch(() => {});
}, [restaurantId, customer]);
```

- [ ] **Step 3:** In the `case 'token'` render, add props to `<TokenScreen>`:
```jsx
  pointsPreview={config?.loyaltyEnabled ? loyaltyPreview(placedOrder?.total, config?.loyaltyEarnPer100) : 0}
  whatsappPhone={config?.whatsappAlertsEnabled && customer?.phone ? customer.phone : ''}
  optInAvailable={Boolean(config?.marketingOptInEnabled && customer?.phone)}
  optInDone={optInDone}
  onOptIn={handleOptIn}
```

- [ ] **Step 4:** Extend the api mock in both `kioskApp.order.test.jsx` and `kioskApp.reset.test.jsx` with `recordMarketingScan: () => Promise.resolve({})`. Parse-check + full kiosk suite:
```
./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null && nvm use 22 && npx vitest run src/kiosk/__tests__/
```

- [ ] **Step 5: Commit** `feat(kiosk): wire post-order engagement + WhatsApp opt-in in KioskApp`.

---

## Self-Review

- **Spec coverage:** config flags → T1; helpers → T2; card → T3; wiring + opt-in → T4. ✅
- **Reuse only:** loyalty preview is client math; WhatsApp ping already fires; opt-in calls the existing `recordScan`. No new backend logic. ✅
- **Gating exact:** loyalty (`loyaltyProgram`+settings), whatsapp (`whatsappOrderAlerts` — the same flag that gates the ping, so never a false promise), marketing (`marketingKit`). ✅
- **Testable seams:** `loyaltyPreview` + `recordMarketingScan` + `TokenScreen` unit-tested; KioskApp wiring parse-checked + kiosk-suite-guarded (mock extended). ✅
- **Fail-soft:** opt-in best-effort; parts hide when flag/phone missing; card hidden when all off. ✅
