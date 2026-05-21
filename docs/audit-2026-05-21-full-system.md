# Full-System Audit — 2026-05-21

**Branch:** `main` @ `a4f7af3`
**Scope:** Server (Node/Express) · Dashboard (React) · Customer PWA · Fleet PWA · Sling Brain (Python FastAPI) · Cross-cutting (Dyno, print agent, security, E2E)
**Method:** 5 parallel code-review agents, one per surface, with file:line citations. Findings spot-verified by grep where surprising.

---

## How to read this doc

- Severity = **HIGH** (production-breaking or imminent risk), **MEDIUM** (latent bug, UX regression, or scale risk), **LOW** (hygiene, docs drift).
- Every issue has **File · Line(s)** so you can jump straight to the code.
- "Verified" flag = I ran grep/find against the live tree on `main` to confirm the finding still applies. The rest come from agent reports and should still hold but warrant a quick re-read before changing code.
- Some HIGH issues map to recent specs/plans in `docs/superpowers/`; those are linked.

---

## 1. CLAUDE.md drift (meta)

The repo's `CLAUDE.md` (which is the project-instructions doc and is loaded into context for every Claude Code session) describes several features as shipped that are not in the codebase on `main`. Before fixing anything below, decide: do we (a) fix the code to match the docs, or (b) revise the docs to match the code? Both are valid. The decision should be made per feature, not globally.

Known drift:

| What CLAUDE.md says | Reality on `main` | Notes |
|---|---|---|
| Reports Hub `/reports/*` with GST page | No code exists | Only spec + plan docs. See HIGH-7 below. |
| `stockMutator.service.js` "queues aggregator sync" | `enqueueAggregatorAvailabilitySync` is `return null` | See HIGH-3 below. |
| Sling Brain is "Anthropic Claude only" | `build_agent_llm()` makes Ollama the primary | See HIGH-9 below. |
| Print agent unification merged | Phase 1 merged but 3 controllers still gate on `printerType === 'lan'` | See HIGH-1 below. |
| Brain has 21 routers | Actually 22 | Cosmetic. |
| `authStore.js` uses Zustand `persist` with key `tableos-auth` | Plain `create()`, no persist; auth is cookie-based | Harmless but docs are wrong. |

---

## 2. HIGH severity issues

### HIGH-1 — Print agent migration is incomplete (production-breaking for migrated restaurants)

**Verified** via grep. The 2026-05-06 print-agent unification (commit `e386fda`) merged, but three server controllers still gate on the legacy `printerType === 'lan'` value. After running `server/src/scripts/migrate-printer-types.js`, restaurants get `printerType: 'agent'`, and these gates then reject:

| File | Line | What breaks |
|---|---|---|
| `server/src/controllers/order.controller.js` | 1889 | Manual KOT reprint endpoint returns 400 |
| `server/src/controllers/restaurant.controller.js` | 228 | Test-print endpoint returns 400 |
| `server/src/controllers/table.controller.js` | 735–763 | Session invoice print at bill-close silently falls through (no `'agent'` branch) |

Client side also still branches on legacy enums (`'lan' | 'usb' | 'local' | 'network'`):

- `client/src/pages/owner/OnboardingWizard.jsx:268-270, 825-858`
- `client/src/pages/owner/TablesPage.jsx:332, 346, 652, 669`
- `client/src/pages/owner/OrdersPage.jsx:258-266`
- `client/src/pages/owner/TableMapPage.jsx:443, 458`
- `client/src/components/owner/BillManagementModal.jsx:726, 742`
- `client/src/components/owner/KotReprintMenu.jsx:11` (defaults `printerType` to `'lan'`)

**Spec/plan:** `docs/superpowers/specs/2026-05-06-print-agent-unification-design.md` + `docs/superpowers/plans/2026-05-06-print-agent-unification.md`. The plan explicitly says to drop the LAN gate and route everything through `queuePrintJob`.

**Fix direction:** Remove the legacy gates server-side; route all paths through `queuePrintJob` / `printOrderKOT`. On the client, fold the legacy-enum branches into the three-mode picker (`agent` / `browser_print` / `bluetooth`).

---

### HIGH-2 — `stockMutator` rule violations

CLAUDE.md states `stockMutator.service.js` is the only allowed write path for `Ingredient.currentStock`. Two violators on `main`:

| File | Line | Issue |
|---|---|---|
| `server/src/controllers/dailyStock.controller.js` | 366 | `reopenDailyStock` calls `Ingredient.updateOne({ $set: { currentStock: ... } })` directly. No StockLog, no `recomputeAvailability`, no aggregator sync. |
| `server/src/controllers/inventory.controller.js` | 49–57 | `createIngredient` writes initial `currentStock` via `Ingredient.create` directly. No opening-balance StockLog entry. |

**Fix direction:** In `reopenDailyStock`, replace the loop with `await updateIngredientStock(restaurantId, entries.map(...), { source: 'daily_stock', set: true })`. In `createIngredient`, if `currentStock > 0` was provided, follow `Ingredient.create` with an `updateIngredientStock(..., { source: 'manual', set: true })` call.

---

### HIGH-3 — Aggregator stock-sync is a no-op stub (verified)

**Verified.** `server/src/services/stockMutator.service.js:339-341`:

```js
async function enqueueAggregatorAvailabilitySync(_restaurantId, _menuItemIds) {
  return null;
}
```

It's called at line 116 after `recomputeAvailability`, but does nothing. The only path that actually inserts `DynoStockChange` rows is the owner-direct toggle (`enqueueStockSync` helper in `menu.controller.js`). The automated path — order placement deducts stock → recipe BOM flips MenuItem.isAvailable → SHOULD enqueue Dyno sync — is dead.

**Symptom this causes:** Swiggy/Zomato continue showing a dish as available after it sold out via dine-in/delivery orders. The Dyno polling app never sees a stock change because no `DynoStockChange` row is inserted.

**Fix direction:** Implement the function analogously to `enqueueStockSync` in `menu.controller.js`:
1. Query affected MenuItems with `externalIds.swiggyItemId` or `externalIds.zomatoItemId`.
2. Verify `restaurant.integrations.dyno.enabled === true`.
3. Insert one `DynoStockChange` row per vendor mapping.

---

### HIGH-4 — Dyno webhook handlers can crash the Node process

`server/src/controllers/aggregator.webhook.controller.js:129–320` — five async handlers have **no try/catch** and don't call `next(err)`:

- `pollOrderActions`
- `reportOrderStatus`
- `pollItemActions`
- `receiveOrderHistory`
- `receiveCatalog`
- `receiveError`

Any MongoDB failure (connection blip, schema validation, duplicate key) becomes an unhandled rejection, which crashes Node 18+. Dyno hits these frequently (poll endpoints are called every few seconds).

**Fix direction:** Wrap each handler body in `try { ... } catch (err) { console.error(...); res.status(500).json({...}); }`, matching how `receiveOrders` (line 28 onward) is already correctly wrapped.

---

### HIGH-5 — Dyno illegal-transition handler resets `dynoStatusUpdatedAt`

`server/src/controllers/aggregator.webhook.controller.js:182–191` — on an illegal/replay transition, the controller still mutates `dynoStatusResponse` and `dynoStatusUpdatedAt`, then `await order.save()`. This refreshes the stale-pending cron's 5-minute window, so an order genuinely stuck at code 1 that receives a stray code 4 will never alert.

**Fix direction:** In the illegal-transition branch, just create the `AggregatorAlert` and return. Don't mutate the order document.

Related (`MEDIUM`): `aggregator.webhook.controller.js:177` — idempotency check uses strict `===` on unvalidated string `statusCode`. If Dyno ever sends `"2"` (string) instead of `2`, the check fails and the controller falls through to the state machine. Coerce to `Number` or use loose `==`.

---

### HIGH-6 — Dashboard React socket cleanup nukes shared listeners

`useSocket()` returns a shared socket instance across the dashboard. Two components incorrectly call `socket.off(eventName)` with no handler arg, which removes **every** listener for that event across the whole dashboard:

| File | Line | Listeners killed |
|---|---|---|
| `client/src/pages/kitchen/hooks/useKitchenOrders.js` | 65 | `order:new`, `order:updated`, `menu:stock_update` |
| `client/src/pages/captain/CaptainQueue.jsx` | 73–74 | `room:order_pending`, `order:updated` |

When KDS unmounts (route change), it silently disconnects live order updates on Dashboard, OrdersPage, and `useAggregatorRing`. Order cards stop refreshing until the page is reloaded.

**Fix direction:** Always pass the named handler: `socket.off('order:new', handleOrderNew)`. `OrdersPage.jsx:192` and `Dashboard.jsx:93-94` already do this correctly — use them as the reference pattern.

---

### HIGH-7 — Reports Hub described as shipped but does not exist (verified)

