# Restrobomb Connect — Ingest Foundation (Spec A)

**Date:** 2026-05-28
**Owner:** Sahil
**Status:** Draft v1 — awaiting review
**Branch:** `connect`
**Strategy refs:**
- PRD: `Restrobomb_Connect_Data_Exporter_PRD.docx`
- Privacy Policy: `Restrobomb_Connect_Privacy_Policy.docx`
- Terms of Service: `Restrobomb_Connect_Terms_of_Service.docx`

> **Internal document.** Names third-party POSes (Petpooja etc.) for engineering clarity. Per PRD §3.4 and Section 2.7 of this spec, those names must not appear in any user-facing, legal, or marketing surface.

---

## 1. Background and Scope

### 1.1 What we're building

Restrobomb Connect is the owner-side acquisition wedge: an existing-POS-agnostic data exporter (CSV + Chrome extension) feeding an intelligence layer (Pulse, Alerts, Forecast, Ask) on top of restaurant data the owner already has. The wedge replaces our originally-planned consumer Finder, which has been displaced by DoorDash (Zesty) and Google AI Mode (live in India since April 2026).

The PRD describes ~10 sub-systems spanning multiple months. **This spec covers Spec A — Ingest Foundation only**, the first of three planned sub-projects:

- **Spec A — Ingest Foundation (this document)** — backend ingest plumbing, canonical schema, two-pipeline boundary, first Pulse, audit + export, legal click-throughs, Chrome extension framework + Petpooja automator. ~4 weeks.
- **Spec B — Additional POS automators** — TmBill, DotPe, Posist/Restroworks, Ristro365. Same framework, new content scripts. ~3 weeks.
- **Spec C — Commercial wrapper** — trial-expiry enforcement, soft-wall + grace period, payment collection, suspend/reactivate, dashboard plan-gating UI, delete API, grievance officer UI. ~2 weeks.

### 1.2 What's in Spec A

| Capability | PRD ref |
|---|---|
| CSV Universal Importer with auto-detect for 5 POSes (Petpooja, TmBill, DotPe, Posist/Restroworks, Ristro365) | §5.1 / A1 |
| Canonical schema + per-POS normalisers | §5.5 / A5 |
| Two-pipeline boundary + anonymisation function | §7.2 |
| Four `/brain/extension/*` endpoints (thin wrappers over existing orchestrators) | §6.1 / B1 |
| First-Pulse screen (deterministic aggregation, not LLM) | §5.3 |
| Audit log with ≥400-day retention | PP §10.1(d) |
| 30-day data-export API | ToS §14.4 |
| DPA + minor-data attestation click-throughs | PP §1.2, §8A |
| Restaurant.connect subdoc (trial-clock fields, status, primary phone for one-trial-per-phone) | this spec |
| Chrome extension scaffold: manifest, service worker, popup, content-script framework, chip overlay (shadow DOM), pairing protocol | §5.2 / A2 |
| Petpooja DOM automator with three capture strategies, version sniff, multi-selector fallback chain | §5.2 |
| Background sync via `chrome.alarms` + tab-focus trigger | §6.4 / B4 |

### 1.3 What's out of scope (Spec B/C or later)

- Other POS automators (TmBill, DotPe, Posist, Ristro365) — Spec B; CSV import covers them in Spec A
- Trial-expiry enforcement, payment collection, suspend/reactivate — Spec C
- Cross-restaurant intelligence as a paid moat — Spec C+
- WhatsApp proactive alerts + daily digest — Spec C
- Live order-stream observation (context-aware reading PRD §6.3) — v2
- Real-time order push from POSes — v2
- DSR (Data Subject Request) form for Diners — Diners go through the Restaurant per PP §9.6
- Reports Hub / GST reports — separate roadmap items
- The official Posist/Restroworks API path — PRD P1, separate spec

---

## 2. Decisions Locked In (from brainstorming, 2026-05-28)

| # | Decision | Rationale |
|---|---|---|
| D1 | **Universal POS coverage from day one** | User correction to PRD's staged rollout. CSV path covers all 5 POSes from launch; extension stacks magic on top POS-by-POS. |
| D2 | **Trial: 30 days, then soft-wall + grace period** | Lowest signup friction; pressure to convert builds gradually. Enforcement is Spec C. |
| D3 | **One trial per phone number** | Phone-based, not GSTIN-based. Easier to register, addresses unregistered businesses. |
| D4 | **No card at signup. Soft-wall banner asks for payment at Day 30.** | Lowest friction; ToS §6.5-compliant (no auto-conversion without explicit consent). |
| D5 | **Top 5 POS CSV detectors at launch** | Petpooja, TmBill, DotPe, Posist/Restroworks, Ristro365. Covers ~90% of Indian mid-format restaurants. |
| D6 | **Extend existing Mongo collections with a `dataOrigin` tag** | Imported rows live alongside native rows in Order/MenuItem/Customer. Brain unchanged. Operational flows (KOT, kitchen socket, stock-mutator) skip non-native rows. |
| D7 | **Foundation + Commercial split, then per-POS automator follow-ons** | Spec A bundles the legally-mandatory foundation. Spec B = remaining automators. Spec C = commercial wrapper. |
| D8 | **One MV3 Chrome extension with modular per-POS content scripts** | Not five extensions. Shared services, single Web Store listing. |
| D9 | **Re-use the print-agent pairing protocol** for the extension | Mirror `printAgents[]` → `connectAgents[]`. Cloned endpoints with `kind=connect`. |
| D10 | **No POS names in user-facing surfaces, ever** | ToS / PP / dashboard / Web Store / marketing all use "your existing POS". Detected POS source recorded in DB + code only, never shown to owner. |
| D11 | **First Pulse is deterministic aggregation, not LLM** | <2s latency, no cost at scale, no hallucination risk on revenue figures. LLM enters from second Pulse onward. |
| D12 | **k-anonymity threshold K=5** for the boundary | Defensible starting point; can be tuned per-feature later. |
| D13 | **Audit log lives in same MongoDB cluster** (separate collection) | One backup/restore path. TTL handles retention. Avoids accidental leakage into Supabase training pipeline. |
| D14 | **Sling port stays 8080** (PRD §7.1 said 8000 — typo) | Confirmed in `sling-agentic-module/src/app.py:3` + CLAUDE.md. |

---

## 3. Architecture

### 3.1 Code layout (new + extended)

