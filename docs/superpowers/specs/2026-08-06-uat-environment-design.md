# UAT Environment — Design

**Date:** 2026-08-06
**Status:** Approved for planning
**Owner:** Sahil

## 1. Context

RestroBomb currently has exactly one deployed environment: the live box at
`/var/www/restrobomb`, serving real restaurants. Every change is verified either
locally against a dev database or, worse, by watching prod after a `git pull`.
Client demos are given on prod, which means the only safe demo store is Sip &
Kush, and load testing is impossible without degrading live service.

A newly purchased Hostinger VPS (2 vCPU / 8 GB RAM) becomes a dedicated UAT
environment: a full, self-contained copy of the platform with its own databases,
its own domain, and no ability to write to production.

## 2. Goals

1. **Pre-deploy verification** — exercise `main` (or any branch) end-to-end
   before it reaches the live box.
2. **Client demos** — a stable, always-on environment with realistic data that
   can be shown to prospects without touching live stores.
3. **Load and performance testing** — hammer the box freely.

## 3. Non-goals

- **Not a pilot-store environment.** No real client will operate on UAT, and no
  data will ever be migrated from UAT back to prod. UAT is disposable by design.
- **Not a prod failover.** No high availability, no backups worth keeping. If
  the box dies, it is rebuilt from this spec plus a data refresh.
- **Not a second production for RestroFinder.** Finder runs on UAT for testing
  only; the public finder stays on the prod box.

## 4. Topology

Production is untouched. The VPS is a parallel world sharing exactly one thing
with prod: a **read-only MongoDB Atlas user**, used by the refresh script and
nothing else.

| Hostname | Serves | Root / upstream |
|---|---|---|
| `uat.restrobomb.com` | Dashboard, `/api/`, `/socket.io/` | `client/dist`, proxy `127.0.0.1:8000` |
| `*.uat.restrobomb.com` | Customer PWA, per-restaurant subdomains | `customer-pwa/dist` |
| `finder.uat.restrobomb.com` | Finder PWA + `/finder/*` | `finder-pwa/dist`, proxy `127.0.0.1:8000` |
| `fleet.uat.restrobomb.com` | Rider PWA | `fleet-pwa/dist` |
| `mail.uat.restrobomb.com` | Mailpit UI (captured outbound mail) | proxy `127.0.0.1:8025` |

Ports mirror prod so deploy scripts and runbooks stay identical between
environments:

| Service | Port | Supervisor | Bind |
|---|---|---|---|
| Node API | 8000 | PM2 (`restrobomb-uat`) | 127.0.0.1 |
| Sling brain (uvicorn) | 8080 | systemd `restrobomb-brain.service` | 127.0.0.1 |
| MongoDB 7 | 27017 | systemd `mongod` | 127.0.0.1 |
| PostgreSQL 16 | 5432 | systemd `postgresql` | 127.0.0.1 |
| PostgREST | 3001 | systemd `postgrest.service` | 127.0.0.1 |
| Mailpit | 1025 (SMTP) / 8025 (UI) | systemd `mailpit.service` | 127.0.0.1 |
| nginx | 80 / 443 | systemd | public |

Only 22, 80 and 443 are open at the firewall. Every datastore is loopback-only.

The brain's virtualenv is named **`.venv-prod`** on UAT as well. It is a
misleading name, but prod already uses it and matching means one set of deploy
scripts rather than two with an environment-dependent path.

## 5. Environment isolation and safety

UAT holds sanitized copies of real store configuration. The following layers
exist so that no action taken on UAT can reach a real person or a prod system.

### 5.1 Boot-time guard

`APP_ENV=uat` in `server/.env`. On startup the server asserts that when
`APP_ENV=uat`, `MONGODB_URI` does **not** contain `mongodb.net`, and exits
non-zero if it does. A pasted prod URI then fails loudly at boot instead of
silently writing into live data. The same assertion runs at the top of every
script under `tools/uat/`.

### 5.2 Crons and WhatsApp

`server.js:77` already reads `DISABLE_CRONS`, and the same flag gates the
in-process Baileys sessions (`server.js:114`). UAT sets `DISABLE_CRONS=true`.
No code change required.

This matters more than it sounds: with crons live, the WhatsApp review nudge
fires every 15 minutes and would message real diners from the replicated data
within a quarter hour of first boot.