**Verified.** CLAUDE.md's "Reports Hub" section claims `/reports/*` route tree with `ReportsLayout.jsx`, `ReportsGstPage.jsx`, `gstReport.controller.js`, `gstReport.service.js`, `B2BInvoiceFields.jsx`, `utils/gstin.js`. None exist on disk. `git log --all --grep gst` returns only docs commits (`dfe1c89`). Only the following report-adjacent files exist:

- `server/src/controllers/todayReport.controller.js`
- `server/src/routes/todayReport.routes.js`
- `client/src/components/owner/TodayReportCard.jsx`
- `client/src/pages/owner/ShiftReportsPage.jsx`
- `server/src/models/ShiftReport.js`
- `client/src/components/brain/ChurnReportPanel.jsx`

**Spec/plan exists:** `docs/superpowers/specs/2026-05-03-gst-report-design.md` + `docs/superpowers/plans/2026-05-03-gst-report-and-b2b-billing.md`.

**Decision needed:** Either build it (treat as greenfield using the spec), or remove the misleading section from CLAUDE.md.

Related: `client/src/pages/owner/ShiftReportsPage.jsx:19–35` — `useState` declared **after** an early return. This is a Rules of Hooks violation that React 18 will throw on in dev.

---

### HIGH-8 — Brain orchestrators bypass cost tracking and rate limiting

Fifteen Python orchestrators each instantiate `AsyncAnthropic(api_key=...)` directly and call `client.messages.create()`. None of them emit `HookEvent.LLM_RESPONSE`, so the `_cost_handler` in `services/hooks.py` never records these calls. `claudeBudget` / `brainBudget` rate limits never apply.

| File | Line |
|---|---|
| `sling-agentic-module/src/orchestrator/dead_hour.py` | 172 |
| `sling-agentic-module/src/orchestrator/menu_doctor.py` | 204 |
| `sling-agentic-module/src/orchestrator/inventory_alerts.py` | 171 |
| `sling-agentic-module/src/orchestrator/ask_classifier.py` | 96 |
| `sling-agentic-module/src/orchestrator/ask.py` | 223 |
| `sling-agentic-module/src/orchestrator/offer_engine.py` | 337 |
| `sling-agentic-module/src/orchestrator/customer_nudge.py` | 79 |
| `sling-agentic-module/src/orchestrator/chat.py` | 120 |
| `sling-agentic-module/src/orchestrator/kitchen.py` | 89 |
| `sling-agentic-module/src/orchestrator/complaint_patterns.py` | 69 |
| `sling-agentic-module/src/orchestrator/pricing_suggestions.py` | 100 |
| `sling-agentic-module/src/orchestrator/review_responder.py` | 35 |
| `sling-agentic-module/src/orchestrator/search.py` | 224 |
| `sling-agentic-module/src/orchestrator/pulse.py` | 312 |
| `sling-agentic-module/src/orchestrator/staff_insights.py` | 106 |

`brain_stats` therefore severely under-reports real spend.

**Fix direction:** Create or reuse a shared helper (`src/llm/anthropic_provider.completion(...)`) that wraps `AsyncAnthropic` and emits `HookEvent.LLM_RESPONSE` after each call. Refactor each orchestrator to use it.

---

### HIGH-9 — Brain LLM provider misconfigured (Ollama is primary)

`sling-agentic-module/src/agent/llm.py:63–80` configures the agent chain as:

```python
primary = ChatOllama(model=settings.primary_model, base_url=ollama_base, ...)
fallback_light = ChatOllama(...)
# Anthropic only reached as the third fallback if anthropic_api_key is set
```

`settings.primary_model` defaults to `claude-haiku-4-5-20251001` (an Anthropic model ID) but gets passed to `ChatOllama`. In production without a local Ollama at port 11434, every agent invocation must exhaust the fallback chain before reaching Anthropic, adding latency on every Ask query. Contradicts CLAUDE.md ("Anthropic Claude only").

**Fix direction:** Make `ChatAnthropic(model=settings.primary_model)` primary when `anthropic_api_key` is set; reserve Ollama for explicit dev mode.

---

### HIGH-10 — Customer PWA `placeOrder` uses raw fetch to the wrong endpoint

`customer-pwa/src/api.js:185–191` — `placeOrder` uses raw `fetch` (not the axios `api` instance), so:

- No 15-second timeout — slow server leaves the order button frozen indefinitely.
- HTTP 4xx/5xx don't throw; caller has to inspect `data.error` manually.
- Hits `/api/v1/orders` (authenticated, requires `requireOrderQuota`), not `/api/v1/public/orders`. The customer PWA contract is supposed to be `/api/v1/public/*` only.

**Fix direction:** Rewrite to use the `api` axios instance pointed at the correct public endpoint.

Related: `customer-pwa/src/orderSocket.js` — every `subscribe*` function calls `io()`, creating up to 5 parallel WebSocket connections per customer tab.

---

### HIGH-11 — Customer PWA debug logger leaks PII in production

`customer-pwa/src/debug.js:5–7` — debug is enabled when `import.meta.env.DEV || ?debug=1` is true. CLAUDE.md documents this as gated by `localStorage.__rb_debug`. Reality: appending `?debug=1` to any URL in production turns on full debug output (session IDs, table tokens, restaurant IDs, order numbers, customer names, phone numbers).

**Fix direction:** Replace the `?debug=1` branch with `localStorage.getItem('__rb_debug') === '1'`. Keep the `DEV` branch.

Related: `customer-pwa/src/orderStorage.js` has 14 unconditional `console.warn` calls (lines 23, 53, 109, 133, 159, 173, 197, 222, 251, 319, 341, 361, 423, 435) that fire on storage errors and may leak key names containing customer phone numbers.

---

### HIGH-12 — Fleet PWA 401 leaves runaway polling

`fleet-pwa/src/pages/DeliveriesPage.jsx:13–24` — when `getMyDeliveries` throws `'Unauthorized'` on cookie expiry, the catch shows the error string but doesn't redirect to `/login`. The 15-second `setInterval` (line 22) keeps firing forever, burning rider data and showing a frozen error.

Related: `fleet-pwa/src/App.jsx:28` + `api.js:58` — `localStorage.fleet_rider` (with rider phone number) is not cleared when `checkAuth()` finds the cookie invalid.

**Fix direction:** In the catch, detect `err.message === 'Unauthorized'`, clear interval, `localStorage.removeItem('fleet_rider')`, `navigate('/login', { replace: true })`.

---

### HIGH-13 — Brain SQL injection risk in `insert_training_data`

`sling-agentic-module/src/services/supabase_client.py:304` — builds an INSERT statement with f-string-interpolated column names from `row.keys()` with no allowlist guard. If any caller (e.g., a downstream LLM tool result) passes adversarial keys, the column-name portion is unsanitized. Values are parameterized correctly, but column names cannot be parameterized — they must be validated against an allowlist.

**Fix direction:** Define an explicit set of allowed column names and validate `row.keys()` against it before building the SQL string.

---

### HIGH-14 — Security: encryption + cookie posture

- `server/src/utils/encryption.js:8` — AES-256-GCM with a 16-byte IV. NIST recommends 12 bytes. `dynoToken.js` correctly uses 12 — they're inconsistent and an encrypted secret from one can't be decrypted by the other.
- `server/src/services/cookieAuth.js:5–9` — `sameSite: 'lax'` on `rb_auth` cookie in production. For a B2B dashboard with no third-party redirect flows, `'strict'` is safer with no UX cost.
- `server/src/controllers/superadmin.controller.js:529–534` — `rotateDynoToken` stores the `tokenSecret` as raw hex on the Restaurant doc, not via `encryptSecret`. The access token is correctly encrypted; only the secret is plain.

---

## 3. MEDIUM severity issues

### Server / Brain proxy

- `server/src/controllers/brain.controller.js:230–250` — `getPulse` returns a hardcoded 200 with all-zero fields when the brain is down, instead of 503. The dashboard renders "0 orders, ₹0 revenue" as if real. Every other brain controller correctly returns 503 on null.
- `server/src/routes/brain.routes.js:10–16` — pulse gated on `requirePlanFeature('digest')`. May be unintentional coupling.
- `server/src/services/cron.service.js:763–789` (`startHealthScoreCron`) and `:905–938` (`startDynoStalePendingCron`) — `setInterval`-style cron handlers without `.catch()` around the inner async call. Unhandled rejection in either crashes the process.
- `server/src/controllers/aggregator.webhook.controller.js:28` — `receiveOrders` has no cap on the `orders` array size. A 10k-entry payload triggers thousands of DB ops in a single request.

### Dashboard