```
server/src/
├── routes/
│   └── connect.routes.js                    NEW — /api/v1/connect/*
├── controllers/
│   └── connect.controller.js                NEW
├── services/
│   ├── audit.service.js                     NEW
│   └── connect/                             NEW
│       ├── csvUpload.service.js
│       ├── detector.service.js
│       ├── normaliser.service.js
│       ├── ingest.service.js
│       ├── firstPulse.service.js
│       ├── posDisplayName.js                generic-label translation
│       └── detectors/
│           ├── petpooja.js
│           ├── tmbill.js
│           ├── dotpe.js
│           ├── posist.js
│           └── ristro365.js
├── middleware/
│   └── audit.middleware.js                  NEW
├── models/
│   ├── AuditLog.js                          NEW
│   ├── ConnectImport.js                     NEW
│   ├── GrievanceTicket.js                   NEW
│   ├── Restaurant.js                        EXTEND — connect, connectAgents
│   ├── Order.js, MenuItem.js, Customer.js   EXTEND — dataOrigin subdoc
│   └── …
└── scripts/
    └── migrate-add-data-origin-field.js          NEW

sling-agentic-module/src/
├── services/
│   └── boundary.py                          NEW — only writer to training_aggregates
├── orchestrator/
│   └── training_aggregator.py               NEW — boundary invocation
├── routes/
│   └── connect_ingest.py                    NEW — internal endpoint
└── supabase/migrations/
    └── 0007_training_aggregates.sql         NEW

client/src/
├── pages/owner/connect/
│   ├── ConnectImportPage.jsx                NEW
│   ├── ConnectConsentPage.jsx               NEW
│   └── ConnectFirstPulsePage.jsx            NEW
└── api/connect.js                           NEW

connect-extension/                           NEW top-level
├── manifest.json                            (generated by build)
├── vite.config.ts
├── src/
│   ├── background/
│   ├── content/
│   │   ├── chip/
│   │   └── automators/
│   │       ├── registry.ts
│   │       ├── petpooja/
│   │       └── _shared/
│   ├── popup/
│   ├── shared/
│   └── assets/
└── tests/
```

### 3.2 Data flow (end-to-end)

```
Manual path:                           Extension path:
Dashboard upload UI                    Petpooja tab + content script
       │                                       │
       └──────────────┬────────────────────────┘
                      │
                      ▼
              POST /api/v1/connect/imports
                      │
                      ▼
         ConnectImport record created
                      │
                      ▼
              CSV/XLSX parser (streaming)
                      │
                      ▼
              detector.service.js (auto-detect)
                      │
                      ▼
              normaliser.service.js (canonical mapping)
                      │
                      ▼
              ingest.service.js (Mongo bulkWrite + source tag)
                      │
                      ▼
       POST sling/internal/connect/aggregate
                      │
                      ▼
              boundary.py (anonymise + k-anon filter)
                      │
                      ▼
              training_aggregates (Supabase)
```

### 3.3 Adapter framework (POS plug-ins)

CSV-side detector contract:

```js
export const meta = { name: 'petpooja', priority: 10 };
export function detect(headerRow, sampleRows): number;  // 0.0–1.0 confidence
export function mapOrders(rows): CanonicalOrder[];
export function mapMenu(rows): CanonicalMenuItem[];
export function mapCustomers(rows): CanonicalCustomer[];
```

Extension-side automator contract:

```ts
export interface Automator {
  meta: { name: string; version: string };
  detect(): boolean;
  isAuthenticated(): boolean;
  triggerExport(req: ExportRequest): Promise<ExportEnvelope[]>;
  destroy(): void;
}
```

New POS in Spec B = one new file in `detectors/` + one new file in `connect-extension/src/content/automators/` + manifest update. Nothing else changes.

### 3.4 Trust boundary (visual)

```
Restaurant-specific (Mongo)               Training aggregates (Supabase)
┌────────────────────────────────┐       ┌─────────────────────────────┐
│ Order.customerPhone            │       │ restaurant_id               │
│ Order.customerName             │       │ hour_bucket                 │
│ Order.items[].quantity   ─────►│──────►│ item_id, item_category      │
│ Order.placedAt                 │       │ qty_sum, revenue_sum        │
│ Customer.phone, name           │       │ day_of_week, channel        │
└────────────────────────────────┘       │ weather_bucket (optional)   │
            ▲                            │ source_pos                  │
            │                            └─────────────────────────────┘
            │                                       ▲
   single boundary function ───────────────────────┘
   (boundary.py)
```

---

## 4. Data Model

### 4.1 Canonical schema

| Entity | Fields | Pipeline |
|---|---|---|
| CanonicalRestaurant | `restaurant_id`, `name`, `area`, `cuisine`, `pos_source` | Both (id only in training) |
| CanonicalOrder | `order_id`, `restaurant_id`, `placed_at`, `channel`, `total`, `payment_method`, `customer_ref?` | Restaurant-specific |
| CanonicalOrderLine | `order_id`, `item_id`, `qty`, `unit_price`, `modifiers[]`, `line_total` | Both (aggregated in training) |
| CanonicalItem | `item_id`, `name`, `category`, `price`, `cost?` | Both |
| CanonicalCustomer (Diner) | `customer_id`, `name`, `phone`, `email`, `first_seen_at`, `last_seen_at` | **Restaurant-specific only** |
| CanonicalInventoryMovement | `item_id`, `qty_in`, `qty_out`, `timestamp` | Restaurant-specific |
| CanonicalAggregate | `restaurant_id`, `hour_bucket`, `item_id`, `category`, `qty_sum`, `revenue_sum`, `day_of_week`, `channel`, `source_pos`, `weather_bucket?` | **Training only** |

### 4.2 `dataOrigin` subdoc — extension of Order, MenuItem, Customer, Ingredient-movement

```js
dataOrigin: {
  kind: { type: String, enum: [native (no quotes), 'tmbill', 'dotpe', 'posist', 'ristro365'], default: 'native', index: true },
  importId: { type: ObjectId, ref: 'ConnectImport', index: true },
  importedAt: { type: Date }
}
```

**Operational-flow guards** (added to existing controllers/services):
- `kot.service.js` — skip orders where `dataOrigin.kind !== 'native'`
- `printer.service.js` (queue) — skip imported orders
- `order.socket.js` — don't emit `order:new` for imported orders
- `stockMutator.service.js` — imported `InventoryMovement` rows skip `recomputeAvailability`
- Whatsapp/email/SMS notification senders — skip imported

**Migration:** `migrate-add-data-origin-field.js` backfills `dataOrigin.kind = 'native'` on all existing rows. Idempotent.

### 4.3 `Restaurant.connect` subdoc

```js
connect: {
  enabled: { type: Boolean, default: false },
  posSource: { type: String, enum: ['petpooja','tmbill','dotpe','posist','ristro365','other'] },

  trial: {
    startedAt: Date,
    expiresAt: Date,
    graceUntil: Date,
    status: { type: String, enum: ['trial','grace','suspended','active','terminated'], default: 'trial' }
  },

  dpa: {
    acceptedAt: Date,
    version: String,
    acceptedByUserId: ObjectId,
    ipAddress: String
  },

  minorAttestation: {
    acceptedAt: Date,
    version: String,
    acceptedByUserId: ObjectId
  },

  primaryPhoneNumber: { type: String, index: true },
  lastImportAt: Date,
  totalRowsImported: { type: Number, default: 0 }
}

connectAgents: [{
  token: String,
  agentId: String,
  platform: { type: String, enum: ['chrome','edge','firefox','safari'] },
  version: String,
  posSource: String,
  installedAt: Date,
  lastSeenAt: Date,
  userAgent: String
}]
```

