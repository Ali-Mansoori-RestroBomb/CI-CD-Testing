# Client Feature Requests — Prioritised Build Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear the 30-item client feature-request log (`~/Downloads/RestroBomb Feature Requests Log.xlsx`, Aug 2026) in dependency order, cheapest-first, with each wave shipping something a client can see.

**Architecture:** Six waves. Wave 0 is a deploy + re-verification pass that may resolve several reported bugs at zero dev cost. Wave 1 is fully root-caused small fixes. Wave 2 is the QR/bill dependency chain that unblocks four requests at once. Waves 3–5 are feature work, ordered by (client pain ÷ effort). Two items are recommended for decline/deferral rather than build.

**Tech Stack:** Node/Express + Mongoose + Socket.IO (`server/`), React + Vite + Tailwind + Zustand (`client/`), ESC/POS thermal printing (`printer.service.js`, `kot.service.js`), DO Spaces for uploads.

## Global Constraints

- Baseline is local `main`@`f35abd05`, which is **17 commits ahead of `origin/main`** (unpushed fleet-rider work). Confirm what prod actually runs before sizing any bug.
- Fixes commit **only** in the `fixing-things` worktree (`/Users/dashdub/Documents/SaaS/fixing-things`); dev servers run from there.
- **No push to `origin/main` without explicit per-time approval.** Feature/worktree branches push to their own remote freely.
- UI uses real inline `<svg>` icons, never emoji. The client has no icon library.
- All prod stores are LIVE except **Sip & Kush**. Never create/punch/settle test orders anywhere else; read-only diagnosis is fine.
- Estimates are engineering-days for one developer already fluent in this codebase, and include tests. They exclude review, deploy, and client sign-off.

---

## Estimate Summary

| Wave | Scope | Items | Est. |
|---|---|---|---|
| 0 | Deploy + re-verify + config-only wins | 6, 7, and re-test of 16/18/19/20/25/26 | **0.5–1 d** |
| 1 | Root-caused small fixes | 24, 29, 14, 25 | **1.5 d** |
| 2 | QR-on-bill dependency chain | 23, 8, 13, 15 | **3.5 d** |
| 3 | Printing & KOT | 17, 30, 21, 22 | **7 d** |
| 4 | Menu, inventory & order flow | 12, 1, 9, 11, 5 | **12 d** |
| 5 | Comms & mobile | 27, 3, 2, 16, 26 | **12.5 d** |
| — | Bug triage (repro-gated) | 18, 19, 20 | **1 d triage, then TBD** |
| — | Declined / deferred | 10, 28, 4 | **0 d** |

**Total ≈ 38 engineering-days ≈ 8 weeks** for one developer, excluding #28.

The first two waves — **~2.5 days** — close 8 of the 13 "High" priority rows.

---

## Wave 0 — Deploy and re-verify first (0.5–1 d)

**Rationale:** This is the highest-leverage move in the plan and it is mostly not dev work. There is a large merged-but-undeployed backlog (Master Register, stacking combos, split-payment reporting, digital UPI reconciliation, expense-form changes, kiosk/service-model, PhonePe v2, register/report polish). Critically, **the Menu page redesign — card grid + slide-over drawer — is already merged into `main`**, and requests #18 (mobile Save button) and #19 (item-tile 3-dot menu) are both about that exact surface. Estimating dev work for them before confirming which build the client is running risks fixing code that is already fixed.

**Files:** none modified. Deploy + config only.

- [ ] **Step 1: Establish what prod runs**

On the prod box (`/var/www/restrobomb`), record the deployed commit:

```bash
git -C /var/www/restrobomb rev-parse HEAD
git -C /var/www/restrobomb log --oneline -1
```

Compare against local `main`@`f35abd05`. Write the gap into the ticket.

- [ ] **Step 2: Deploy, running the pending migrations**

These are each idempotent and must run once:

```bash
cd /var/www/restrobomb/server
node src/scripts/migrate-service-model.js
node src/scripts/migrate-order-external-index.js
npm run seed:expense-categories
```

- [ ] **Step 3: Re-test the reported UI bugs against the fresh build**

Re-run #16, #18, #19, #20, #25, #26 on a real phone. Mark each Confirmed-still-broken or Resolved-by-deploy. Only the confirmed ones proceed to Wave 1/triage.

- [ ] **Step 4: Close #6 (Pizza — hide item photos) with no code**

Already shipped: `settings.fastPos.showImages` (default `false`), toggle at `client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx:135`, consumed at `client/src/pages/owner/QsrPosPage.jsx:54,704`. Walk Pizza to Settings → Fast POS and confirm the grid changes.

