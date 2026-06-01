# RUNBOOK — Restrobomb Connect deploy

How to deploy the Connect feature (Spec A) and bring it live for a CSV-only pilot.
Owner: Sahil / platform. Last updated 2026-05-31.

> **Hard prerequisite — legal.** Do NOT enable Connect for any real restaurant until:
> 1. Counsel has delivered the real **DPA text** into `docs/legal/dpa-v0.1.md` (the dashboard serves whatever is in that file via `GET /api/v1/connect/consent/dpa`).
> 2. ToS §8.3 wording reconciled (k-anonymity → "small-bucket suppression", or documented gap accepted — see the `TODO(dpdpa-counsel)` in `sling-agentic-module/src/services/boundary.py`).
> 3. Privacy notice live (EN + HI) and a grievance officer reachable at `grievance@restrobomb.com` with the 90-day SLA.
> You are ingesting diner PII on the restaurant's behalf; these are DPDPA obligations, not nice-to-haves.

---

## 1. What ships

- **server/** — `/api/v1/connect/*` (import, consent, first-pulse, grievance, telemetry, sync-status), `/api/v1/connect-agent/*` (pair claim), `/api/v1/restaurants/me/connect-agent/*` (pairing), `/api/v1/restaurants/:rid/brain/extension/*`, `/api/v1/superadmin/connect/funnel`, `/api/v1/restaurants/me/data/export`. New models: `dataOrigin` on Order/MenuItem/Customer/StockLog, `Restaurant.connect`+`connectAgents`, `ConnectImport`, `ConnectAuditLog`, `GrievanceTicket`, `ConnectPairingSession`.
- **sling-agentic-module/** — `boundary.py`, `training_aggregator.py`, `/internal/connect/aggregate`, Supabase `training_aggregates` table.
- **client/** — `/connect/consent`, `/connect/import`, `/connect/first-pulse` + sidebar "Connect your POS".
- **connect-extension/** — MV3 Chrome extension (Petpooja automator is a stub until a Petpooja account exists; CSV path is fully live without it).

All routes are already mounted in `server/src/app.js` (lines ~212–224) and `sling-agentic-module/src/app.py`. No mount step needed.

---

## 2. Environment variables (set before deploy)

### server/.env (production)
```
# Connect ↔ Sling internal auth (MUST match sling's value)
BRAIN_INTERNAL_KEY=<openssl rand -hex 32>
CONNECT_GATEWAY_ALLOWED_IPS=<the server's egress IP(s) as seen by sling, comma-sep>

# Used in the pairing QR/code payload shown to the extension
PUBLIC_API_BASE_URL=https://api.restrobomb.com

# Grievance routing (DPDP §12) — where POST /connect/grievance emails land
GRIEVANCE_EMAIL=grievance@restrobomb.com
```
Already-present prod vars Connect relies on: `MONGODB_URI`, `JWT_SECRET`, `BRAIN_URL`, `DO_SPACES_*` (temp upload storage), `SMTP_*` (grievance email).

### sling-agentic-module/.env (production)
```
BRAIN_INTERNAL_KEY=<same value as server>
CONNECT_GATEWAY_ALLOWED_IPS=<sling's view of the node gateway's source IP>
DATABASE_URL=<Supabase Postgres pooler URL>   # boundary writes training_aggregates here
MONGODB_URI=<same Mongo as server>             # boundary reads imported orders here
```

> **`CONNECT_GATEWAY_ALLOWED_IPS` is fail-closed.** `/internal/connect/aggregate` rejects (403) unless the request's source IP is in this list AND the `X-Brain-Internal-Key` header matches. If the boundary never runs in prod, this is the first thing to check (logs: `ip_not_allowed` / `internal_auth_failed`). On a single-host or container-network deploy, set it to the node app's address as sling sees it (often `127.0.0.1`/`::1` for same-host, or the pod/bridge IP).

`npm run preflight` (server) will fail if `BRAIN_INTERNAL_KEY` is unset in production.

---

## 3. Migration order (run ONCE each, idempotent)

Run these AFTER deploying the new code, BEFORE enabling Connect for any restaurant.

1. **Backfill `dataOrigin` on existing native rows** (so operational guards + brain queries behave):
   ```bash
   cd server && MONGODB_URI=<prod> node src/scripts/migrate-add-data-origin-field.js
   ```
   Sets `dataOrigin.kind='native'` on all pre-existing Order/MenuItem/Customer/StockLog docs. Idempotent (`$exists:false` filter). Safe to re-run. Prints matched/modified counts per collection.

2. **Create the Supabase training-aggregates table + RLS:**
   ```bash
   psql "$DATABASE_URL" -f sling-agentic-module/supabase/migrations/0007_training_aggregates.sql
   ```
   Verify: `psql "$DATABASE_URL" -c "\d training_aggregates"` shows 11 columns and NO `customer_id`/`order_id`/`phone` columns. Confirm RLS: `psql "$DATABASE_URL" -c "SELECT relrowsecurity FROM pg_class WHERE relname='training_aggregates';"` → `t`. The table is default-deny (no policies); only the service role writes (via the boundary).

> The existing print-agent migrations (`migrate-printer-types.js`, `migrate-print-agents.js`) are unrelated to Connect — do not re-run as part of this deploy unless that feature is also being deployed fresh.

---

## 4. Deploy steps

1. Merge `connect` → `main` (or deploy the `connect` branch artifact).
2. Set the env vars (§2) on both server and sling.
3. Deploy server + sling + client + (later) the extension.
4. Run the two migrations (§3).
5. `cd server && npm run preflight` — confirms env vars, routes, brainClient. Must pass.
6. Smoke (§5).
7. Confirm legal prerequisites are live (DPA text in `docs/legal/dpa-v0.1.md` is the *real* agreement, not the placeholder).

---

## 5. Post-deploy smoke (staging or prod, ~2 min)

Run the real-user e2e harness against the deployed server (it sends the exact bytes the dashboard + extension send):
```bash
cd server
CONNECT_E2E_BASE_URL=https://staging-api.restrobomb.com \
CONNECT_E2E_OWNER_TOKEN=<bearer JWT for a pre-provisioned consented test restaurant> \
node tests/e2e-realuser/run.mjs
```
Expect all HTTP checks green (DB-state assertions auto-skip in remote mode). Set `CONNECT_E2E_RUN_DESTRUCTIVE=1` ONLY on staging to also exercise the 413/429 limits (it burns the test restaurant's hourly import quota).

Manual confirmation the harness can't do: see `docs/connect-staging-qa-checklist.md` (real CSV from a real restaurant, browser flow, extension load).

Quick liveness checks:
- `GET /api/v1/connect/imports/<bogus>` with a valid owner token → 404 (route mounted, auth works).
- `GET /api/v1/superadmin/connect/funnel` with a superadmin token → 200 with the funnel JSON.
- Boundary wired: after a staging import, `psql "$DATABASE_URL" -c "SELECT count(*) FROM training_aggregates;"` should grow (or sling logs `boundary.aggregate`). If it stays 0, check `CONNECT_GATEWAY_ALLOWED_IPS` + `BRAIN_INTERNAL_KEY` match.

---

## 6. Rollback

Connect is **additive** — it adds routes, collections, and a `dataOrigin`/`connect` field; it does not alter existing order/menu write paths except for guarded skips on imported rows. To roll back:

1. **Code:** redeploy the previous server/sling/client build. The new routes simply disappear; nothing else depends on them.
2. **Data:** imported rows are tagged `dataOrigin.kind != 'native'`. To purge a bad import without touching native data:
   ```js
   // by import:
   Order.deleteMany({ 'dataOrigin.importId': <id> })
   MenuItem.deleteMany({ 'dataOrigin.importId': <id> })
   StockLog.deleteMany({ 'dataOrigin.importId': <id> })
   // (Customers are phone-keyed; the same importId filter applies to imported-only ones.)
   ```
   The `dataOrigin` field itself is harmless to leave on rollback (old code ignores it).
3. **Supabase:** `DROP TABLE training_aggregates;` removes the cross-restaurant aggregates (anonymised; no PII). Safe to drop and recreate.
4. **Migrations are idempotent**, so re-applying after a re-deploy is safe.

There is no destructive migration — no column is dropped or retyped on existing collections — so rollback is low-risk.

---

## 7. Operational notes / known gaps at launch

- **Rate limit** on imports is in-memory per process (5/hour per restaurant or IP). Under multi-process/cluster it's per-process; move to Redis when scaling (tracked for Spec C).
- **Data-export rate limit** (1/24h) is likewise in-memory.
- **Skeleton POS detectors** (TmBill/DotPe/Posist/Ristro365) auto-detect headers but can't map yet → files now correctly reroute to manual mapping instead of importing empty. Real automated coverage for those POSes is Spec B.
- **Petpooja extension automation** (`triggerExport`) is a stub until a Petpooja account exists; the CSV path covers all POSes without it.
- **Boundary** runs end-to-end but the H7 "k-anonymity" wording needs counsel (see top of this doc).
- **Trial enforcement / payment** is NOT built (Spec C). During the pilot everything is free; nothing expires.