Partial unique index on `connect.primaryPhoneNumber` where `connect.trial.startedAt` exists, to enforce one-trial-per-phone (D3). Sparse multikey index on `connectAgents.token` (mirrors `printAgents.token`).

### 4.4 New collections

**`ConnectImport`** — one row per upload session, audit anchor.

```js
{
  _id, restaurantId,
  posSource: String,
  detectorVersion: String,
  uploadedByUserId: ObjectId,
  uploadedAt: Date,
  files: [{ name, size, sha256, entityType }],
  status: { enum: ['uploading','parsing','mapping','ingesting','aggregating','completed','completed_partial','failed','cancelled'] },
  counts: { ordersIngested, orderLinesIngested, menuItemsIngested, customersIngested, inventoryMovementsIngested, rowsSkipped, rowsFailed },
  errors: [{ row, file, reason }],   // capped at 100
  completedAt: Date
}
```

**`AuditLog`** — PP §10.1(d) compliance.

```js
{
  _id, timestamp,
  restaurantId: { index: true },
  actorType: { enum: ['user','system','brain','cron'] },
  actorId: ObjectId,
  action: String,
  targetEntity: String,
  targetCount: Number,
  ip: String,
  userAgent: String,
  metadata: Mixed
}
```

TTL index on `timestamp` set to **400 days**. Insert-only privilege at DB level.

**`GrievanceTicket`** — PP §12 compliance.

```js
{
  _id, restaurantId, openedAt, openedByUserId,
  subject, body,
  status: { enum: ['open','acknowledged','resolved'] },
  ackBy, ackAt, resolvedBy, resolvedAt, resolutionNote,
  dpdpClassification: { enum: ['access','correction','erasure','consent_withdrawal','general'] }
}
```

### 4.5 Supabase migration `0007_training_aggregates.sql`

```sql
CREATE TABLE training_aggregates (
  id              BIGSERIAL PRIMARY KEY,
  restaurant_id   UUID NOT NULL,
  hour_bucket     TIMESTAMPTZ NOT NULL,
  item_id         UUID,
  item_category   TEXT,
  qty_sum         INTEGER NOT NULL,
  revenue_sum     NUMERIC(12,2) NOT NULL,
  day_of_week     SMALLINT NOT NULL,
  channel         TEXT NOT NULL,
  weather_bucket  TEXT,
  source_pos      TEXT NOT NULL,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_training_aggregates_restaurant_hour ON training_aggregates (restaurant_id, hour_bucket);
CREATE INDEX idx_training_aggregates_item_hour       ON training_aggregates (item_id, hour_bucket);
```

Deliberately absent columns: `customer_id`, `order_id`, `phone`, `name`, `email`, `delivery_address`. Boundary function refuses input containing any of these fields.

### 4.6 Indexes added

- `Order.{ restaurantId, placedAt, 'dataOrigin.kind' }`
- `MenuItem.{ restaurantId, 'dataOrigin.kind' }`
- `Customer.{ restaurantId, phone, 'dataOrigin.kind' }`
- `AuditLog.{ restaurantId, timestamp }`
- `ConnectImport.{ restaurantId, uploadedAt }`
- `GrievanceTicket.{ restaurantId, status, openedAt }`

---

## 5. Upload, Detection, Mapping, Ingest

### 5.1 Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/connect/imports` | Multipart upload, returns `{ importId, detectionResult, mappingPreview }` |
| `GET` | `/api/v1/connect/imports/:id` | Status + counts polling |
| `GET` | `/api/v1/connect/imports/:id/stream` | SSE progress events |
| `POST` | `/api/v1/connect/imports/:id/mapping` | Override or confirm column mapping |
| `POST` | `/api/v1/connect/imports/:id/confirm` | Commit mapping → start ingest |
| `DELETE` | `/api/v1/connect/imports/:id` | Cancel + rollback (pre-ingest only) |
| `POST` | `/api/v1/connect/consent` | Accept DPA or minor attestation |
| `GET` | `/api/v1/connect/consent/dpa?version=v0.1` | Public — read the DPA |
| `GET` | `/api/v1/restaurants/me/data/export` | 30-day data-export (ToS §14.4) |
| `POST` | `/api/v1/connect/grievance` | File a grievance ticket |
| `POST` | `/api/v1/connect/telemetry` | Batched extension telemetry, no PII |

Auth: `requireOwnerOrManager` on all (except DPA-read and `pair/claim`). Audit middleware wraps every endpoint.

### 5.2 Limits and storage

- Max 100 MB total per import session
- Max 10 files per session
- Accepted: `.csv`, `.xlsx`, `.xls`, `.tsv`, `.txt` (auto-sniff delimiter)
- Hard cap 500,000 rows total per session
- Temp storage: DO Spaces `connect-imports/{restaurantId}/{importId}/`, deleted on completion or after 7 days
- Rate limits: 5 imports/hour per restaurant, 5 imports/hour per IP

### 5.3 Detection algorithm

```js
async function detect(file) {
  const sample = await parseFirstNRows(file, 50);
  const candidates = await Promise.all(
    detectors.map(d => ({ name: d.meta.name, confidence: d.detect(sample[0], sample.slice(1)) }))
  );
  candidates.sort((a,b) => b.confidence - a.confidence);
  const best = candidates[0];
  if (best.confidence >= 0.80) return { source: best.name, confidence: 'high', detector: best };
  if (best.confidence >= 0.50) return { source: best.name, confidence: 'medium', suggestManualReview: true };
  return { source: null, confidence: 'low', fallback: 'manual_mapping' };
}
```

Per-detector heuristics combine (a) header-match ratio, (b) data-pattern checks (currency, date format), (c) presence of POS-specific marker columns.

### 5.4 Mapping preview response

```json
{
  "importId": "...",
  "detectionResult": { "source": "petpooja", "confidence": "high", "detector": "petpooja-v1" },
  "files": [{
    "name": "orders.csv",
    "entityType": "orders",
    "rowCount": 18402,
    "columnMapping": [
      { "source": "Bill No", "canonical": "order_id", "confidence": "high" },
      { "source": "Unknown_X", "canonical": null }
    ],
    "samplePreview": [/* first 5 canonical rows */]
  }]
}
```

Per D10, the detected POS name is not surfaced in any UI string — the dashboard renders "your POS export" generically. The `detectionResult.source` is used internally for adapter routing and analytics; it is never echoed back to the owner.

### 5.5 Ingest pipeline

```
1. Load confirmed mapping from ConnectImport
2. For each file in dependency order (menu → customers → orders → inventory):
     a. Stream rows (~1000 / chunk)
     b. Normaliser → canonical
     c. Mongo bulkWrite() with upsert keys:
          orders:     (restaurantId, dataOrigin.kind, externalOrderId)
          menuItems:  (restaurantId, dataOrigin.kind, externalItemId)
          customers:  (restaurantId, phone)
          inventory:  (restaurantId, dataOrigin.kind, externalRefId, timestamp)
     d. Every 1000 rows: update ConnectImport.counts; emit SSE
3. After Mongo writes complete:
     a. POST sling/internal/connect/aggregate { importId }
     b. Boundary function writes training_aggregates
4. Mark completed; emit final SSE with redirectTo=/connect/first-pulse
```

