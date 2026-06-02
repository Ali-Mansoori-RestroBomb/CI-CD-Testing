# RUNBOOK — Security Breach Response & Secret Rotation

> Scope: RestroBomb platform (server, brain, finder, PWAs). Pairs with the
> Finder security hardening work (`docs/superpowers/specs/2026-06-02-finder-security-hardening-design.md`).
> Owner: platform/security on-call. Keep this file current as secrets are added.

---

## Part A — Breach Response

A "breach" = any unauthorized access to, disclosure of, or loss of personal data
or a credential (leaked API key, exposed DB, stolen token, malicious access).
Under India's **DPDP Act 2023 §8(6)**, a personal-data breach requires
notification to the **Data Protection Board (DPB)** and to **affected Data
Principals** — treat the clock as starting the moment you become aware.

### 1. Detect & triage (first 30 min)
- Confirm it's real (not a scan/false positive). Capture evidence: logs, the
  leaked artifact, timestamps, the access path.
- Classify severity:
  - **SEV-1** — PII exposed/exfiltrated, prod DB reachable, a live credential leaked publicly (e.g. a key pushed to a public repo).
  - **SEV-2** — a credential leaked privately/internally, a vuln with no confirmed exploitation.
  - **SEV-3** — near-miss, dev-only exposure, no production data at risk.
- Open an incident channel. Assign an Incident Lead.

### 2. Contain (immediately, do not wait for full analysis)
- **Leaked credential** → rotate it NOW (Part B). Rotation is containment.
- **Compromised access path** → revoke tokens, disable the affected endpoint/integration, block the source IP at the edge (Cloudflare), or scale the app down if active exfiltration is ongoing.
- **Compromised DB** → rotate DB credentials, restrict network access to the cluster, snapshot for forensics before any cleanup.
- Preserve evidence before you delete anything — snapshot logs/DB first.

