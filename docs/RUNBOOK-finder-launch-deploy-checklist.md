# RUNBOOK — Finder Public-Launch Deploy Checklist

> Everything that must be set/configured BEFORE the Restaurant Finder goes public.
> These are deploy/infra actions — the code is shipped on `feat/restaurant-finder-v0`.
> Pairs with `docs/RUNBOOK-security-breach-and-secret-rotation.md` and the security
> spec `docs/superpowers/specs/2026-06-02-finder-security-hardening-design.md`.
>
> **Legend:** ☐ = todo · each item has *What · Why · How · Verify*.
> Two services have `.env`: **server/** (Node API) and **sling-agentic-module/** (brain).

---

## Section 1 — Env vars (blocking)

These have safe-ish defaults in code but the defaults are WRONG for production. If
you skip one, the failure mode is listed under *Why*.

### ☐ 1.1 `ALLOWED_ORIGINS` — `server/.env`
- **What:** comma-separated list of every browser origin allowed to call the API.
- **Why:** P1 removed the `*.PWA_DOMAIN` CORS wildcard (it let `evil.restrobomb.com` through). If unset it falls back to `CLIENT_URL`/`PWA_URL`/`WEBSITE_URL`/`FINDER_URL` — so **any subdomain not in those vars is now rejected**. If you serve per-restaurant subdomains or the finder on its own host, list them here or CORS blocks them.
- **How:**
  ```
  ALLOWED_ORIGINS=https://finder.restrobomb.com,https://app.restrobomb.com,https://restrobomb.com,https://www.restrobomb.com
  ```
  (Include the exact finder PWA origin. No trailing slash. https only in prod.)
- **Verify:** from an allowed origin a browser `fetch` to the API succeeds; from a random `https://evil.restrobomb.com` the response has no `Access-Control-Allow-Origin`. Quick check: `curl -H "Origin: https://evil.restrobomb.com" -I https://api.restrobomb.com/api/v1/finder/... ` → no ACAO header.

### ☐ 1.2 `FINDER_PII_KEY` — `sling-agentic-module/.env`
- **What:** 64-hex-char (32-byte) AES-256-GCM key encrypting finder **waitlist phone/email at rest**.
- **Why:** if unset, new waitlist signups store phone/email in **plaintext** (a warning is logged once). DPDP — directly identifying PII must not sit in plaintext.
- **How:** generate + set:
  ```
  python -c "import os;print(os.urandom(32).hex())"
  # → paste into sling-agentic-module/.env:
  FINDER_PII_KEY=<64 hex chars>
  ```
  **Store this key in your secret manager.** Losing it makes existing encrypted phone/email unrecoverable. Rotating it later needs a re-encrypt backfill (see the secret-rotation runbook).
- **Verify:** after setting, submit a test waitlist entry, then inspect the Mongo doc — `phone`/`email` should start with `fpii:v1:`. Restart the brain after setting.

### ☐ 1.3 `TRUST_PROXY_HOPS` — `server/.env`
- **What:** number of trusted reverse-proxy hops in front of the Node app.
- **Why:** Express derives `req.ip` (used for per-IP rate limits) from `X-Forwarded-For`. If this doesn't match your real topology, a client can spoof XFF to reset their rate-limit counter. Default is `1`.
- **How:** set to your actual hop count:
  - Cloudflare → app directly: `TRUST_PROXY_HOPS=1`
  - Cloudflare → load balancer → app: `TRUST_PROXY_HOPS=2`
  ```
  TRUST_PROXY_HOPS=1
  ```
- **Verify:** behind the real proxy chain, hit an endpoint and log `req.ip` — it must equal your actual public IP, not the proxy's. (The **global daily LLM cost-cap is the real DoS wall** regardless; this just keeps the per-IP filter honest.)

### ☐ 1.4 `SUPABASE_JWT_SECRET` — `sling-agentic-module/.env`
- **What:** the Supabase project's JWT secret, used to verify finder login tokens for `/finder/feedback` (vibe-tag / review — the CONTRIB-1 login gate).
- **Why:** if unset, **all** feedback/vibe-tag requests fail closed (401). Anonymous browse/search/concierge still work, but no one can contribute (which also means no rank manipulation — fail-closed is correct, just set it).
- **How:** Supabase Dashboard → Settings → API → **JWT Secret**. Copy into:
  ```
  SUPABASE_JWT_SECRET=<from supabase>
  ```
- **Verify:** a logged-in user submits a vibe tag → 200 + the row lands in `finder_feedback_events` with a non-null `auth_user_id`. An anonymous request → 401.

### ☐ 1.5 Confirm the other security env vars are set (already documented in `.env.example`)
- **server/.env:** `JWT_SECRET` (≥32 chars — boot enforces it now), `JWT_EXPIRES_IN` (default 24h), `PAYMENT_ENCRYPTION_KEY` (64 hex), `BRAIN_INTERNAL_SECRET`/`NODE_INTERNAL_SECRET` (match brain).
- **sling/.env:** `FINDER_DAILY_LLM_TOKENS` (default 2,000,000 — the IP-independent cost-cap), `RATE_LIMIT_RECOMMEND_MAX`/`RATE_LIMIT_CONCIERGE_MAX`/`RATE_LIMIT_SSE_MAX`, `FINDER_RETENTION_DAYS` (90), `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` (✅ rotated + set), `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `MONGODB_URI`.
- **Verify:** `cd server && npm run preflight` (env/route check). Brain: it logs warnings on startup for any unset finder var.

---

## Section 2 — Supabase configuration (blocking)

### ☐ 2.1 OAuth providers (Google + Apple)
- **What:** enable Google and Apple sign-in so users can log in to contribute.
- **Why:** the contribution gate (vibe-tag/review) requires login. No providers configured → no one can contribute.
- **How:** Supabase Dashboard → Authentication → Providers → enable **Google** and **Apple**; add the OAuth client IDs/secrets from Google Cloud Console + Apple Developer; set the **redirect URLs** to the finder PWA's auth callback. See `finder-pwa/docs/finder/PHASE_6_OAUTH_SETUP.md` (referenced by the supabase client).
- **Verify:** click "Sign in with Google" in the finder PWA → completes round-trip → a session token comes back → vibe-tag works.

### ☐ 2.2 `pg_cron` enabled (90-day PII purge)
- **What:** the scheduled job that DELETEs finder PII rows older than 90 days (migration `00020_finder_retention_purge.sql`).
- **Why:** DPDP storage-limitation. Without pg_cron the purge never runs and raw query text / device rows accumulate forever.
- **How:** Supabase Dashboard → Database → Extensions → enable **`pg_cron`** → apply migration `00020`. If pg_cron isn't available on your plan, schedule the fallback `sling-agentic-module/scripts/purge_finder_pii.py` as an external cron (daily).
- **Verify:** `SELECT * FROM cron.job;` shows the purge job. Insert a row with `created_at` > 90d → confirm it's gone after the next run (or dry-run the script).

### ☐ 2.3 All finder migrations applied
- **What:** confirm every `sling-agentic-module/supabase/migrations/` file is applied to the prod DB — especially `00020` (purge) and `00021` (auth_user_id on feedback), and the older Finder audit note's `00014`.
- **Why:** ranking uses `auth_user_id` (00021) and the purge needs 00020; missing migrations break the login-gate ranking fix or retention.
- **Verify:** migration table / `supabase db diff` shows no pending migrations.

---

## Section 3 — Infrastructure (blocking)

### ☐ 3.1 Cloudflare (or equivalent edge DDoS)
- **What:** front the API + PWA with Cloudflare.
- **Why:** per-IP rate limits are porous against IP-bouncing attackers (your own observation). Edge DDoS + bot management is the real first wall; the global LLM cost-cap is the second. Also gives you the single known proxy hop for `TRUST_PROXY_HOPS=1`.
- **How:** put the API hostname behind Cloudflare proxied DNS; enable rate-limiting rules + bot fight mode; restrict the origin to accept traffic only from Cloudflare IPs.
- **Verify:** `dig` shows Cloudflare IPs; origin firewall rejects non-Cloudflare source IPs.

### ☐ 3.2 India-region data residency
- **What:** host MongoDB Atlas + Supabase Postgres in an **India region** (e.g. `ap-south-1` / Mumbai).
- **Why:** DPDP cross-border data-transfer posture — keep Data Principals' personal data in India unless you've cleared cross-border transfer requirements.
- **How:** provision/migrate the prod Atlas cluster + Supabase project to an India region. (The `.env.example` `DATABASE_URL` already shows `aws-0-ap-south-1`.)
- **Verify:** Atlas cluster region = Mumbai; Supabase project region = ap-south-1.

### ☐ 3.3 LLM payload region/posture (already coded — confirm)
- **What:** confirm only search TEXT reaches the LLM provider — never identity, never precise coordinates (P0/C1 `strip_pii_for_llm` + lat/lng kept server-side).
- **Verify:** capture an outbound LLM request in staging → no device_id, no lat/lng, no email/phone in the payload.

---

## Section 4 — Legal (blocking)

### ☐ 4.1 Lawyer sign-off on Privacy Policy + Terms
- **What:** a lawyer reviews and finalizes the Privacy Policy and Terms copy.
- **Why:** `finder-pwa` `PrivacyRoute` / `TermsRoute` are **engineering drafts**, not legal copy. DPDP requires an accurate privacy notice (purposes, categories incl. the "anonymized AI-training" use, retention, data-subject rights, grievance officer contact).
- **How:** hand the lawyer: the consent UX (single-accept + manage-preferences), the LLM-vendor disclosure language ("third-party AI providers including such as Anthropic, OpenAI"), the retention model (raw PII 90d / anonymized aggregates kept), and the export/delete endpoints. Replace the draft copy with their version.
- **Verify:** legal-approved copy is live at the Privacy/Terms routes; grievance officer contact present.

---

## Section 5 — Known accepted-risk / deferred (not blocking, track post-launch)

- ☐ `axios` high-sev advisory via `cashfree-pg` (payment SDK) — no upstream fix; needs a major `cashfree-pg` bump. Track; not finder-facing.
- ☐ finder-pwa dev-toolchain vulns (vite/vitest/esbuild) — dev-only, never shipped. Leave until a clean upgrade exists.
- ☐ Field-level encryption of the 90-day-purged query-text fields (`raw_query`, `finder_events.query`, `finder_sessions.queries[].raw`) — purge + access control deemed adequate for launch; revisit.
- ☐ `/finder/me/export` omits Mongo (`finder_sessions`, `finderwaitlists`) — add if a Data Principal requests full data portability.
- ☐ Existing plaintext waitlist rows (pre-`FINDER_PII_KEY`) stay readable but unencrypted — run a one-off backfill if you want them encrypted too.

---

## Quick pre-launch gate (run all four)
1. `cd server && npm run preflight` → green.
2. Brain boots with **no** "unset" warnings for finder vars.
3. Staging smoke: anonymous search ✓ · concierge ✓ · login → vibe-tag ✓ · `/finder/me/delete` wipes Supabase + Mongo session + waitlist ✓ · CORS rejects a random subdomain ✓ · waitlist row shows `fpii:v1:` phone/email ✓.
4. Edge (Cloudflare) live + origin locked to Cloudflare IPs.

---
*Part of finder security P0/P1/P2. Update as env/infra changes.*