**Idempotency on re-upload:** sha256 dedup at file level + canonical-key upsert at row level. Re-uploads silently dedupe.

### 5.6 SSE progress events

```
event: progress
data: {"phase":"ingesting","entity":"orders","done":18402,"total":47193,"elapsedMs":12400}

event: completed
data: {"importId":"...","totalRows":47193,"redirectTo":"/connect/first-pulse"}
```

### 5.7 Failure modes

| Failure | Behaviour |
|---|---|
| Server restarts mid-ingest | `ConnectImport.status` stuck >5 min → marked `failed` with reason `server_restart`. Owner re-uploads. |
| Detection confidence <0.5 | Falls through to manual mapping UI. Owner can still proceed. |
| File parse error | Status `failed`, reason recorded, first 100 row errors stored. |
| Bulk-write conflict | `bulkWrite({ ordered: false })` continues past failures; logged in `errors[]` capped at 100. |
| Sling boundary call fails | Mongo data committed; status `completed_partial`; aggregation retries via cron (5 min, max 3). Restaurant-specific pulse works; cross-restaurant features wait. |
| Owner cancels mid-ingest | `DELETE` sets `cancelled` flag; ingest function checks each batch; rolls back via `deleteMany({ 'dataOrigin.importId': importId })`. |

---

## 6. Two-Pipeline Boundary + Anonymisation

> **This section is the auditable description required by ToS §8.3.**

### 6.1 What the boundary is

A single function `boundary.anonymise_for_training()` in `sling-agentic-module/src/services/boundary.py`. **The only code path** that writes to the `training_aggregates` table. Enforced by code review + CI grep check (mirrors the `stockMutator.service.js` single-write-path pattern in `CLAUDE.md`).

### 6.2 Forbidden input fields

The boundary's input pydantic model rejects records containing any of:

| Field | Type | Why |
|---|---|---|
| `customer.name` | direct PII | Person identifier |
| `customer.phone` | direct PII | Person identifier |
| `customer.email` | direct PII | Person identifier |
| `customer.address` | direct PII | Quasi-identifier |
| `customer.id` (canonical) | indirect | Stable id → trackable behaviour |
| `order.id` (canonical) | indirect | Order-level linkage |
| `order.notes` | direct | Free text often contains PII |
| `order.placed_at` | direct timestamp | Must be hour-truncated before reaching boundary |
| `order.delivery_address` | direct PII | Location |
| `order.rider_phone` | direct PII | Person identifier |
| `payment.upi_id` / `card.last4` | direct PII | Payment instrument linkage |
| `customer.dob` | direct PII | Minor detection + PII |

Presence of any forbidden field raises `BoundaryViolation`, logs `boundary.violation` to AuditLog, returns 500 to the caller, writes nothing.

### 6.3 Preserved fields (all safe by design)

| Field | Reason it's safe |
|---|---|
| `restaurant_id` | Restaurant consents per ToS §7.3 |
| `hour_bucket` (hour-truncated UTC) | Too coarse to identify an individual visit |
| `item_id`, `item_category` | Catalog ID, not person |
| `qty_sum`, `revenue_sum` | Aggregated over bucket |
| `day_of_week` | Coarse calendar bucket |
| `channel` | Three-bucket categorical |
| `weather_bucket` (optional) | Coarse categorical |
| `source_pos` | Which POS the data came from |

### 6.4 K-anonymity (D12)

```python
K_ANONYMITY_MIN = 5

def anonymise_for_training(orders):
    buckets = group_by(orders, key=lambda o: (
        o.restaurant_id,
        truncate_to_hour(o.placed_at),
        line.item_id,
        line.category,
        o.channel,
    ))
    aggregates = []
    for key, bucket_orders in buckets.items():
        if len(bucket_orders) < K_ANONYMITY_MIN:
            continue
        aggregates.append(Aggregate(...))
    return aggregates
```

Trade-off: small/quiet hours are dropped from training. Restaurant's own pulse/forecast uses full restaurant-specific data, never the aggregate — so dropping has no effect on per-restaurant features.

> **Implementation note (2026-05-30) — honest semantics.** The constant is named
> `MIN_BUCKET_ORDERS` in `boundary.py` (with a backward-compat alias
> `K_ANONYMITY_MIN`). It is an **order-count suppression floor, NOT per-diner
> k-anonymity.** Because every diner identifier is a forbidden input (§6.2), the
> boundary cannot count distinct diners — it can only count distinct orders in a
> `(restaurant, hour, item, category, channel)` bucket. A kept bucket of 5 orders
> may, in principle, be 5 orders from one regular customer. We additionally drop
> any bucket where a single order constitutes the entire bucket revenue (the most
> obvious single-actor cell). **`TODO(dpdpa-counsel)`:** reconcile the ToS §8.3
> "k-anonymity" wording with this order-count suppression before relying on the
> term in legal copy.

### 6.5 When the boundary runs

- **Per import** — Node calls `POST /internal/connect/aggregate { importId }` after ingest completes
- **Per native order (existing Restrobomb POS data)** — cron every 5 min runs the boundary on orders placed since last run
- **Idempotent** — first deletes existing rows for the affected `(restaurant_id, hour_bucket)` keys, then writes fresh

### 6.6 Audit on every boundary run

```js
{
  action: 'boundary.aggregate',
  actorType: 'system',
  restaurantId,
  targetCount: aggregatesWritten,
  metadata: {
    inputOrderCount, bucketsDroppedByKAnonymity, bucketsWritten,
    importId, boundaryVersion: 'v1.0'
  }
}
```

### 6.7 Audit-ready package

If an auditor asks, we hand over:
- `sling-agentic-module/src/services/boundary.py`
- `sling-agentic-module/tests/test_boundary.py`
- `sling-agentic-module/supabase/migrations/0007_training_aggregates.sql`
- Section 6 of this spec

That's the complete package. No other code can write to `training_aggregates`.

---

## 7. First Pulse + `/brain/extension/*`

### 7.1 First Pulse flow

After ingest completes, the dashboard redirects to `/connect/first-pulse`. The page calls `GET /api/v1/connect/first-pulse` which returns a deterministic aggregation (no LLM) over the imported data:

```
₹X total revenue · Y orders · over D days
Top item: Z (N orders)
Busiest day: <day-of-week>
Busiest hour: <hour>
📈 Next <day> forecast: ₹A (+B%)
```

The forecast is the only LLM-adjacent piece — it calls the existing `revenue_forecast.py` orchestrator with `horizon: '7d'`. Pure aggregation parts complete in <2 seconds.

### 7.2 Four `/brain/extension/*` endpoints

