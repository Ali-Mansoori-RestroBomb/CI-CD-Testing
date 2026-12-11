# WhatsApp via Baileys (E-bill + Pulse + Marketing) — Design Spec

**Date:** 2026-07-04
**Branch:** `feat/whatsapp-baileys` (off current `main`)
**Supersedes (for now):** the Meta Tech-Provider approach on `feat/whatsapp-tech-provider` (not adopted — requires Meta business verification + App Review + per-restaurant embedded signup, none done/tested).

## 1. Goal & Motivation

Let restaurants use WhatsApp for three things without becoming a Meta Tech Provider:
1. **E-bill** — on bill settle, send the receipt (PDF) to the customer, **from the restaurant's own number**.
2. **Pulse** — the daily AI digest to the **owner**, from **our** number.
3. **Marketing** (Phase 2) — restaurants send promotions **from their own number** to **their opted-in customers**.

Chosen mechanism: an **open-source, in-process [Baileys](https://github.com/WhiskeySockets/Baileys) module** (MIT) embedded in the existing Node server — **no Evolution API, no Docker, no Postgres/Redis, no extra service.** This fits the current **4 GB single-box** constraint (Node API + Python brain already resident; Mongo is Atlas/remote). Messages incur **no per-message Meta fee** (Baileys links a real number as a device, like WhatsApp Web); the cost is **ToS/ban risk**, which a dedicated anti-ban engine mitigates (not eliminates — see §7).

**Honest ceiling (stated up front):** Baileys is unofficial and against WhatsApp ToS. Bans are decided by Meta's opaque, changing system; **no client engine can guarantee zero bans** (India: unofficial tools see high ban rates). The design's job is **risk reduction + fast failure detection**, and a **swappable transport** so any number can later move to the official Cloud API without changing callers.

## 2. Scope

- **v1:** WhatsApp core (session manager + sender abstraction + anti-ban engine + consent + send log + owner Settings UI) **+ Pulse** (our number) **+ E-bill** (restaurant number).
- **Phase 2:** **Marketing** (opt-in customer lists, campaign composer, strictest anti-ban) — reuses the entire core.
- **Unchanged / out of scope:** the existing Meta-Graph sends on `main` (`whatsapp.service.js`: order alerts, review nudge, inventory offers, prep/peak alerts) stay as-is; we do **not** rip them out. They may later be routed through the new sender abstraction, but that is not part of this spec.
- **No backend framework changes**; ES modules; Mongoose models; existing plan-gating patterns.

## 3. Architecture

```
                RestroBomb Node server (single process, PM2)
  ┌────────────────────────────────────────────────────────────────┐
  │  callers:  Pulse cron   settle(markBillDone)   [Marketing P2]    │
  │                 │             │                     │            │
  │                 ▼             ▼                     ▼            │
  │         whatsappSend({ from, to, kind, payload })  ← ABSTRACTION │
  │                 │                                               │
  │                 ▼                                               │
  │         Anti-ban OutboundQueue  (caps · jitter · warmup · gate) │
  │                 │                                               │
  │        ┌────────┴─────────┐                                     │
  │        ▼                  ▼                                     │
  │  Baileys transport   Official Graph transport (existing,        │
  │   (SessionManager)    whatsapp.service.js — future per-number)  │
  │        │                                                        │
  │   Map<key → WASocket>  (our number + one per restaurant)        │
  │        │  auth-state ↕ Mongo (WhatsappAuthState)                │
  └────────┼────────────────────────────────────────────────────────┘
           ▼
      WhatsApp (linked-device protocol)
```

Key properties:
- **In-process for v1** (no HTTP hop, no extra service). Each Baileys socket's errors are caught at the socket boundary and **never propagate to crash the API** (robust per-socket error isolation).
- **Extraction-ready by construction (hard requirement).** The whole module sits behind a single **process-agnostic facade** — `whatsappGateway` — whose methods (`linkNumber`, `getStatus`, `unlink`, `whatsappSend`, and an event subscription) are shaped **as if they were remote calls** (async, serializable args/returns, no shared in-memory objects leaking to callers). In v1 the facade is a direct in-process call; extracting Baileys to its own PM2 worker (or its own VM) later = swapping the facade's internals for a thin local transport (HTTP/IPC/queue) **with zero caller changes and no schema changes** (auth-state already lives in shared Mongo). No caller ever imports Baileys or a socket directly — only `whatsappGateway`. This is the migration path the pilot scale (§8) may force.
- **Sender abstraction** (`whatsappSend`) is the single choke point every caller uses; transport (Baileys now / official Graph later) is chosen per-number, invisible to callers. It composes *under* the gateway facade so both the transport swap (Baileys↔official) and the process swap (in-process↔worker) are independent and caller-invisible.
- **Auth-state in Mongo** (not files) so sessions survive restarts, are shared across in-process/worker deployments, and work in one place.

## 4. Components & Files

New module: `server/src/services/whatsapp/` (v2 layer; distinct from the existing `whatsapp.service.js` which stays):

| File | Responsibility |
|---|---|
| `sessionManager.js` | `Map<instanceKey → WASocket>`. Link a number (start socket, surface QR/pairing-code), reconnect on drop (per `DisconnectReason`), teardown/unlink, expose status (`connecting|qr|connected|logged_out|banned`). Loads all persisted instances on boot. |
| `mongoAuthState.js` | Implements Baileys' `AuthenticationState` (creds + signal keys) backed by a `WhatsappAuthState` collection, per instance. (Custom, MIT-pattern — no Evolution code.) |
| `sender.js` | `whatsappSend({ from, to, kind, payload })` → resolves transport for `from`, enforces the queue, returns a send result; supports `kind: 'text' | 'document'` (PDF e-bill via Baileys `sendMessage` document). |
| `outboundQueue.js` | The anti-ban engine (§7): per-number caps, jitter, warm-up, opt-in gate, health/circuit-breaker, retry/backoff, persistence of counters. |
| `consent.service.js` | Record/read opt-in per (restaurant, phone); enforce the hard gate; handle opt-out (STOP) keywords from inbound. |
| `events.js` | In-process handlers for `messages.upsert` (inbound / STOP), `messages.update` (delivery/read receipts → health), `connection.update` (status, ban detection). |
| `pulse.whatsapp.js` | Thin Pulse delivery: format (reuse existing `formatPulseWhatsApp`) + `whatsappSend` from our instance. |
| `ebill.whatsapp.js` | Build PDF via existing `buildInvoiceBuffer`/`generateInvoicePdf`, send as document from the restaurant instance. |
| `controllers/whatsappSettings.controller.js` + route | Owner API: start link (returns QR), status, unlink, toggle e-bill/pulse, opt-in list. |

New models (`server/src/models/`):
- `WhatsappInstance` — `{ restaurantId, instanceKey, phone, purpose: 'restaurant'|'platform', status, warmupStartedAt, warmupStage, dailyCount, dailyCountYmd, healthScore, lastError, createdAt }`.
- `WhatsappAuthState` — `{ instanceKey, credsJson, keys: {...} }` (Baileys auth persistence; may be split creds vs keys docs for write efficiency).
- `WhatsappSendLog` — append-only `{ restaurantId, instanceKey, to, kind, campaignId?, status, error?, ts }` (audit + health analytics).
- Consent: a `WhatsappOptIn` collection `{ restaurantId, phone, status: 'in'|'out', source, ts }` (or an embedded field on an existing customer record — chosen in the plan; a dedicated collection is preferred for opt-out auditing).

Client: `client/src/pages/owner/WhatsAppSettings.jsx` — link number (QR via `qrcode.react` + live status polling / socket), connection badge, toggles for E-bill and Pulse, opt-in overview. Gated by a plan feature (`whatsapp`, added to `plans.js`).

Dependency: add **`@whiskeysockets/baileys`** to `server/package.json` (+ its peer `qrcode` for terminal/testing; the client already has `qrcode.react`). No other new runtime deps.

## 5. Data Flows

### Pulse (our number)
Keep the existing 6 AM generate / 7 AM deliver cron shape (`cron.service.js`), but delivery calls `pulse.whatsapp.js` → `whatsappSend({ from: platformInstance, to: owner.phone, kind: 'text', payload })` through the queue. Low volume, 1:1. Owner opt-in required (owners are our users; opt-in captured at onboarding/settings).

### E-bill (restaurant number)
Hook the settle path `markBillDone` (`table.controller.js`): after the session closes, if the restaurant has E-bill enabled **and** a connected instance **and** the customer phone is present **and** opted in → `ebill.whatsapp.js` builds the PDF (`buildInvoiceBuffer`) and `whatsappSend({ from: restaurantInstance, to: customerPhone, kind: 'document', payload: { pdf, caption } })`. Missing phone → cashier prompt at settle (client) or skip. 1:1, transactional, expected by the customer → lowest risk.

### Marketing (Phase 2)
Owner composes a campaign to an **opted-in** customer segment; enqueued through the anti-ban engine from the restaurant instance with the **strictest** caps/warm-up/variation; **ideally a separate campaign number** (or enforced cooldown) so a marketing ban cannot kill e-bill on the same number. Full detail deferred to the Phase 2 spec.

## 6. Session lifecycle

- **Link:** owner clicks "Connect WhatsApp" → server starts a Baileys socket for `instanceKey`, emits QR (or pairing code) to the UI → owner scans with the restaurant phone → `connection.update: open` → persist creds, mark `connected`.
- **Persistence:** all creds/keys in Mongo; on server boot, `sessionManager` reloads every `WhatsappInstance` and reconnects.
- **Reconnect:** on `connection.close`, inspect `DisconnectReason` — transient (restart/timeout) → auto-reconnect with backoff; `loggedOut`/`401`/`403` → mark `logged_out`/`banned`, stop, surface "re-link needed" to owner.
- **Unlink:** owner disconnect → logout socket, delete auth-state, mark instance removed.

## 7. Anti-ban Engine (the core value — precise & self-protective, not a guarantee)

A deterministic, observable policy layer every send passes through. **Precision = strict rules + instrumentation + fast reaction**, explicitly *not* a no-ban guarantee (Meta decides).

**Per-number state machine:** `NEW → WARMING → ACTIVE → COOLING/FLAGGED → PAUSED → BANNED`. Each state carries hard caps and allowed message kinds.

**Deterministic controls (all config-driven):**
- **Warm-up curve** — new/linked number ramps daily allowance over ~2–4 weeks (e.g. day 1: 10, then geometric growth to a steady ceiling); only *successful* sends count toward ramp.
- **Caps** — per-number **daily** and **hourly** ceilings; **per-recipient frequency** cap (don't re-hit the same person too often).
- **Jitter** — inter-message delay sampled from a randomized distribution (e.g. 8–45 s, longer periodic breaks) — never fixed intervals or bursts.
- **Quiet hours** — no sends outside configured local hours.
- **Hard opt-in gate** — the send is dropped if the recipient is not opted-in. This is the single biggest lever (it directly lowers the block/report rate Meta weights most). Opt-out (STOP) is honored instantly.
- **Content hygiene** — message-text variation (avoid identical bulk fingerprints), minimal links to cold contacts. E-bill's document is expected, so exempt.

**Live health signals → automatic reaction:**
- Send failures / Baileys error codes → backoff, decrement health.
- Delivery/read-receipt ratios per number → low ratio trips COOLING.
- `connection.update` logout with `401/403` (banned / logged out) → immediately mark `banned`, **pause the number, alert the owner.**
- A rolling **per-number health score**; crossing a threshold auto-pauses (circuit breaker). A **global** breaker halts all campaigns if ban-rate across numbers spikes.

**Segregation:** marketing must not run on the number carrying transactional e-bill (separate number or enforced cooldown), so a campaign-triggered ban can't take down receipts.

**Observability:** `WhatsappSendLog` + per-number counters power an ops view (sends, delivery ratio, health, state) and alerting. Kill-switches: global + per-number pause.

## 8. Ops / Infra (4 GB box, ~26 concurrent sessions)

**Pilot scale: 20–25 restaurants** → ~**25 restaurant sessions + 1 platform (our-number) session ≈ 26 concurrent Baileys sockets.**

- **RAM math (honest).** With **no in-memory message store** (we keep *only* auth-state, persisted to Mongo), a Baileys socket runs ≈ **25–45 MB**. So ~26 sessions ≈ **~0.7–1.2 GB**. On a 4 GB box already running the Node API + Python brain, that is **feasible but genuinely tight** — plan for it, don't assume slack.
- **Memory discipline (required):** do **not** instantiate Baileys' in-memory store; disable history sync / unnecessary event buffering; cap per-socket buffers; keep chat/message data out of RAM (we only need send + status + opt-out signals).
- **Extraction is a likely *pilot-time* need, not just "later."** At ~26 sessions the RAM pressure alone may justify moving the `whatsappGateway` into its **own PM2 process** (still same box, still no Docker) so WhatsApp memory/crashes are isolated from the API. Because the facade (§3) is built process-agnostic from day one, this is a **deployment change, not a rewrite**. A further step (own small VM) is the same swap. Sequence: ship in-process → watch `free -h`/RSS under real session load → flip to worker if headroom < comfortable.
- **Resilience:** per-socket error boundaries; staggered reconnects on boot (don't reconnect all 26 at once — jittered startup to avoid a thundering herd / rate-limit).
- **Before pilot:** measure actual RSS per connected session on the box with `free -h` and per-process RSS, publish the concrete per-session number and the safe max for 4 GB, and decide in-process vs worker from that measurement.

## 9. Risks & Caveats (honest)

- **ToS violation + ban risk** — unavoidable with Baileys; mitigated (§7) not removed. Set restaurant expectations; provide the official-API escape hatch as the long-term path.
- **Protocol breakage** — WhatsApp changes can break Baileys; we track upstream and update the dependency. Treat as ongoing maintenance.
- **In-process coupling** — a pathological Baileys error must not crash the API; enforced via error boundaries + tests. Worker extraction is the escalation.
- **Phone availability** — dine-in customer phone depends on `pwaCustomerCapture`; e-bill needs the cashier fallback.
- **Consent** — no opt-in tracking exists today; this spec adds it, and it gates every send.
- **License** — Baileys is MIT (clean). We deliberately use **no Evolution code** (its Apache-2.0 usage-notification rider is avoided entirely).

## 10. Acceptance Criteria

1. An owner can **link** a WhatsApp number via QR in the Settings page; status shows `connected`; the session **survives a server restart** (reconnects from Mongo auth-state).
2. On **bill settle**, an opted-in customer with a phone receives the **PDF e-bill** from the **restaurant's** number; missing-phone path degrades gracefully (cashier prompt / skip); non-opted-in is never messaged.
3. **Pulse** is delivered daily to the owner from **our** number via the queue.
4. Every send passes the **anti-ban engine**: warm-up, caps, jitter, quiet hours, and the **hard opt-in gate** are enforced and unit-tested; opt-out (STOP) suppresses future sends.
5. A `401/403` logout marks the number `banned`, **pauses it**, and alerts the owner; a health-score threshold trips the circuit breaker.
6. All sends are recorded in `WhatsappSendLog`; per-number counters/health are queryable.
7. The **sender abstraction** is the sole send path; a number can be pointed at the official Graph transport later **without changing any caller**.
8. No new external service, no Docker; only `@whiskeysockets/baileys` added. Existing Meta-Graph sends on `main` are untouched.
9. A pathological error in one Baileys socket does not crash the Node process (error-boundary test).
10. **Extraction-ready:** no caller imports Baileys or a raw socket — every access goes through the `whatsappGateway` facade, whose methods are async with serializable args/returns (enforced by a boundary test/lint). Moving the gateway to a separate PM2 worker requires **zero caller changes and zero data-model changes**.
11. **Memory discipline:** no Baileys in-memory store is instantiated; per-connected-session RSS is measured on the target box and the documented total for ~26 sessions fits the 4 GB budget alongside the API + brain; boot uses staggered/jittered reconnects.

## 11. Out of Scope / Deferred

- **Marketing** (Phase 2 — own spec): campaign composer, opt-in list management, segmentation, separate campaign number.
- Migrating existing order-alert/review-nudge/inventory/prep Meta-Graph sends onto the new abstraction.
- Official Cloud API cutover (business verification, templates) — the abstraction is *ready* for it; the migration is a separate effort.
- Worker-process extraction of the Baileys module (only if scale/isolation requires).
- Inbound conversational handling beyond opt-out/STOP and receipts.