The brain's `ingest/refresh_scheduler.py` is not auto-started from `app.py`, so
scraping stays off by default. No change required.

### 5.3 Distinct secrets

| Secret | UAT value |
|---|---|
| `JWT_SECRET` | freshly generated — prod tokens are invalid on UAT and vice versa |
| `PAYMENT_ENCRYPTION_KEY` | freshly generated 64-hex — any encrypted secret the sanitizer misses fails to decrypt rather than working |
| `VAPID_*` | new keypair — replicated push subscriptions are cryptographically unusable |
| `SUPERADMIN_USERNAME` / `PASSWORD` | UAT-specific |
| `ANTHROPIC_API_KEY` / `CLAUDE_API_KEY` | separate key with a low `CLAUDE_DAILY_MAX_CALLS`; `PRIMARY_MODEL` pinned to Haiku so a runaway agent loop is cheap |

### 5.4 Outbound channels

- **SMTP → Mailpit** on `127.0.0.1:1025`. Mail is captured and browsable at
  `mail.uat.restrobomb.com`, never delivered. This is deliberately better than
  blank credentials: invoice and credential emails can still be visually
  verified.
- **Web Push** — subscriptions are dropped during sanitize, and the new VAPID
  keypair invalidates any that survive.
- **WhatsApp** — `WhatsappAuthState` and `WhatsappInstance` are never copied, so
  there is no session to send from.

### 5.5 Object storage

UAT gets its **own DO Spaces bucket** (`restrobomb-uat`) with its own key pair.
Without this, images uploaded while testing land in the production bucket and
are served from the production CDN — and a cleanup script pointed at the wrong
bucket could delete live menu photography.

### 5.6 Visible marker

`VITE_APP_ENV=uat` drives a small persistent corner chip reading `UAT` in the
dashboard. Because the sanitized data looks exactly like production, the URL is
otherwise the only distinguishing signal, and that is not enough.

### 5.7 Search engine exclusion

nginx adds `X-Robots-Tag: noindex, nofollow` on all UAT vhosts and serves a
disallow-all `robots.txt`.

## 6. Data pipeline

Source of truth is production MongoDB Atlas (`cluster0.tcrtjr8.mongodb.net`).
UAT's Postgres is schema-only.

### 6.1 Two tiers

**Tier A — transactional, refreshed on every deploy, cached 6 hours.**
Reference collections in full; high-volume time-series filtered to a rolling
10-day window. Small enough that a deploy is not meaningfully slower. The 6-hour
cache means three deploys in an afternoon cost prod one read, not three.

**Tier B — the finder corpus, refreshed weekly or on demand.**
`FinderRestaurant` is a static ~21.8k-document catalogue. A 10-day window is
meaningless for it and re-pulling it per deploy is pure waste.

### 6.2 Collection classification

`tools/uat/collections.js` holds the classification. Three explicit lists:

**Windowed** (last 10 days by `createdAt`): `Order`, `OrderAudit`,
`TableSession`, `StockLog`, `PrintJob`, `DailyStock`, `WasteLog`, `Payment`,
`Notification`, `PushEvent`, `AuditLog`, `ConnectAuditLog`, `OfflineOpAudit`,
`MarketingEvent`, `TreeAnalyticsEvent`, `UpsellEvent`, `WhatsappSendLog`,
`AggregatorAlert`, `DynoStockChange`, `DynoOrderHistory`, `Complaint`, `Review`,
`WaitlistEntry`, `LoyaltyTransaction`, `OfferRedemption`, `ShiftReport`,
`Expense`, `PurchaseOrder`, `Session`, `GrievanceTicket`, `SupportTicket`,
`InventoryAlert`, `Alert`, `MrrSnapshot`, `MarketingScan`, `MarketingBroadcast`,
`MarketingReview`.

**Full copy** (reference and configuration): `Restaurant`, `RestaurantGroup`,
`Admin`, `Staff`, `Rider`, `Table`, `MergedTable`, `Menu`, `MenuItem`,
`Ingredient`, `IngredientCategory`, `Recipe`, `Preparation`, `Supplier`,
`ComboTemplate`, `Offer`, `Voucher`, `PackagingRule`, `ExpenseCategory`,
`CustomRole`, `DailyCounter`, `NumberLease`, `Customer`, `WhatsappOptIn`,
`MenuIntelligenceReport`, `PnlAdjustment`, `MarketingContentPlan`,
`MarketingCompetitorCache`, `DynoCatalog`.