| Endpoint | Method | Backed by |
|---|---|---|
| `/api/v1/restaurants/:rid/brain/extension/pulse` | GET | existing `pulse.py` |
| `/api/v1/restaurants/:rid/brain/extension/alerts` | GET | existing `inventory_alerts.py` + anomaly detector |
| `/api/v1/restaurants/:rid/brain/extension/forecast` | GET | existing `revenue_forecast.py` |
| `/api/v1/restaurants/:rid/brain/extension/ask` | POST (SSE) | existing `ask.py` LangGraph |

Thin wrappers — call existing orchestrators with `source: 'connect_extension'` flag (shorter responses, mobile-friendly) and `historical_only: true` when restaurant has no native POS data.

### 7.3 What works on imported-only data (Spec A)

| Brain mode | Works on imported-only? |
|---|---|
| Pulse (historical) | ✅ |
| Pulse (today vs typical) | ⚠️ Partial — depends on background-sync freshness |
| Alerts (low stock / expiring) | ❌ Requires fresh inventory; defer until background sync ships in production |
| Alerts (anomaly within history) | ✅ |
| Forecast (revenue, demand) | ✅ |
| Ask | ✅ |

Low-stock alerts return a graceful "Connect background sync for fresher data" message.

### 7.4 Plan gating

Spec A leaves `/brain/extension/*` ungated. Spec C adds `requireConnectActive` middleware that checks `Restaurant.connect.trial.status` is in `['trial','grace','active']`; otherwise 402.

---

## 8. Audit Logging + Data-Export API

### 8.1 Logged actions

- **Read:** `read.orders`, `read.menu`, `read.customers`, `read.inventory`, `read.brain.pulse`, `read.brain.ask`, `export.full`
- **Mutation:** `import.start`, `import.completed`, `boundary.aggregate`, `boundary.violation`, `delete.customer`, `consent.dpa`, `consent.minor_attestation`
- **Auth/security:** `auth.login`, `auth.login_failed`, `connect.token_issued`, `connect.token_revoked`

### 8.2 Middleware

```js
export const auditMiddleware = (action) => async (req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', async () => {
    if (res.statusCode >= 500) return;
    await AuditLog.create({
      timestamp: new Date(startedAt),
      restaurantId: req.restaurant?._id ?? req.user?.restaurantId,
      actorType: req.user ? 'user' : (req.brain ? 'brain' : 'system'),
      actorId: req.user?.id,
      action,
      targetEntity: req.auditTargetEntity ?? null,
      targetCount: req.auditTargetCount ?? null,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      metadata: { statusCode: res.statusCode, durationMs: Date.now() - startedAt }
    });
  });
  next();
};
```

Applied per-route, not globally. Auth/health/static routes excluded.

### 8.3 Retention

`AuditLog.timestamp` TTL = **400 days** (≥1 year + 90-day grievance buffer per PP §12).

### 8.4 Who can read

- Superadmin: `GET /api/v1/superadmin/restaurants/:rid/audit?from=&to=`
- Owner: `GET /api/v1/restaurants/me/audit?from=&to=` (rate-limited)
- Auditors: superadmin manual export

### 8.5 Data-export API (ToS §14.4)

```
GET /api/v1/restaurants/me/data/export?entities=orders,menu,customers,inventory&format=zip
```

- Auth: `requireOwner`
- Streamed zip with one CSV per entity (or `format=jsonl`)
- Includes both native and imported data; each row carries `dataOrigin.kind`
- Rate-limited: 1 export per restaurant per 24h via Redis key `export:rate:{restaurantId}`
- Available during active/trial/grace/suspended states; 410 Gone after termination + 30 days
- Audit: `action: 'export.full'`

### 8.6 Delete API (placeholder)

`DELETE /api/v1/restaurants/me/data?confirm=DELETE_MY_DATA` returns 501 in Spec A; Spec C implements full flow.

### 8.7 Grievance flow (PP §12)

`POST /api/v1/connect/grievance { subject, body, classification }` available to authenticated owners + recently-terminated owners (30-day window). Server creates `GrievanceTicket`, emails `grievance@restrobomb.com`, posts to Slack webhook, logs `consent.grievance_filed`. 90-day SLA clock starts at `openedAt`. Resolution UI is Spec C.

---

## 9. Legal Flows: DPA, Minor Attestation, Install Consent

### 9.1 Sequence

```
Owner clicks "Connect"
   → [Step 1] DPA click-through    → Restaurant.connect.dpa
   → [Step 2] Minor attestation    → Restaurant.connect.minorAttestation
   → [Step 3a] Install Chrome extension (optional) → Install consent screen
   → [Step 3b] OR Drag-drop CSV path (no extension consent needed)
   → File flows to /api/v1/connect/imports
```

Steps 1+2 are one-time per restaurant. Step 3 fires per extension install.

### 9.2 DPA click-through

Scrollable modal, scroll-to-bottom-required. On accept:

```js
POST /api/v1/connect/consent
{ type: 'dpa', version: 'v0.1', acceptedFromUrl: '/connect/import', scrollCompleted: true }
```

Server writes `Restaurant.connect.dpa = { acceptedAt, version, acceptedByUserId, ipAddress: req.ip }`. Audit `consent.dpa`. Returns `{ next: '/connect/minor-attestation' }`.

DPA text lives at `docs/legal/dpa-v0.1.md`, served via `GET /api/v1/connect/consent/dpa?version=v0.1`. Versioned — version bump prompts re-acceptance on next login. Outline (to be finalised with counsel):

1. Parties (Restaurant = Fiduciary, Restrobomb = Processor)
2. Subject matter, duration, nature, purpose
3. Categories of Personal Data + Categories of Data Principals
4. Restrobomb's processor obligations
5. Restaurant's fiduciary obligations
6. Audit rights
7. Sub-processor flow-down
8. Term + termination + data return/deletion (mirrors ToS §14.4)
9. Schedule A — Technical and organisational measures (mirrors PP §10.1)
10. Schedule B — Sub-processors (initial: AWS/GCP, MongoDB Atlas, Supabase, DO Spaces, Anthropic, WhatsApp BSP)

### 9.3 Minor attestation

Owner ticks:

> "I confirm that the Restaurant Data I will share with Restrobomb does not include personal data of any customer (Diner) who, to my knowledge, is under 18 years of age. If I become aware of such data later, I will inform Restrobomb and remove it."

On accept: `POST /api/v1/connect/consent { type: 'minor_attestation', version: 'v0.1' }`. Writes `Restaurant.connect.minorAttestation`. Audit `consent.minor_attestation`. Returns `{ next: '/connect/import' }`.

`/connect/import` returns 412 with `code: 'DPA_NOT_ACCEPTED'` or `'MINOR_ATTESTATION_REQUIRED'` until both consents exist.

### 9.4 Install consent screen (extension first launch)

