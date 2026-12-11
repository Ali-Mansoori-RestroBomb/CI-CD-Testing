# Sling Proactive WhatsApp Brief (Phase 3C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Sling **reaches the owner** — the daily Advisor brief ("aaj ye 3 cheezein dekho…") is pushed to the owner's WhatsApp on the existing 7 AM cron, so the consultant comes to them instead of waiting to be opened.

**Architecture:** A focused `whatsapp/advisorDelivery.js` module — `formatAdvisorWhatsApp(name, advisor)` (pure, concise Hinglish brief of the top items), `deliverAdvisor(restaurant, text)` (rides the exact same gateway rail as `deliverPulse`: `whatsappGateway.whatsappSend` + `PLATFORM_INSTANCE_KEY`), and `sendAdvisorBrief(restaurant)` (fetch `brain.advisor` → format → deliver). Wired into the existing 7 AM WhatsApp cron next to the pulse send.

**Tech Stack:** Node/Express, `node --test` + test seams (no live WhatsApp in tests). Consumes Phase 3A's `brain.advisor(rid)`.

## Global Constraints

- **Reuse the pulse rail exactly:** send via `whatsappGateway.whatsappSend({ instanceKey: PLATFORM_INSTANCE_KEY, restaurantId, to: phone, kind: 'text', payload: { text } })` — the **platform number** (owner-facing), consent + anti-ban handled by the gateway. Mirror `deliverPulse` (`server/src/services/whatsapp/pulseDelivery.js`), including a `__setGatewaySend` test seam.
- **Same gating as the pulse cron:** only restaurants with `hasPlanFeature(r, 'digest')`, active plan, and `owner.phone` set. Skip silently otherwise.
- **Never spam:** send the advisor brief only when there are items (`advisor.items.length > 0`); otherwise skip.
- **No live sends in tests:** stub the gateway (`__setGatewaySend`) and the brain (`__setAdvisorForTest`). Tests assert the payload/skip logic, never hit WhatsApp.
- **Reply-to-approve is OUT of scope** (a follow-on 3C-2): the brief points the owner to the dashboard's one-tap actions (Phase 3A). No inbound-WhatsApp handling here.

## File Structure
- Create `server/src/services/whatsapp/advisorDelivery.js` — format + deliver + `sendAdvisorBrief`.
- Modify `server/src/services/cron.service.js` — call `sendAdvisorBrief` in the 7 AM WhatsApp loop.
- Test: `server/src/services/whatsapp/advisorDelivery.test.js`.

---

### Task 1: `advisorDelivery.js` — format + deliver + sendAdvisorBrief

**Files:** Create `server/src/services/whatsapp/advisorDelivery.js`; Test `server/src/services/whatsapp/advisorDelivery.test.js`.

**Interfaces — Produces:**
- `formatAdvisorWhatsApp(restaurantName: string, advisor: {items:[]}) -> string | null` — a concise Hinglish brief of the top ≤4 items; `null` when there are no items.
- `deliverAdvisor(restaurant, formattedText) -> Promise<result>` — sends via the gateway (mirrors `deliverPulse`); `{status:'blocked', reason:'no_owner_phone'}` when no phone.
- `sendAdvisorBrief(restaurant) -> Promise<result>` — fetches `brain.advisor(id)`, formats, delivers; `{status:'skipped', reason:'no_items'}` when empty.
- Test seams: `__setGatewaySend(fn)`, `__setAdvisorForTest(fn)`.

- [ ] **Step 1: Write the failing test**
```js
// server/src/services/whatsapp/advisorDelivery.test.js
import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAdvisorWhatsApp, deliverAdvisor, sendAdvisorBrief,
  __setGatewaySend, __setAdvisorForTest,
} from './advisorDelivery.js';

const restaurant = { _id: 'r1', name: 'Sip & Kush', owner: { phone: '9876543210' } };
const advisor = { items: [
  { title: '⚠️ Avocado khatam — reorder karo' },
  { title: '💸 3 bill unpaid — ₹880 pending' },
] };

describe('advisor whatsapp delivery', () => {
  let calls;
  beforeEach(() => { calls = []; __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; }); });

  test('formats a brief with the top items (Hinglish)', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', advisor);
    assert.match(msg, /Sip & Kush/);
    assert.match(msg, /Avocado khatam/);
    assert.match(msg, /bill unpaid/);
  });

  test('format returns null when no items', () => {
    assert.equal(formatAdvisorWhatsApp('X', { items: [] }), null);
    assert.equal(formatAdvisorWhatsApp('X', null), null);
  });

  test('deliverAdvisor sends from the platform number to the owner', async () => {
    await deliverAdvisor(restaurant, 'hello');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].to, '9876543210');
    assert.equal(calls[0].kind, 'text');
    assert.equal(calls[0].payload.text, 'hello');
    assert.ok(calls[0].instanceKey);   // platform instance key
  });

  test('deliverAdvisor blocks when no owner phone', async () => {
    const r = await deliverAdvisor({ _id: 'r1', name: 'X', owner: {} }, 'hi');
    assert.equal(r.status, 'blocked');
    assert.equal(calls.length, 0);
  });

  test('sendAdvisorBrief fetches, formats, and delivers', async () => {
    __setAdvisorForTest(async () => advisor);
    const r = await sendAdvisorBrief(restaurant);
    assert.notEqual(r.status, 'skipped');
    assert.equal(calls.length, 1);
    assert.match(calls[0].payload.text, /Avocado khatam/);
  });

  test('sendAdvisorBrief skips when the advisor has no items', async () => {
    __setAdvisorForTest(async () => ({ items: [] }));
    const r = await sendAdvisorBrief(restaurant);
    assert.equal(r.status, 'skipped');
    assert.equal(calls.length, 0);
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && node --test src/services/whatsapp/advisorDelivery.test.js` → FAIL (module missing).