- [ ] **Step 5: Close #7 (Affogato — faster punching) with a script**

Flash POS is merged and wired (`SpotMapPage.jsx:611`). Switch the store:

```bash
cd /var/www/restrobomb/server
node src/scripts/set-flash-pos-mode.js <affogato-slug> flash
```

This writes `settings.fastOrderMode='takeaway'`. Verify a punch on Sip & Kush first, never on Affogato's live data. Note the known open question: nothing auto-clears collected paid tokens, so confirm with the client that a manual "mark collected" tap is acceptable.

**Deliverable:** an accurate bug list, a current prod, and two clients closed out for free.

---

## Wave 1 — Root-caused small fixes (1.5 d)

Every item here has a confirmed cause in code. No investigation needed.

### Task 1.1: Notification sound will not turn back on (#24, High, 0.25 d)

**Cause:** `getCtx()` recreates the AudioContext only when it is `null` or `'closed'` — it never resumes a **suspended** one. `.resume()` appears nowhere in `client/src`. Browsers suspend the context when the tab idles or backgrounds, so unmuting schedules oscillators onto a dead context: no sound, no error. This exactly matches "off works, on does not".

**Files:**
- Modify: `client/src/services/notificationSounds.js:84-96` (`getCtx`)
- Test: `client/src/services/__tests__/notificationSounds.test.js`

**Interfaces:**
- Produces: `getCtx()` returns a context whose `state` is never `'suspended'` on return.

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect, vi } from 'vitest';
import { playTone, setMuted } from '../notificationSounds.js';