```
┌─────────────────────────────────────────────────────────┐
│   RESTROBOMB CONNECT                                    │
│                                                         │
│   We help your restaurant by reading data from your     │
│   existing POS — only when you're signed in, only when  │
│   you ask us to.                                        │
│                                                         │
│   We will:                                              │
│   ✓ Read order data from the POS you're signed into     │
│   ✓ Trigger the POS's own Export, like you would        │
│   ✓ Send the data to Restrobomb securely                │
│   ✓ Show you insights through Restrobomb surfaces       │
│                                                         │
│   We will NEVER:                                        │
│   ✗ Store your POS login                                │
│   ✗ Change your POS data                                │
│   ✗ Show you ads or sell your data                      │
│                                                         │
│   [ Continue → ]    [ Cancel ]                          │
│                                                         │
│   Read our Privacy Policy and Terms of Service          │
└─────────────────────────────────────────────────────────┘
```

- Plain English + Hindi toggle (DPDP §5)
- Privacy + Terms links must each be clicked at least once before Continue enables
- On Continue: extension stores `consentAcceptedAt` in `chrome.storage.local`; prompts pairing

### 9.5 Pairing protocol (reuses print-agent pattern, D9)

```
POST /api/v1/restaurants/me/connect-agent/pair/start  (owner) → { pairingId, shortCode, qrPayload, expiresAt }
POST /api/v1/connect-agent/pair/claim (unauth, rate-limited 5/min/IP) → { token, serverUrl }
DELETE /api/v1/restaurants/me/connect-agent/:agentId  (owner) — revoke
```

Atomic `findOneAndUpdate({ status: 'pending' })` on short-code claim (race-safe, one-use). 10-min TTL. Pairing-session collection mirrors `PairingSession` from print-agent.

Server socket auth `$or: [{ 'connectAgents.token': agentToken }, { 'printAgents.token': agentToken }, { printAgentToken: agentToken }]`. On `agent:hello`, server updates `connectAgents.$.lastSeenAt` for the matching token.

### 9.6 Pause / Disconnect (PP §5.4)

- **Pause** — local flag in extension; no server call
- **Disconnect** — `DELETE /api/v1/restaurants/me/connect-agent/:agentId`; pulls entry from array; audit `connect.token_revoked`; extension clears local state, returns to pair screen
- **Uninstall** — owner removes extension via Chrome's extension manager; standard escape hatch

---

## 10. Chrome Extension Architecture

### 10.1 Codebase

New top-level dir `connect-extension/`. Vite + TypeScript + `@crxjs/vite-plugin` for MV3 build.

### 10.2 Manifest v3

```json
{
  "manifest_version": 3,
  "name": "Restrobomb Connect",
  "description": "Bring intelligence to your restaurant — your data, your choice.",
  "version": "1.0.0",
  "permissions": ["storage", "alarms", "activeTab"],
  "host_permissions": [
    "https://*.petpooja.com/*",
    "https://api.restrobomb.com/*",
    "wss://api.restrobomb.com/*"
  ],
  "background": { "service_worker": "background/serviceWorker.js", "type": "module" },
  "action": { "default_popup": "popup/index.html", "default_icon": "assets/icon-48.png" },
  "content_scripts": [
    {
      "matches": ["https://*.petpooja.com/*"],
      "js": ["content/petpoojaEntry.js"],
      "css": ["content/chip/chip.css"],
      "run_at": "document_idle"
    }
  ],
  "icons": { "16": "...", "48": "...", "128": "..." }
}
```

**Explicitly avoided permissions:** `<all_urls>`, `webRequest`, `webRequestBlocking`, `tabs`, `cookies`, `history`, `downloads`. Each refusal removes a Web Store review red flag.

### 10.3 Three execution contexts

| Context | Lives in | Role | POS DOM access |
|---|---|---|---|
| Popup (React) | Action menu | Owner UI: pair, sync, view, settings | No |
| Service worker | Background event-driven | Socket.IO + REST + alarms + job queue | No |
| Content script | POS page | Automator + chip overlay | Yes — read-only; chip in shadow DOM |

### 10.4 The chip (PRD §6.2)

Floating Restrobomb button in bottom-right corner of POS pages. Mounted via shadow DOM as sibling of `<body>` — no CSS leak in or out. Click opens overlay panel (also shadow DOM), NOT injected into POS DOM.

Chip badge shows pending insight count (PP-style red dot or number).

### 10.5 Auth + pairing

Same protocol as Section 9.5. First launch → check `chrome.storage.local.agentToken` → if absent show PairPage → owner gets 6-char code from dashboard → extension claims → persists token → opens Socket.IO with `{ auth: { agentToken } }`.

### 10.6 One extension, modular content scripts (D8)

`content/automators/registry.ts` maps URL hostname → lazy import:

```ts
const automators = {
  'petpooja.com': () => import('./petpooja'),
  // Spec B adds: 'tmbill.com', 'dotpe.com', 'posist.com', 'ristro365.com'
};
```

New POS in Spec B = new entry in registry + new `host_permissions` line + new `content_scripts.matches` entry. Auto-update re-prompts owners for the new host permission, which doubles as a trust signal.

---

## 11. Petpooja Automator

> **Note:** exact DOM selectors are discovered on Day 1 of implementation, when an engineer logs into a Petpooja test account. This section defines the framework and contract; the brittle bits live in `petpooja/exportTriggers.ts` and are version-tagged.

### 11.1 Automator contract

```ts
export interface Automator {
  meta: { name: string; version: string };
  detect(): boolean;
  isAuthenticated(): boolean;
  triggerExport(req: ExportRequest): Promise<ExportEnvelope[]>;
  destroy(): void;
}
```

`ExportRequest = { entities: ('orders'|'menu'|'customers'|'inventory')[]; from: Date; to: Date; }`
`ExportEnvelope = { entity, filename, mime, bytes, capturedAt }`

### 11.2 Owner-as-agent rules (hard-coded, with tests)

| Allowed | Forbidden |
|---|---|
| Read DOM state | Read/copy POS credentials |
| Synthesise clicks on visible buttons | Synthesise events on hidden admin endpoints |
| Read/intercept the file Petpooja's UI downloads | Hit Petpooja API directly with session cookies |
| Fill date pickers with owner-supplied values | Fill login or password fields |
| Wait for loading spinners | Modify Petpooja DOM beyond what's needed to read it |

Negative tests in `tests/automators/petpooja/` assert forbidden actions don't fire even in error paths.

### 11.3 Four-step export pattern

```
Step 1 — Navigate to Petpooja's Reports/Exports page
Step 2 — Fill date range + entity (loop in ≤6-month chunks if Petpooja caps)
Step 3 — Click visible Export button + wait for loading
Step 4 — Capture file via one of three strategies
```

### 11.4 Three capture strategies

| Strategy | When to use | Mechanism |
|---|---|---|
| A — Direct fetch | Download link is a normal anchor with `href` | `fetch(link.href, { credentials: 'include' })` from content-script context |
| B — `<a download>` intercept | Petpooja synthesises a temporary download element | Scoped `createElement` patch, restored immediately |
| C — Notifications-panel observer | Server-side generated file appears later | `MutationObserver` on panel root, extract URL, proceed as A |

Cross-origin redirects rejected by URL regex `^https://[^/]*petpooja\.com/`.