`DailyCounter` is in this list deliberately — order numbering depends on it, and
a missing counter produces duplicate order numbers, a bug class already seen in
production.

**Never copied:** `WhatsappAuthState`, `WhatsappInstance`, `PushSubscription`,
`OwnerPushSubscription`, `RiderPushSubscription`, `MarketingPushSubscription`,
`PairingSession`, `ConnectPairingSession`, `ConnectImport`, `Lead`,
`CateringLead`, `FinderWaitlist`.

The last three are sales-prospect PII with no product value on UAT.

**Unclassified collections are skipped and logged as a hard warning.** When a
new model is added to the repo, UAT loses that feature visibly and the deploy
log says why. The alternative — copying by default — risks a future
`CustomerPaymentToken`-style model silently landing on UAT with live secrets.
A visible gap is the correct failure mode for a safety-critical path.

### 6.3 Sanitize

`tools/uat/sanitize-uat.js` runs **after restore, against UAT's Mongo**. It
never connects to Atlas. It aborts unless `APP_ENV=uat` and the Mongo URI is
loopback.

Fakes are **deterministic**, derived from a hash of each document's `_id`. The
same diner gets the same fake name on every refresh, so demo narratives stay
coherent across resets and diffs between refreshes stay readable.

| Target | Action |
|---|---|
| `Customer.name` / `.phone` / `.email` | deterministic fake; phone in the reserved `+9199999xxxxx` range |
| Order/session embedded customer fields | same treatment, same seed, so they stay consistent with `Customer` |
| `Staff.email`, `Admin.email` | rewritten to `<slug>@uat.invalid` |
| `Staff.password`, `Admin.password` | reset to a single known UAT bcrypt hash |
| `Restaurant.printAgents[].token`, `.printAgentToken` | wiped |
| `Restaurant.integrations.dyno.tokenSecret` | wiped |
| Payment gateway credentials | wiped |
| GMB OAuth tokens | wiped |
| `Restaurant.settings` WhatsApp numbers | replaced with a reserved test number |
| `WhatsappOptIn.phone` | deterministic fake, matching `Customer` |

`Restaurant.name` is **not** anonymised. Real store names are what make the
demos useful, and the store names themselves are already public.

### 6.4 Postgres

Schema only. `sling-agentic-module/supabase/migrations/*` applied in filename
order to the local database. Customer profiles, churn scores, prep predictions
and menu-doctor reports all regenerate from Mongo, so there is no reason to
carry prod's rows — and they are the most PII-dense data in the platform.

### 6.5 PostgREST

Six finder modules (`trending`, `scoring`, `admin`, `events`, `data_rights`)
call Supabase's **REST** API via `create_client(url, key)`, not raw Postgres. A
plain Postgres has no such endpoint, so PostgREST runs alongside it:

- PostgREST on `127.0.0.1:3001`, configured with `PGRST_JWT_SECRET` matching the
  secret used to mint UAT's service key.
- nginx exposes it internally at `/rest/v1/` so `supabase_url` can be set to
  `http://127.0.0.1:8001` (a loopback-only nginx server block) and the
  `supabase-py` client's path and header conventions are satisfied unchanged.
- UAT's `supabase_service_key` is a JWT signed with that secret carrying the
  `service_role` claim.

`analytics_store` already has a Mongo backend, so `events` can also be routed
there via `FINDER_ANALYTICS_STORE=mongo`; PostgREST covers the other four.

## 7. Deploy pipeline

### 7.1 Trigger

A systemd timer (`uat-deploy-poll.timer`, every 2 minutes) fetches `origin/main`
and compares the remote SHA to the deployed one. A change fires
`deploy-uat.sh main`. No CI secrets, no inbound endpoint, and it cannot break
because a CI runner is unavailable.

### 7.2 `tools/uat/deploy-uat.sh <branch>`

1. Acquire a lockfile; exit if a deploy is already running.
2. Assert `APP_ENV=uat`.
3. Record the current SHA for rollback.
4. `git fetch` and checkout the target branch.
5. `npm ci` in `server`, `client`, `customer-pwa`, `fleet-pwa`, `finder-pwa`.
6. Build frontends **sequentially** with `NODE_OPTIONS=--max-old-space-size=2048`.
7. `pip install -r requirements.txt` into `.venv-prod` if the file changed.
8. Run pending migration scripts from `server/src/scripts/`.
9. Tier-A data refresh (skipped if the cached archive is under 6 hours old, or
   if `--skip-data` is passed).