- `client/src/hooks/useSocket.js` — creates a new `io()` per component invocation. Dashboard, KDS, Orders, CaptainQueue, AggregatorRingModal, `useAggregatorRing` all open separate connections per session (5+ parallel).
- `client/src/layouts/OwnerLayout.jsx:132` — refetches `/restaurants/me` on every route change, causing a brief plan-gate flash on each navigation and unnecessary load.
- `client/src/components/owner/PrinterModeSelector.jsx:43–44` — newly generated `printAgentToken` displayed via `window.prompt()`. Mobile Safari can suppress it; the token is then lost.
- `client/src/pages/owner/UnifiedInventoryPage.jsx:113–120` — summary stat chips render `data?.summary` on tabs (`suppliers`, `waste`, etc.) where the unified payload isn't fetched, showing stale or null stats.
- `client/src/components/superadmin/DynoIntegrationPanel.jsx:9` — reads `featureOverrides.aggregatorSync` directly instead of `hasPlanFeature(restaurant, 'aggregatorSync')`. Tier-level enables don't reflect.
- `client/src/components/owner/AgentStatusPill.jsx:9, 25` — gates on `printerType !== 'agent'` returning `null`. Restaurants on un-migrated legacy enums get no pill at all.

### Customer PWA

- Group ordering "Start group" CardRow is rendered unconditionally in `MorePage.jsx:82-153` and `CustomerSessionLayout.jsx:1594-1608`. The server gates on plan; the PWA shows the button to free-tier diners who then get an opaque 402/403.
- `customer-pwa/src/hooks/usePaymentGateway.js:123–149` — PhonePe and Paytm redirects save `__rb_payment_pending` to `sessionStorage`, but no code reads it back on return. The customer lands back at the PWA root with their cart cleared and no order created.
- `customer-pwa/vite.config.js:12–45` — service worker uses `registerType: 'autoUpdate'`. New SW activates only when all tabs are closed. Customers keep tabs open for 30–90 min, so deploys don't reach them. No `skipWaiting`+`clientsClaim`.
- `customer-pwa/src/orderStorage.js:87–96` — `isFreshSessionEntry()` uses `document.referrer` to detect QR scans. Empty on iOS native QR scanner → returns `true` → clears session → forces re-entry of name.

### Brain

- `sling-agentic-module/src/services/supabase_client.py:46` — `_invalidate_pool` uses deprecated `asyncio.get_event_loop().create_task()` with no strong ref. Python 3.12+ raises RuntimeError.
- `sling-agentic-module/src/services/hooks.py:195` — `init_hooks()` not idempotent. Any re-init (test setup, edge case lifespan re-entry) double-registers cost handler → 2x cost accounting.
- `sling-agentic-module/src/agent/registry.py:64–151` — `EXECUTORS = {}` is empty. Tier-2 LangGraph `tool_node` therefore executes zero tools. The active write path is `ask_graph.py`; `risk_scorer` + `guardrails` for write tools are wired but never triggered.
- `sling-agentic-module/src/agent/tools/parallel_executor.py:166–173` — `asyncio.gather(*coros)` without `return_exceptions=True`. A `BaseException` (e.g., CancelledError) in one tool cancels the rest silently and breaks result indexing.
- `sling-agentic-module/src/services/hooks.py:190` + `orchestrator/ask.py:73` + `agent/ask_graph.py:51` — `asyncio.create_task(...)` without a strong reference; tasks GC-eligible before completion.
- `sling-agentic-module/src/agent/dream.py:58–70` — `should_dream` first-run path triggers immediately if `total > 0`, bypassing the 5-session and 24h guards.

### Security

- `server/src/app.js:73–85` — CORS wildcard subdomain check via `PWA_DOMAIN` allows HTTP origins in production. Add `origin.startsWith('https://')` check in prod.
- `server/src/controllers/superadmin.controller.js:537–541` — `rotateDynoToken` falls back to a hardcoded `https://api.restrobomb.com/...` URL when env vars (`PUBLIC_API_BASE_URL` / `API_BASE_URL`) are unset. Operators in staging/dev who paste this URL point staging tokens at production.

---

## 4. LOW severity issues