- [ ] **Step 3: Implement**
```js
// server/src/services/whatsapp/advisorDelivery.js
import { whatsappGateway } from './gateway.js';
import { PLATFORM_INSTANCE_KEY } from './instanceKey.js';
import { brain } from '../brainClient.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

let _advisor = (rid) => brain.advisor(rid);
export function __setAdvisorForTest(fn) { _advisor = fn; }

export function formatAdvisorWhatsApp(restaurantName, advisor) {
  const items = Array.isArray(advisor?.items) ? advisor.items.slice(0, 4) : [];
  if (!items.length) return null;
  const lines = items.map((it, i) => `${i + 1}. ${it.title}`);
  return [
    `🔔 *${restaurantName}* — aaj ye dekho:`,
    '',
    ...lines,
    '',
    'Dashboard pe ek tap mein action lo 👉',
  ].join('\n');
}

export async function deliverAdvisor(restaurant, formattedText) {
  const phone = restaurant?.owner?.phone;
  if (!phone) return { status: 'blocked', reason: 'no_owner_phone' };
  return _send({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text: formattedText },
  });
}

export async function sendAdvisorBrief(restaurant) {
  let advisor = null;
  try {
    advisor = await _advisor(restaurant._id.toString());
  } catch {
    return { status: 'skipped', reason: 'advisor_unavailable' };
  }
  const text = formatAdvisorWhatsApp(restaurant.name, advisor);
  if (!text) return { status: 'skipped', reason: 'no_items' };
  return deliverAdvisor(restaurant, text);
}
```
Confirm `PLATFORM_INSTANCE_KEY` is a named export of `./instanceKey.js` and `brain` is a named export of `../brainClient.js` (both are, per `pulseDelivery.js` + `brain.controller.js`); if `whatsappSend` needs different arg names, match `deliverPulse` exactly.

- [ ] **Step 4: Run to verify pass** — `cd server && MONGOMS_ARCH=arm64 node --test src/services/whatsapp/advisorDelivery.test.js` → all pass. (No Mongo needed; the arch flag is harmless.)

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add server/src/services/whatsapp/advisorDelivery.js server/src/services/whatsapp/advisorDelivery.test.js
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(whatsapp): advisor brief delivery (format + send on the pulse rail)"
```

---

### Task 2: Wire `sendAdvisorBrief` into the 7 AM cron

**Files:** Modify `server/src/services/cron.service.js`.

**Interfaces — Consumes:** `sendAdvisorBrief` (Task 1). Adds the advisor brief to the existing 7 AM WhatsApp loop, right after the pulse is delivered, same gating.

- [ ] **Step 1: Read the exact cron block** — in `cron.service.js`, the `'0 7 * * *'` schedule (~line 576) loops `restaurants`, `if (!hasPlanFeature(r, 'digest')) continue;`, `const pulse = await brain.pulse(...)`, `formatPulseWhatsApp`, `await deliverPulse(r, msg)`. Note the exact variable names + try/catch structure.

- [ ] **Step 2: Implement** — add the import at the top (next to `import { deliverPulse } from './whatsapp/pulseDelivery.js';`):
```js
import { sendAdvisorBrief } from './whatsapp/advisorDelivery.js';
```
Inside the 7 AM loop, immediately after the existing `await deliverPulse(r, msg);` (still inside that restaurant's `try`), add:
```js
            try {
              await sendAdvisorBrief(r);   // proactive advisor brief on the same rail; skips itself if no items
            } catch (e) {
              console.error('[cron] advisor brief failed for', r._id?.toString?.(), e?.message);
            }
```
(Wrap in its own try/catch so an advisor failure never blocks the pulse loop. `r` must have `_id`, `name`, `owner.phone` — the cron's restaurant query already selects `_id name owner.phone plan`; if it doesn't select `name`, add `name` to the `.select(...)`.)

- [ ] **Step 3: Verify** — `node --check server/src/services/cron.service.js` passes; the advisor delivery test still passes. (The cron itself isn't unit-tested here — it's a scheduled wiring; the delivery logic is fully covered by Task 1's tests.)

- [ ] **Step 4: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add server/src/services/cron.service.js
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(cron): push the Advisor brief on the 7 AM WhatsApp rail (after the pulse)"
```

---

## Final verification
```bash
cd server && MONGOMS_ARCH=arm64 node --test src/services/whatsapp/advisorDelivery.test.js
node --check server/src/services/cron.service.js
```
**Manual (opt-in — sends a REAL WhatsApp):** call `sendAdvisorBrief(restaurant)` once for Sip & Kush (owner opted-in) to see the actual brief land on the owner's WhatsApp — do this only with the owner's OK, since it messages their real number. The scheduled 7 AM cron will do it daily.

## Notes for 3C-2 (reply-to-approve, out of scope here)
- Persist each brief's actions keyed to the restaurant/message; an inbound WhatsApp reply ("1", "haan pehla kar do") maps to that action → `POST /brain/ask/confirm`. Needs the inbound WhatsApp message handler + a short-lived action store. Bigger; a dedicated slice.