### 3. Assess scope
- What data classes were reachable? Cross-reference the **Finder PII inventory**
  (below) and the broader data model. For finder specifically the sensitive
  fields are: `finderwaitlists.phone/email` (now encrypted at rest — confirm the
  attacker didn't also have `FINDER_PII_KEY`), `finder_recommendation_log.raw_query`,
  `finder_events.query`, `finder_sessions.queries[].raw`, `finder_feedback_events.auth_user_id`.
- How many Data Principals are affected? Over what window?
- Was the data encrypted at rest, and did the attacker also obtain the key? (Encrypted-but-key-not-compromised materially lowers severity.)

### 4. Notify (DPDP §8(6))
- **Data Protection Board** — notify per the prescribed form/timeline once a
  personal-data breach is confirmed. Do not sit on it pending a "complete"
  analysis; file what you know and supplement.
- **Affected Data Principals** — clear, plain-language notice: what happened,
  what data, what they should do (e.g. be alert to phishing if email/phone leaked),
  what we've done.
- Loop in legal/the designated grievance officer. (Privacy/Terms drafts at
  `finder-pwa` `PrivacyRoute`/`TermsRoute` are engineering drafts — legal owns the
  notification copy.)

### 5. Remediate & recover
- Patch the root cause (not just the symptom). If it was a leaked key, also ask
  *how* it leaked (committed to git? logged? in a screenshot?) and close that path.
- Rotate any secret that *could* have been exposed via the same path, not only the
  one you know leaked.
- Verify the fix; restore normal operation.

### 6. Post-incident
- Write a blameless post-mortem: timeline, root cause, what worked, what didn't,
  action items with owners + dates.
- Feed findings back into this runbook and the security backlog (P2/P3).

---

## Part B — Secret Rotation

General principle: secrets are rotated **on a schedule** and **on any suspicion**.
Rotation should be possible without downtime for anything that supports dual-key
(accept old+new during the window); for the rest, expect a brief restart.

### Secret inventory

| Secret | Where | Used for | Rotation method | Downtime |
|---|---|---|---|---|
| **OpenAI API key** | brain `.env` `OPENAI_API_KEY` | Finder concierge (alt LLM provider) | **Rotate at platform.openai.com → API keys → revoke + create.** Update env, redeploy brain. | none (next request uses new key) |
| **ANTHROPIC_API_KEY** | brain `.env`, server `.env` (`CLAUDE_API_KEY`) | All LLM features | console.anthropic.com → rotate. Update env, redeploy. | none |
| **JWT_SECRET** | server `.env` (≥32 chars, enforced) | Owner/staff/superadmin JWTs | Generate new 32+ char secret. **Rotating invalidates all live sessions** — users re-login. Shorter default expiry (24h, `JWT_EXPIRES_IN`) limits the blast radius. | sessions drop |
| **BRAIN_INTERNAL_SECRET** / `NODE_INTERNAL_SECRET` | server + brain `.env` (must match) | Brain↔Node internal auth (timing-safe compared) | Generate new; update BOTH server and brain together; restart both. | brief (set both before restart) |
| **PAYMENT_ENCRYPTION_KEY** | server `.env` (64 hex / 32 bytes) | AES-256-GCM at rest: Dyno tokens, payment-gateway creds, superadmin token rotation | **Do NOT rotate casually** — it decrypts existing stored secrets. Rotation requires a re-encrypt migration of all encrypted columns (decrypt-with-old → encrypt-with-new). Plan a maintenance window. | migration needed |
| **FINDER_PII_KEY** | brain `.env` (64 hex / 32 bytes) | AES-256-GCM at rest: finder waitlist phone/email | Same caution as above. Existing rows encrypted with the old key can't be read after rotation without a re-encrypt backfill. If unset today, *setting* it is safe (only new rows encrypt; legacy plaintext passes through). | backfill needed to rotate |
| **SUPABASE_JWT_SECRET** | brain `.env` | Verifies finder login JWTs for `/finder/feedback` (CONTRIB-1) | Mirrors the Supabase project JWT secret (Dashboard → Settings → API). Rotate in Supabase, then update env. If unset, finder feedback **fails closed (401)**. | feedback drops briefly |
| **SUPABASE_SERVICE_KEY** | brain `.env` | Server-side Supabase access (finder tables) | Supabase Dashboard → rotate service role key. Update env, redeploy. | none |
| **DO_SPACES_*** | server `.env` | Image uploads (S3-compatible) | DO control panel → regenerate Spaces key. Update env. | none |
| **SMTP_*** | server `.env` | Credentials/invoice email | Provider console → rotate. Update env. | none |
| **VAPID keys** | server `.env` | Web Push | Regenerating invalidates existing push subscriptions (clients re-subscribe). Rotate only if compromised. | push re-subscribe |
| **Dyno `tokenSecret`** (per restaurant) | Mongo `Restaurant.integrations.dyno.tokenSecret` | Aggregator webhook token-in-path auth | Superadmin UI → "Rotate token" → operator re-pastes the new URL into Dyno's app. | per-restaurant, operator action |
| **Print agent tokens** (per device) | Mongo `Restaurant.printAgents[].token` | Print-agent socket auth | `DELETE /restaurants/me/print-agent/:agentId` to revoke; re-pair the device. | per-device re-pair |

### Rotation procedure (generic)
1. Generate the new secret with a CSPRNG:
   - 32-byte hex (for the AES keys / internal secrets): `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` or `python -c "import os;print(os.urandom(32).hex())"`.
2. Update the secret store / `.env` for **every** service that reads it (server AND brain where shared).
3. For dual-key-capable secrets, deploy with both old+new accepted, drain, then drop the old.
4. For the rest, update + restart. Verify health.
5. Record the rotation (date, who, why) in the incident/ops log.

### ⚠️ Known pending action
- **The OpenAI API key was exposed during development and has NOT yet been
  rotated.** Rotate it at platform.openai.com (revoke the old key, mint a new one),
  set `OPENAI_API_KEY` in the brain `.env`, and redeploy. Until then treat the old
  key as compromised. (This is the top open item from the finder security work.)

---

## Appendix — Finder PII inventory (sensitivity & retention)

| Store · table/collection · field | Sensitivity | Retention | At-rest protection |
|---|---|---|---|
| Supabase `finder_recommendation_log.raw_query` | HIGH (free-text intent) | 90d purge (migration 00020) | access-controlled; purge. Encryption = accepted-risk deferral |
| Supabase `finder_events.query` | HIGH | 90d purge | same |
| Mongo `finder_sessions.queries[].raw` | HIGH | 7d TTL | same |
| Mongo `finderwaitlists.phone` / `.email` | HIGH (directly identifying) | until coverage / erasure | **AES-256-GCM (`FINDER_PII_KEY`)** + DPDP erasure by deviceId |
| Mongo `finderwaitlists.sourceQuery` | MED (intent text) | until coverage / erasure | plaintext; deleted on erasure |
| Supabase `finder_feedback_events.auth_user_id` | HIGH (Supabase JWT sub) | 90d purge | access-controlled |
| Supabase `finder_users.oauth_sub` | HIGH (OAuth identity pointer) | 90d purge | access-controlled |
| `device_id`, `session_id` | pseudonymous (random UUIDv4) | 90d / 7d | not identifying alone |
| lat/lng | — | **never stored** | passed ephemerally per-request; never persisted, never sent to the LLM |

**Erasure (DPDP right):** `POST /finder/me/delete` (device-scoped) wipes Supabase
finder rows + Mongo `finder_sessions` + Mongo `finderwaitlists` by `deviceId`.
**Export:** `POST /finder/me/export` returns Supabase finder rows (Mongo
session/waitlist export is a known gap — add if a Data Principal requests full portability).

---
*Generated as part of finder security P2. Update when secrets or PII fields change.*