10. `pm2 reload restrobomb-uat --update-env`; `systemctl restart
    restrobomb-brain.service`; `systemctl reload nginx` if the config changed.
11. Smoke checks (§9). On failure, roll back to the recorded SHA, rebuild, and
    report.

`--skip-data` exists specifically so a deploy during a live demo does not wipe
the dataset out from under the screen being shared.

The same script takes any branch name for manual pre-deploy verification, which
is the escape hatch for goal 1.

### 7.3 Migrations

Migration scripts in this repo are idempotent one-shots rather than a tracked
migration table. `deploy-uat.sh` therefore runs every script listed in
`tools/uat/migrations.list` after each data refresh, with no state tracking at
all — idempotence makes tracking unnecessary, and the replica arrives from prod
already migrated. The case that matters is a migration not yet applied to prod,
which is precisely what UAT exists to catch.

## 8. DNS and TLS

### 8.1 Zone move to Cloudflare

`restrobomb.com` moves from GoDaddy DNS to Cloudflare (registrar stays at
GoDaddy; only nameservers change). This gives `certbot-dns-cloudflare` and
hands-off renewal of the wildcard.

A nameserver change is zero-downtime **if** every record exists in Cloudflare
before the flip, because resolvers hitting either provider get identical
answers. The risk is not propagation, it is omission — Cloudflare's importer
reliably misses some records, and a missed `MX` does not error, mail simply
stops.

Pre-flight, in order:

1. Export the complete GoDaddy zone file and commit it to
   `docs/dns/restrobomb.com-godaddy-<date>.zone` as the rollback reference.
2. Create the Cloudflare zone and import; then **manually diff** the imported
   records against the export, paying specific attention to `MX`, SPF, DKIM,
   DMARC and any domain-verification `TXT`.
3. Set every record to **DNS-only (grey cloud)**. The proxy changes TLS
   termination and imposes a 100-second timeout, which would break Socket.IO
   and the brain's SSE streams.