### 11.5 DOM stability safeguards

```ts
const KNOWN_GOOD_VERSIONS = ['2026.1', '2026.2', '2026.3'];
const KNOWN_BROKEN_VERSIONS: string[] = [];

const exportButton =
  await waitForElement('[data-test-id="export-orders-btn"]', 5000)
  ?? await waitForElement('button[aria-label="Export orders"]', 5000)
  ?? await waitForElement('button:has(svg.lucide-download)', 5000)
  ?? await waitForElementByText('Export', 'button', 5000);

if (!exportButton) {
  reportFailureToBackground('export_button_not_found', { detectedVersion });
  return { status: 'fallback_to_csv', message: '…' };
}
```

When all selectors fail: report telemetry, degrade gracefully to CSV-upload path with clear in-popup message.

### 11.6 Date-range chunking

```ts
async function exportRangeWithChunking(from, to, maxDays) {
  const chunks = sliceDateRange(from, to, maxDays);
  const envelopes = [];
  for (const chunk of chunks) {
    await sleep(jitter(1000, 3000));   // human-like pacing
    envelopes.push(await runSingleExport(chunk.from, chunk.to));
    reportProgressToBackground({ done: chunks.indexOf(chunk) + 1, total: chunks.length });
  }
  return envelopes;
}
```

### 11.7 Pacing + politeness

- 1–3s jitter between synthesised clicks
- Min 30 min between automatic syncs (manual override OK)
- Max 12 syncs/day combined
- All clicks dispatched as realistic `MouseEvent` with `clientX/Y` + `button: 0`
- Strictly sequential — no parallel fetches to same endpoint

### 11.8 Server upload

After capture, content script messages worker; worker POSTs to `/api/v1/connect/imports` as multipart — **same endpoint manual upload uses**. Header `X-Connect-Source: extension` for telemetry only. Worker subscribes to SSE progress and reflects status into popup.

### 11.9 Failure-mode taxonomy

| Failure | Owner sees | Server learns |
|---|---|---|
| Not signed in | "Please sign in to your POS, then click Sync Now." | nothing |
| Selectors all fail | "Couldn't sync automatically. Upload your file instead →" | `petpooja.version.unknown` + trace |
| Export taking >2 min | spinner + "Your POS is preparing your export…" | nothing |
| Timed out (>5 min) | "Taking longer than usual — try again or upload manually." | `petpooja.export.timeout` |
| Capture OK, upload failed | Background retries (1s, 4s, 16s, 64s); then Retry button | upload error + queue depth |
| Network offline | Pauses; resumes on `online` event | nothing |
| CAPTCHA / 2FA mid-export | "Your POS asked for verification. Complete it, click Continue." | `petpooja.challenge.detected` |

### 11.10 Open question

If Petpooja's only export channel turns out to be "request via email, file arrives 1 hour later," the extension can't help — fall back to CSV path. Answer on Day 1 by logging in. CSV path is insurance.

---

## 12. Background Sync

### 12.1 Triggers

1. `chrome.alarms` — every 4h default (configurable 1h–24h)
2. `chrome.runtime.onStartup` — if `lastSyncedAt` > interval ago
3. Content script `tab_focus` message — if `lastSyncedAt` > interval ago
4. Manual "Sync Now" in popup

All four converge:

```ts
async function runBackgroundSync(opts) {
  if (!isPaired() || isPaused()) return;
  if (!isWithinDateWindowSinceLastSync(opts)) return;
  const automator = await findAvailableAutomator();
  if (!automator) { if (opts.triggeredBy === 'manual') notify(…); return; }
  const from = lastSyncedAt() ?? oneWeekAgo();
  const to = now();
  try {
    const envelopes = await automator.triggerExport({ entities: ['orders'], from, to });
    await uploadAll(envelopes);
    setLastSyncedAt(now());
  } catch (err) { … }
}
```

### 12.2 Scope of background sync

- Orders only on the regular cadence
- Menu: alarm-triggered re-fetch if `menu_changed` flag dropped by content-script observation, or once per 24h
- Customers: same cadence as orders
- Inventory: once per 24h

### 12.3 Server-side — no new code

`(restaurantId, dataOrigin.kind, externalOrderId)` upsert key dedupes overlapping syncs. Boundary runs on new rows only.

### 12.4 Politeness limits

- Min 30 min between auto-syncs per restaurant
- Max 12 syncs/day combined
- Skip 02:00–05:00 local time unless owner actively on POS
- Chip badge "Syncing…" pulse for 2s — no notification spam

### 12.5 Owner controls (Settings page)

```
Sync schedule: ( ) Every hour
               ( ) Every 4 hours ◄ default
               ( ) Every 12 hours
               ( ) Manual only

Last synced:  2 hours ago · 47 new orders
Next sync:    in about 2 hours
[Sync Now]    [Pause syncing]
```

`GET /api/v1/connect/sync-status` reads recent `import.completed` audit entries for dashboard display.

---

## 13. Error Model, Testing, Security

### 13.1 Error codes

Errors return `{ error, code, details? }` per the existing project convention.

| Code | HTTP | When |
|---|---|---|
| `DPA_NOT_ACCEPTED` | 412 | Owner hits `/connect/imports` without prior DPA accept |
| `MINOR_ATTESTATION_REQUIRED` | 412 | Same, for minor attestation |
| `TRIAL_PHONE_ALREADY_USED` | 409 | Phone already started a trial |
| `IMPORT_FILE_TOO_LARGE` | 413 | > 100 MB total |
| `IMPORT_FORMAT_UNSUPPORTED` | 415 | File isn't CSV/XLSX/TSV |
| `IMPORT_DETECTION_FAILED` | 422 | Auto-detect returned `low`, owner must use manual mapping |
| `IMPORT_MAPPING_INCOMPLETE` | 422 | Required canonical fields not mapped |
| `IMPORT_ROW_BUDGET_EXCEEDED` | 413 | > 500K rows across all files |
| `IMPORT_DUPLICATE_FILE` | 200 | sha256 matches prior import; returns prior `importId` |
| `IMPORT_CANCELLED` | 200 | Owner cancelled mid-flight |
| `BOUNDARY_VIOLATION` | 500 | Boundary refused input — internal, should never reach owner |
| `EXPORT_RATE_LIMITED` | 429 | More than 1 full data export per 24h |
| `AGENT_PAIRING_EXPIRED` | 410 | Pairing short-code expired (10 min) |
| `AGENT_PAIRING_INVALID` | 401 | Wrong short-code |
| `AGENT_REVOKED` | 401 | Token previously valid, now revoked |
| `PLAN_TRIAL_EXPIRED` | 402 | Reserved for Spec C; returns 200 in Spec A |

### 13.2 Idempotency keys

All write endpoints accept `Idempotency-Key` header. Stored 24h in Redis. Replay returns cached response.

### 13.3 Testing matrix