- `customer-pwa/src/layouts/CustomerSessionLayout.jsx:1128–1329` — `placePlaceOrder` double-submit risk on slow network (no idempotency guard, `placing` state can race).
- `client/src/pages/owner/InventoryPage.jsx:96–113` — `activate` (offer suggestions) catches errors with an empty block, hiding 4xx/5xx from the user.
- `client/src/pages/owner/InventoryPage.jsx:209–214` — `StockDashboard` fetch has no `.catch` or `.finally`; failed loads spin forever.
- `server/src/controllers/brain.internal.controller.js:15–23` — `BRAIN_INTERNAL_SECRET` has no minimum-length check on startup. Should be enforced in `npm run preflight`.
- `sling-agentic-module/src/agent/compaction.py:97` + `dream.py:194` — Haiku model ID hard-coded as a string literal instead of `settings.primary_model`.
- `sling-agentic-module/src/agent/guardrails.py:61–84` — `ACTION_PERMISSIONS` and `ACTION_RATE_LIMITS` use placeholder names that don't match real owner tool names; rate limits never apply to actual writes (`update_item_availability`, `update_item_price`, `create_announcement`).
- E2E coverage gaps in `e2e/`: no test for print job queue + ack, GST report, KDS state transitions, superadmin token-rotation → Dyno → state-machine.
- CLAUDE.md says brain has 21 routers; `app.py` actually mounts 22.

---

## 5. Suggested fix order

This is a recommendation — adjust to whatever you're optimising for (revenue protection, support burden, AI cost, etc.).

### Tier 1 — Fix before next deploy
These are silent failures that affect already-shipped features:

1. **HIGH-1** Print agent legacy gates (3 server controllers + 6 client files). Symptom: KOT reprint, test print, bill-close invoice all break for migrated restaurants.
2. **HIGH-3** `enqueueAggregatorAvailabilitySync` stub. Symptom: Swiggy/Zomato shows sold-out items as available.
3. **HIGH-6** React socket `socket.off(eventName)` bug. Symptom: live order updates stop across the dashboard.
4. **HIGH-4** Webhook handlers without try/catch. Symptom: Node process crash on any Dyno DB hiccup.
5. **HIGH-10** Customer PWA `placeOrder` raw fetch to wrong endpoint. Symptom: silent order failures, no timeout, wrong route.

### Tier 2 — Fix this sprint
6. **HIGH-2** `stockMutator` rule violations (`dailyStock` reopen, ingredient creation).
7. **HIGH-5** Dyno illegal-transition resets `dynoStatusUpdatedAt`.
8. **HIGH-12** Fleet PWA 401 runaway loop.
9. **HIGH-11** Customer PWA debug `?debug=1` PII leak.
10. **HIGH-14** Security hygiene (12-byte IV, sameSite strict, encrypt tokenSecret).
11. **HIGH-13** Brain SQL column-name allowlist.

### Tier 3 — Decide then act
12. **HIGH-7** Reports Hub — build it from the existing spec, or remove the section from CLAUDE.md.
13. **HIGH-9** Brain LLM provider — fix `build_agent_llm()` to make Anthropic primary.
14. **HIGH-8** Brain orchestrator cost-tracking refactor (15 files, all similar shape — good candidate for a single refactor PR with a shared helper).

### Tier 4 — Cleanup / hygiene
15. All MEDIUM and LOW items grouped by file.

---

## 6. Spec/plan cross-references

When fixing items above, read the matching design first:

- Print agent (HIGH-1): `docs/superpowers/specs/2026-05-06-print-agent-unification-design.md`, `docs/superpowers/plans/2026-05-06-print-agent-unification.md`
- Dyno (HIGH-3, 4, 5, 14): `docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md`, `docs/superpowers/plans/2026-05-02-dyno-aggregator-rewrite.md`
- Reports Hub (HIGH-7): `docs/superpowers/specs/2026-05-03-gst-report-design.md`, `docs/superpowers/plans/2026-05-03-gst-report-and-b2b-billing.md`
- Unified inventory (HIGH-2, 3): `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md` + 4 phase plans
- KOT: `docs/superpowers/specs/2026-05-01-kot-printing-design.md`, `docs/superpowers/plans/2026-05-01-kot-printing.md`

---

## 7. Unmerged work to be aware of

Two recovery branches hold work that didn't land on `main`:

- `recover/whatsapp-tech-provider` — WhatsApp Meta Tech Provider integration (Embedded Signup, per-restaurant WABA, template auto-provisioning). Spec: `2026-04-11-whatsapp-tech-provider-design.md`. Currently blocked on Meta App Review.
- `recover/offline-mode-phase-1` — Customer PWA offline mode work.

If you touch the customer PWA or WhatsApp service, decide whether to cherry-pick from these branches first or accept the rebase debt later.

---

**End of audit.** Updates to this doc go below as we work through items. Track decisions inline so future sessions can read this as a single source of truth.