4. Verify by querying Cloudflare's assigned nameservers directly with `dig
   @<cf-ns>` for each record, *before* changing anything at GoDaddy.
5. Flip nameservers at GoDaddy.
6. Leave the GoDaddy zone populated for at least two weeks so stale resolvers
   still receive correct answers, and as an instant rollback.

### 8.2 Certificates

One DNS-01 wildcard covering `uat.restrobomb.com` and `*.uat.restrobomb.com`,
issued and renewed by `certbot-dns-cloudflare` with a zone-scoped API token.
Prod's existing certificates are files on the prod box and are unaffected by the
nameserver change.

## 9. Verification

**Smoke script** (`tools/uat/smoke-uat.sh`), gating rollback:
`GET /api/v1/health`, `GET /finder/healthz` on the brain, dashboard returns 200
with a non-empty `index.html`, one authenticated API call using the UAT
superadmin, and a Mongo document count sanity check (non-zero restaurants,
non-zero orders in the window).

**Acceptance**: the existing Playwright suite gains `e2e/.env.e2e.uat` and runs
against UAT after each successful deploy. This is the real signal; the smoke
script only catches a dead box.

## 10. Resource budget — 2 vCPU / 8 GB

| Component | Allocation |
|---|---|
| MongoDB WiredTiger cache | 2 GB (capped; the default would take ~3.5 GB) |
| PostgreSQL `shared_buffers` | 512 MB, `effective_cache_size` 1.5 GB |
| PostgREST | ~50 MB |
| Brain (1 uvicorn worker) | ~1 GB |
| Node API (single PM2 instance, not cluster) | ~500 MB |
| nginx, Mailpit | negligible |
| **Steady state** | **~4.3 GB, leaving ~3.5 GB headroom** |

**A 4 GB swap file is mandatory.** Building four Vite frontends on a box already
running two databases will spike well past the headroom; sequential builds plus
a 2 GB heap cap plus swap keeps it survivable.

**Load-test caveat, stated plainly:** numbers from 2 vCPU are directional. They
will reliably surface N+1 queries, lock contention, unbounded socket fan-out and
memory leaks. They will not predict prod's throughput ceiling. If absolute
numbers are needed later, that is a temporary Hostinger resize, not a redesign.

## 11. Changes required in the repository

1. `server/server.js` — `APP_ENV=uat` boot assertion rejecting an Atlas URI.
2. `client` — `VITE_APP_ENV`-driven UAT badge component.
3. `tools/uat/collections.js` — collection classification.
4. `tools/uat/refresh-uat-data.sh` — tiered dump and restore.
5. `tools/uat/sanitize-uat.js` — deterministic sanitizer.
6. `tools/uat/deploy-uat.sh` — deploy and rollback.
7. `tools/uat/smoke-uat.sh` — post-deploy checks.
8. `e2e/.env.e2e.uat` — Playwright targets.
9. `deploy/uat/` — nginx vhosts, systemd units (`postgrest.service`,
   `mailpit.service`, `uat-deploy-poll.{service,timer}`), `mongod.conf` and
   `postgresql.conf` overrides.
10. `docs/RUNBOOK-uat-environment.md` — build-from-scratch runbook.

No change is needed for `DISABLE_CRONS` (exists) or the brain's ingest scheduler
(not auto-started).

## 12. Prerequisites requiring manual action

- **MongoDB Atlas** — create a read-only user scoped to the production database
  and add the VPS's IP to the access list.
- **Cloudflare** — account, zone, and a zone-scoped API token for certbot.
- **Anthropic** — a separate API key for UAT.
- **DO Spaces** — a `restrobomb-uat` bucket with its own key pair.
- **Hostinger** — SSH key installed, ports 80/443 open, 4 GB swap provisioned.
- **DNS** — the `uat` A record and a `*.uat` wildcard A record pointing at the
  VPS.

## 13. Risks

| Risk | Mitigation |
|---|---|
| Nameserver move drops an MX or verification record | Zone export committed first, manual record-by-record diff, `dig` verification against Cloudflare NS before the flip, GoDaddy zone retained two weeks |
| A new model lands on UAT unsanitized | Unclassified collections are skipped, not copied, and logged loudly |
| Sanitizer misses an encrypted secret | Distinct `PAYMENT_ENCRYPTION_KEY` makes any survivor undecryptable |
| Deploy wipes data mid-demo | `--skip-data`, plus the 6-hour dump cache |
| OOM during frontend builds | Sequential builds, 2 GB heap cap, 4 GB swap |
| Refresh script pointed at prod by mistake | Every script asserts `APP_ENV=uat` and a loopback Mongo URI before writing |
| Load-test results over-interpreted | Caveat recorded here and in the runbook |

## 14. Implementation phases

Each phase leaves the box in a working, verifiable state. Phases 1–3 deliver a
usable UAT; 4 and 5 make it self-maintaining.

**Phase 1 — Box and datastores.** Provision Ubuntu, swap, firewall, Node 20,
Python, MongoDB 7, PostgreSQL 16, PostgREST, Mailpit, PM2, nginx. Apply the
memory-tuning overrides. Verify: every service is up and loopback-reachable.

**Phase 2 — DNS and TLS.** Zone export, Cloudflare import and diff, `dig`
verification, nameserver flip, wildcard certificate issuance, nginx vhosts.
Verify: all five hostnames serve HTTPS with a valid certificate, and prod mail
plus prod hostnames still resolve correctly.

**Phase 3 — First manual deploy.** Clone the repo, write the `.env` files,
build all frontends, run the data pipeline by hand once (Tier A + Tier B),
sanitize, start Node and the brain. Verify: log in as UAT superadmin, load a
replicated restaurant, place a test order, confirm the smoke script passes and
Mailpit captures a mail.

**Phase 4 — Automation.** `deploy-uat.sh`, `smoke-uat.sh`, rollback, the poller
timer, and the 6-hour dump cache. Verify: a commit to `main` reaches UAT within
five minutes, and a deliberately broken commit rolls back.

**Phase 5 — Acceptance harness.** `e2e/.env.e2e.uat` and the post-deploy
Playwright run. Verify: the suite executes against UAT and reports pass/fail.

The repository code changes in §11 items 1 and 2 (the boot guard and the UAT
badge) land before Phase 3, since Phase 3 is the first time the app runs.

## 15. Resolved scope decisions

- **Tier B is included from first build.** Finder was explicitly in scope, so
  the corpus is copied during Phase 3 and refreshed weekly thereafter.
- **Swap** is provisioned as a file, not a partition, so it works on any
  Hostinger plan without repartitioning.