describe('notificationSounds — suspended context', () => {
  it('resumes a suspended AudioContext before playing', () => {
    const resume = vi.fn();
    const ctx = {
      state: 'suspended',
      resume,
      currentTime: 0,
      createOscillator: () => ({ connect() {}, start() {}, stop() {}, frequency: {}, type: '' }),
      createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }),
      destination: {},
    };
    vi.stubGlobal('AudioContext', function () { return ctx; });

    setMuted(false);
    playTone('soft');

    expect(resume).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd client && npx vitest run src/services/__tests__/notificationSounds.test.js`
Expected: FAIL — `resume` not called.

Use nvm node 22 (x64), not brew node 25 (arm64); a rollup/arch error is an environment failure, not a regression.

- [ ] **Step 3: Resume the context in `getCtx`**

```js
function getCtx() {
  try {
    if (!_ctx || _ctx.state === 'closed') {
      /* global window */
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      _ctx = new Ctor();
    }
    // Browsers suspend an idle/backgrounded context. Scheduling onto a suspended
    // context is silent and throws nothing — this is why unmuting appeared to do
    // nothing after a quiet period.
    if (_ctx.state === 'suspended') _ctx.resume?.();
    return _ctx;
  } catch (_) {
    return null;
  }
}
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd client && npx vitest run src/services/__tests__/notificationSounds.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client/src/services/notificationSounds.js client/src/services/__tests__/notificationSounds.test.js
git commit -m "fix(notifications): resume suspended AudioContext so unmuting restores sound"
```

### Task 1.2: Captain and Accountant cannot log in (#29, High, 0.25 d)

**Cause:** `ROLE_OPTIONS` lists only owner/manager/supervisor/kitchen/cashier. The backend already issues the token from `staff.role` in the DB and deliberately ignores the UI chip, and `OwnerLayout` already routes `captain`→`/captain` and `accountant`→`/reports/pnl`. The roles are creatable and fully routed — they just cannot be selected at login.

**Files:**
- Modify: `client/src/pages/owner/OwnerLogin.jsx:23-28` (`ROLE_OPTIONS`), `:50-58` (post-login redirect)
- Modify: `server/src/controllers/auth.controller.js:149` (`RESTAURANT_ROLES` — add `'accountant'` so the roleHint round-trips; cosmetic but keeps the list honest)
- Test: `client/src/pages/owner/__tests__/OwnerLogin.test.jsx`

- [ ] **Step 1: Write the failing test**

```jsx
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OwnerLogin from '../OwnerLogin.jsx';

it('offers Captain and Accountant as login roles', () => {
  render(<MemoryRouter><OwnerLogin /></MemoryRouter>);
  expect(screen.getByText('Captain')).toBeInTheDocument();
  expect(screen.getByText('Accountant')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/OwnerLogin.test.jsx`
Expected: FAIL — unable to find text "Captain".

- [ ] **Step 3: Add the two roles and their landings**

```jsx
  const ROLE_OPTIONS = [
    { value: 'owner', label: 'Owner' },
    { value: 'manager', label: 'Manager' },
    { value: 'supervisor', label: 'Supervisor' },
    { value: 'kitchen', label: 'Kitchen' },
    { value: 'cashier', label: 'Cashier' },
    { value: 'captain', label: 'Captain' },
    { value: 'accountant', label: 'Accountant' },
  ];
```

and in the post-login branch:

```jsx
      if (data.user.role === 'kitchen') {
        navigate('/kitchen', { replace: true });
      } else if (data.user.role === 'cashier') {
        navigate('/tables', { replace: true });
      } else if (data.user.role === 'captain') {
        navigate('/captain', { replace: true });
      } else if (data.user.role === 'accountant') {
        navigate('/reports/pnl', { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
```

and in `server/src/controllers/auth.controller.js`:

```js
const RESTAURANT_ROLES = ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd client && npx vitest run src/pages/owner/__tests__/OwnerLogin.test.jsx`
Expected: PASS

- [ ] **Step 5: Verify against a real Captain account**

`/captain` is gated on the `roomService` plan feature and hidden for cafe/cloud-kitchen segments. Confirm the target store's plan actually grants it — otherwise Captain logs in and lands on a gated blank. If it does not, that is a plan-config fix, not a code fix.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/OwnerLogin.jsx client/src/pages/owner/__tests__/OwnerLogin.test.jsx server/src/controllers/auth.controller.js
git commit -m "fix(auth): allow Captain and Accountant to select their role at login"
```

### Task 1.3: Paid/Unpaid + "Pay at Counter" on PWA/kiosk bills (#14, High, 0.5 d)

**Files:**
- Modify: `server/src/services/printer.service.js` (bill body builder, near the payment-method label at `:183` and `:393`)
- Test: `server/src/services/__tests__/printer.paymentStatus.test.js`

**Interfaces:**
- Consumes: `order.paymentMethod` (`cash|upi|card|online|manual|null`), `order.paymentStatus`, `settings.kiosk.paymentMode` (`counter|self|both`).
- Produces: bill text contains `PAY AT COUNTER` when the order is kiosk/PWA-sourced, unpaid, and cash; and always contains `PAID` or `UNPAID`.

- [ ] **Step 1: Confirm the settled/unsettled field on `Order`** before writing the test — read `server/src/models/Order.js` for the authoritative paid flag rather than assuming a `paymentStatus` field exists. Use whatever the settle path actually writes.
- [ ] **Step 2:** Write a failing test asserting an unpaid cash kiosk order renders both `PAY AT COUNTER` and `UNPAID`, and a settled one renders `PAID`.
- [ ] **Step 3:** Run it; expect FAIL.
- [ ] **Step 4:** Add the two lines to the bill body next to the existing payment-method label.
- [ ] **Step 5:** Run it; expect PASS. Commit.

### Task 1.4: Manager/Supervisor blank screen after login (#25, High, 0.5 d — repro-gated)

Only start this if Wave 0 Step 3 confirms it still reproduces.

**Leading hypothesis:** `OwnerLogin.jsx` sends every non-kitchen/cashier role to `/dashboard`. `OwnerLayout` then bounces `supervisor` to `/qsr-pos` or `/take-order` depending on segment — but that guard is gated on `restaurant` being loaded, and `/qsr-pos` is itself gated on the `fastPos` plan feature. A supervisor at a store without `fastPos` can land on a route that renders nothing. Confirm by checking the target store's plan features and the browser console before changing code.

**Files (expected):** `client/src/layouts/OwnerLayout.jsx:255-262`.

---

## Wave 2 — The QR-on-bill chain (3.5 d)

**Rationale:** #23, #8, #13 and #15 are one thread, not four items. #23 is the unblocker and the log already flags it as "directly blocking". Do it first.

**Key finding that reshapes this wave:** there are **two different QRs** in the system.
1. A **dynamic** ESC/POS QR generated from `paymentConfig.upiId` + the bill amount, printed at `printer.service.js:189-192` and `:409-413`, gated by `settings.billLayout.showUpiQr` (default `true`). **This already works today.**
2. A **static uploaded** QR at `paymentConfig.upiQrImageUrl`, which is only rendered on screen in `SettleSheet.jsx` and is **never sent to the printer** — ESC/POS raster printing of a remote PNG is not implemented.

So #15 ("QR shows on screen but not on the bill") is not a bug in one feature — it is two features that were assumed to be one.

Also note: `settings.billLayout.showLogo` exists and is exposed in `ReceiptDesigner.jsx:137`, but **`printer.service.js` never prints a logo**. It is a dead toggle.

### Task 2.1: Fastest path — turn on the QR that already prints (0.25 d)

For KYC and Bennepodi, set `paymentConfig.upiId` and confirm `billLayout.showUpiQr` is true. The dynamic amount-encoded QR then prints immediately. This may fully satisfy #15 and most of #8/#13 without any raster work — **validate this with the clients before funding Task 2.3.** An amount-encoded dynamic QR is arguably better for them than a static one, since the customer does not have to type the amount.

### Task 2.2: Replace the QR URL field with a real upload (#23, High, 1 d)

**Files:**
- Modify: `client/src/components/owner/UpiQrSettings.jsx:50` (URL text input → file upload)
- Modify: `server/src/controllers/restaurant.controller.js:296-297` (accept an uploaded asset)
- Reuse: the existing DO Spaces upload path already used for menu images — do not build new storage.
- Test: `server/src/controllers/__tests__/paymentsSettings.test.js` (extend the existing `upiQrImageUrl` test at `:35`)

Keep accepting a pasted URL as well; upload is an additional path, not a replacement, so existing configured stores keep working.

### Task 2.3: ESC/POS raster printing for logo + static QR (#8, #13, 2 d)

Only if Task 2.1 does not satisfy the clients. Needs: fetch the image, dither to 1-bit, emit `GS v 0`, and respect the paper width from Wave 3 Task 3.1. Wire `billLayout.showLogo` to an actual consumer at the same time — it is currently dead. **Sequence this after Task 3.1** so raster width is computed once, not twice.

---

## Wave 3 — Printing & KOT (7 d)

| Task | Item | Est. | Notes |
|---|---|---|---|
| 3.1 | #17 paper size 2"/3" | 2 d | Layout is hardcoded to 32-col / 58mm (`kot.service.js:96`) — i.e. **2-inch only today**, so 3-inch customers are already printing narrow. Introduce `settings.printer.paperWidth` and make every builder in `printer.service.js` + `kot.service.js` width-aware. Do this **before** Task 2.3. |
| 3.2 | #30 category→printer routing | 2.5 d | Smaller than it looks. `MenuItem.stationName` exists, and multi-printer plumbing (`printerRouter.routeAndPrint`, `printAgents[].printerKeys`) already ships. Today `kot.service.js:199` hardcodes `printerKey:'kot'` and prints ONE ticket with `[STATION]` text tags. Needs: a category→printerKey map in settings, plus splitting one KOT into N tickets. |
| 3.3 | #21 KOT design customisation | 1.5 d | Mirror the existing `ReceiptDesigner` pattern rather than inventing a second one. |
| 3.4 | #22 bill design customisation | 1 d | Partially built — `ReceiptDesigner.jsx` already has 6 toggles plus `customFooter`/`businessName`/`addressLine`. Extend it. |

---

## Wave 4 — Menu, inventory & order flow (12 d)

| Task | Item | Est. | Notes |
|---|---|---|---|
| 4.1 | #12 category ordering | 1.5 d | `MenuItem.category` is a plain String and there is no category-level order anywhere (item-level `sortOrder` exists). Needs new storage + drag UI + consumption in POS and PWA. Alphabetical becomes one selectable mode. |
| 4.2 | #1 AC/non-AC reports | 1.5 d | **The log's note is wrong** — it says tables must be tagged AC first, but `Table.isAc` and `settings.zonePricing.{ac,nonac}` already exist and are in use. This is purely a reporting split, so it is cheaper than logged. |
| 4.3 | #5 inventory edit PIN | 2 d | No PIN/re-auth primitive exists anywhere in the codebase (the `pinCode` hits are delivery postal codes). Decide first: reuse the manager password, or a separate inventory PIN. Build the primitive so it is reusable for future gates. |
| 4.4 | #9 takeaway→dine-in | 3 d | Bigger than logged. `Order.orderType` is `dine_in\|delivery\|counter` — there is no "takeaway" — and counter orders deliberately carry **no TableSession** (`Order.js:332`). Conversion means creating a session, attaching it, re-pricing under zone pricing (AC vs non-AC changes the price), and handling already-fired KOTs. |
| 4.5 | #11 size→flavour + combination stock | 4 d | `priceVariants`, `modifierGroups` and `stockLink` all exist, but there is no variant→modifier-group filtering and `stockLink` is item-level, not size+flavour-combination-level. Schema change + POS filtering + stock deduction, all through `stockMutator.service.js` — never write `currentStock` directly. |

---

## Wave 5 — Comms & mobile (12.5 d)

| Task | Item | Est. | Notes |
|---|---|---|---|
| 5.1 | #27 WhatsApp custom bill message + payment link | 2.5 d | Baileys e-bill already ships. Needs a template field + link generation; PhonePe v2 is merged and supplies the pay link. |
| 5.2 | #2 silent vs loud per-ID | 3 d | Notification settings are **per-restaurant** (`Schema.Types.Mixed`) with client-side localStorage mute. Needs per-staff-ID prefs *and* "who punched this order" attribution on the socket event. Confirm with Bestie Toastie whether per-device would do — that is far cheaper than per-ID. |
| 5.3 | #3 in-POS staff chat | 4 d | No chat model or socket events exist, but the `screen:register` room infrastructure is a good base. Scope tightly: broadcast + direct-to-role, no history/threads in v1. |
| 5.4 | #16, #26 mobile UI | 3 d | Fold into the already-spec'd but unbuilt mobile-first admin redesign (`docs/superpowers/specs/`, Phase 0 plan committed) rather than patching twice. #26's zoom issue: the viewport meta already carries the `interactive-widget` fix; the zoom-out is more likely a fixed-width child overflowing. |

---

## Repro-gated triage (1 d, then re-estimate)

**#18** (menu Save missing on mobile), **#19** (item-tile 3-dot menu dead), **#20** (Spot button dead).

I traced all three and **the code paths look correctly wired**, which is why they are not in Wave 1:
- #19: `MenuManager.jsx:307-316` builds `cardProps` with `onEdit`/`onDuplicate`/`onDelete` and spreads them into the item card.
- #20: `SpotGrid.jsx:256-262` renders "Add spot" → `onAddSpot`, wired at `SpotMapPage.jsx:746` → modal at `:803`. Single render site, no `editMode` gate.

Three explanations remain, and only a repro distinguishes them: (a) the client is on an older deployed build — hence Wave 0; (b) a runtime error breaks the handler on their specific device; (c) they mean a different screen. For #20 specifically, note that a store in Flash/takeaway mode renders `FlashHome` with **no spot grid at all**, so there would be no Add-spot button by design — worth checking that store's `fastOrderMode` before touching code.

Time-box to 1 day of paired repro with the clients, then estimate.

---

## Recommended decline / defer

**#10 — randomised GST invoice numbers (Decision Required).** Numbering today is a straight `$inc` on `Restaurant.lastInvoiceNumber`. CGST Rule 46(b) requires a *consecutive* serial number; a deliberately randomised printed series likely breaches it, and hiding the true sequence in digits 2–4 does not change what appears on the invoice. The log itself marks this "NOT compulsory". **Recommend declining, or requiring written CA sign-off before any build.** The exposure is the client's audit risk, not just ours.

**#28 — custom granular access roles.** This exact feature was scoped and **abandoned** before as too invasive: 16 gates, 260 usages, 41 route files. If revived, budget 15 d+ and treat it as its own project with its own spec — not a line item. Note that #29 (Wave 1) delivers what the log says #28 was needed for ("also needed to support the Captain/Accountant role fix"), so #29 does **not** depend on this.

**#4 — Ktown T-stand marketing kit.** Not software. Route to the Marketing Kit workstream (spec `3f6db8fa`).

---

## Self-review notes

- **Coverage:** all 30 rows are placed — 2 closed in Wave 0 (6, 7), 4 in Wave 1 (24, 29, 14, 25), 4 in Wave 2 (23, 8, 13, 15), 4 in Wave 3 (17, 30, 21, 22), 5 in Wave 4 (12, 1, 5, 9, 11), 5 in Wave 5 (27, 2, 3, 16, 26), 3 in triage (18, 19, 20), 3 declined/deferred (10, 28, 4). Total 30.
- **Step-level TDD detail** is written out only for Wave 1 Tasks 1.1 and 1.2, where the cause is confirmed and the fix is known exactly. Writing step-level code for Waves 2–5 now would be invention, not planning — several depend on Wave 0 findings, client answers, or a decision the client still owes. Each wave gets its own plan document when it starts.
- **Open questions the client owes an answer on**, none of which block Wave 0 or 1: whether the dynamic amount-encoded QR (Task 2.1) satisfies #8/#13/#15; whether #2 can be per-device instead of per-staff-ID; whether #5 reuses the manager password or gets its own PIN; and the #10 compliance decision.