| Layer | Tool | Scope |
|---|---|---|
| Detector unit | Vitest | Each detector's `detect()` against 50+ real CSV header sets |
| Mapper unit | Vitest | Edge cases per mapper |
| Normaliser unit | Vitest | Round-trip property tests |
| Ingest integration | Vitest + mongodb-memory-server | Full file → rows, upserts, source tags |
| Boundary unit | pytest | **Critical — see 13.4** |
| Boundary integration | pytest + Supabase test DB | Real anonymisation on synthetic data |
| Sling endpoint | pytest + FastAPI TestClient | `/internal/connect/aggregate` |
| Server route | Vitest + Supertest | All `/api/v1/connect/*` |
| Extension content script | Vitest + happy-dom | Automator + capture strategies |
| Extension popup | Vitest + RTL | All popup pages |
| End-to-end manual upload | Playwright | Dashboard → DPA → attestation → upload → first Pulse |
| End-to-end Petpooja | Playwright on recorded replay | Automator against captured Petpooja DOM |
| Web Store policy lint | Custom CI | Manifest permissions diff vs allow-list |

### 13.4 Boundary correctness tests (block on fail)

```python
# Must-not-fail tests
class TestBoundaryStripsAllForbiddenFields:
    @pytest.mark.parametrize("forbidden_field", FORBIDDEN_FIELDS)
    def test_input_with_forbidden_field_raises(self, forbidden_field): ...

class TestBoundaryKAnonymity:
    def test_bucket_with_k_minus_1_orders_is_dropped(self): ...
    def test_bucket_with_k_orders_is_kept(self): ...

class TestBoundaryTimeTruncation:
    def test_minute_and_second_are_zeroed(self): ...

class TestBoundaryOutputSchema:
    def test_output_rows_contain_no_diner_identifying_columns(self): ...

class TestBoundaryDeterminism:
    def test_same_input_produces_same_output(self): ...
```

Plus a `hypothesis` fuzz test: generate random valid canonical orders, run through boundary, assert no output row contains any value from input identifying fields.

### 13.5 Security gotchas + mitigations

| Risk | Mitigation |
|---|---|
| Malicious CSV (formula injection) | Cells treated as strings; no formula eval; `csv-parse` strict mode |
| Zip-bomb XLSX | `xlsx` parser invoked with `maxRows: 500_000` |
| Large-file DoS | 100 MB cap; rate limit 5 imports/hour per restaurant + per IP |
| Malicious download URLs | Strategy A's `fetch()` restricted to same-origin Petpooja domain via regex |
| Audit-log tampering | `AuditLog` insert-only at DB level; service-module writes only |
| Token leakage in logs | Schema forbids `token/password/cookie/authorization` keys; redactor helper |
| PII in error messages | Errors don't echo input rows; `details` is a closed enum |
| Chrome extension supply chain | CRX3 signing; lockfile committed; `npm audit` blocking |
| SSRF via Sling internal endpoint | Restricted to gateway IP/hostname allowlist **and** requires `BRAIN_INTERNAL_KEY` header (both checks; fails closed if either missing) |
| Cross-restaurant leak via boundary | Asserts `len({o.restaurant_id for o in orders}) == 1` |
| Replay on pairing | Short-codes one-use only (atomic `findOneAndUpdate`); rate-limited |

### 13.6 Observability

**Server-side structured logs:**
- `connect.import.started/completed/failed { restaurantId, posSource, durationMs, rowCount }`
- `connect.boundary.run { restaurantId, inputCount, outputCount, droppedByKAnon, durationMs }`
- `connect.agent.connected/disconnected/heartbeat`

**Extension telemetry** (batched, no PII, to `/api/v1/connect/telemetry`):
- `extension.boot`, `extension.pair.success/fail`
- `extension.automator.export.success/fail { posSource, durationMs, errorCode? }`
- `extension.version.detected`
- `extension.fallback_to_csv { reason }`

**Dashboards (Spec C delivery, server logs day-one):**
- Sync success rate per POS — alert if <90%
- Boundary k-anonymity drop rate per restaurant — alert if >50%
- Time-to-first-Pulse percentiles
- Activation funnel: install → DPA → attestation → first import → first Pulse rendered

### 13.7 CI gates

1. All boundary tests green
2. `npm audit` no high/critical in `connect-extension/`
3. Manifest permission diff matches allow-list
4. No new POS name in user-facing files (client/, docs/legal/, popup/, website/) — CI grep with whitelist for translation maps
5. No occurrence of "replace/displace/alternative to/switch from" within 20 tokens of any POS name in user-facing strings
6. Existing test suites still green

### 13.8 What can't be tested before launch

- Petpooja's actual production DOM stability
- WhatsApp BSP throughput at 150-restaurant scale (Spec C concern)
- Chrome Web Store review outcome (CSV path independently shippable as backup)
- Real activation rate — PRD §10 kill criteria apply

---

## 14. Open Questions

Carried forward from PRD §13 + raised during brainstorming:

1. **Grace period duration** — default 7 days assumed in spec; Sahil to confirm before Spec C implementation
2. **Pricing** — ₹/month TBD; doesn't block Spec A
3. **DPA legal text** — outline only; counsel to draft
4. **Petpooja export channel reality** — first day of implementation answers whether Strategy A/B/C works or owners must use CSV
5. **WhatsApp BSP choice + throughput** — Spec C
6. **B3 (context-aware DOM read)** — deferred to v2 to avoid Web Store policy scrutiny in launch
7. **Sub-processor list** — initial set assumed (AWS/GCP, MongoDB Atlas, Supabase, DO Spaces, Anthropic, WhatsApp BSP); legal to confirm
8. **Grievance officer name + postal address** — placeholder in PP; ops to staff
9. **Hindi translation of install consent + DPA + minor attestation** — translation pass before launch
10. **Existing brain Pulse orchestrator** — verify it doesn't filter on `dataOrigin.kind === 'native'` (probably doesn't; small implementation-time check)

---

## 15. References

- PRD: Restrobomb_Connect_Data_Exporter_PRD.docx
- Privacy Policy: Restrobomb_Connect_Privacy_Policy.docx
- Terms of Service: Restrobomb_Connect_Terms_of_Service.docx
- Existing related specs: `2026-05-03-petpooja-parity-gap-analysis.md`, `2026-03-14-sling-brain-design.md`, `2026-04-08-printer-relay-desktop-installer-design.md` (pairing protocol prior art)
- Existing related code: `server/src/services/stockMutator.service.js` (single-write-path pattern prior art), `server/src/sockets/order.socket.js` (Socket.IO room patterns)

---

## 16. Acceptance criteria (for spec sign-off)

This spec is ready to invoke `writing-plans` when Sahil confirms:

- [ ] Section 2 (decisions) accurately reflects intent
- [ ] Section 3 (architecture) — code layout matches preferred conventions
- [ ] Section 6 (boundary) — anonymisation rules + K=5 acceptable
- [ ] Section 11 (Petpooja automator) — owner-as-agent rules sufficient, framework approach OK
- [ ] Section 14 — open questions either resolved or accepted as risk to track

— End of Spec A —
