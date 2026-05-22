# Printing Deploy + Test Runbook — 2026-05-22

End-to-end deploy + smoke test for the printing redesign (server foundation + dashboard + Windows EXE). Run through this on **one pilot restaurant first**; expand after a clean 24-hour observation.

**What's being deployed:**
- Server: pairing endpoints, multi-agent `printAgents[]` schema, drop legacy `printerType === 'lan'` gates, decommissioned PDF/HTTP-poll cleanup.
- Dashboard: pair-new-device modal (QR + short code), paired devices list with revoke, `printDispatcher` fallback, all audit fixes.
- Windows EXE: short-code pairing in setup wizard, BT reconnect on cache miss + 5-min keep-alive, Windows queue stderr capture, legacy config migration.

**Commits live on `origin/main`:** `42e4ee0..3e726a6` (37 commits total across the three plans).

---

## Step 0 — Pre-deploy checks (do these BEFORE touching prod)

- [ ] On a non-pilot restaurant in staging (or local dev): pair an EXE, place a test order, observe KOT + bill print silently. If staging has no separate env, skip but be ready to roll back fast.

- [ ] Confirm these env vars exist on the cloud server's environment (one of `PUBLIC_API_BASE_URL` / `API_BASE_URL` must be set — otherwise pairings silently embed `https://api.restrobomb.com`):
  ```
  PUBLIC_API_BASE_URL=https://api.restrobomb.com    # required
  PAYMENT_ENCRYPTION_KEY=<existing — don't change>
  MONGODB_URI=<existing>
  ```

- [ ] Set the new EXE distribution env vars (used by `GET /api/v1/print-agent/version` so agents can self-update):
  ```
  PRINT_AGENT_WINDOWS_VERSION=2.0.0
  PRINT_AGENT_WINDOWS_URL=https://<your-do-spaces-cdn>/print-agent-setup-2.0.0.exe
  ```
  (Set `PRINT_AGENT_ANDROID_*` to `0.0.0` / null for now — Android plan ships separately.)

- [ ] Note the current production server commit SHA for fast rollback:
  ```bash
  git log --oneline -1   # on the prod box, before pulling
  ```

---

## Step 1 — Deploy the server

- [ ] `git pull origin main` on the production server. Should fast-forward to commit `3e726a6`.

- [ ] Install any new deps:
  ```bash
  cd server && npm install --production
  ```
  (The new server work added one dev-dep override for `whatwg-url`, no new prod deps.)

- [ ] **Run the schema migration ONCE** (idempotent — safe to re-run, but only one operator should fire it):
  ```bash
  cd server && node src/scripts/migrate-print-agents.js
  ```
  Expected output: `Migration complete: { "migrated": N }` where N is the count of restaurants that had a legacy `printAgentToken`. A re-run prints `{ "migrated": 0 }`.

- [ ] Restart the server:
  ```bash
  npm run preflight    # sanity check first
  # then your normal restart (pm2 restart / systemctl restart / etc.)
  ```

- [ ] Smoke the new endpoints:
  ```bash
  # Should return JSON { windows: {...}, android: {...} }
  curl https://api.restrobomb.com/api/v1/print-agent/version

  # Should 404 — no such code exists (good, endpoint is reachable)
  curl -X POST https://api.restrobomb.com/api/v1/print-agent/pair/claim \
    -H "Content-Type: application/json" \
    -d '{"code":"FAKE01","agentId":"smoke","platform":"windows","appVersion":"0"}'
  ```

  If either curl returns 502 or HTML, the server didn't restart cleanly — fix before continuing.

---

## Step 2 — Deploy the dashboard

- [ ] On the box that builds/serves the dashboard:
  ```bash
  cd client && npm install && npm run build
  ```
  Output: `client/dist/` populated.

- [ ] Deploy `client/dist/` per your usual flow (rsync to nginx static root, CDN purge, etc.).

- [ ] Smoke in a browser (logged in as the pilot restaurant's owner):
  1. Settings → Printer & Agent. The page renders the 4-radio printer-mode picker.
  2. Click **Agent** mode. The "Paired devices" section appears (probably empty if no Migrated EXE entries yet).
  3. Top-bar `<AgentStatusPill>` shows the right state (❌ "No paired devices" if Agent mode + zero agents, etc.).

If you see the old `window.prompt(token)` flow OR a "Legacy printer mode — click to fix" warning, the build is stale; redeploy.

---

## Step 3 — Build + distribute the Windows EXE

- [ ] On a machine that can run `pkg` (use Node 22.x for parity with the codebase):
  ```bash
  cd print-agent-desktop && npm install
  npm run build:exe        # produces dist/print-agent.exe (or similar)
  npm run build:setup      # produces installer/dist/print-agent-setup.exe (per installer/build.js output)
  ```

- [ ] Upload the installer to DO Spaces with a versioned filename:
  ```bash
  # Example using s3cmd or aws-cli with DO Spaces:
  aws s3 cp installer/dist/print-agent-setup.exe \
    s3://<your-do-spaces-bucket>/print-agent/print-agent-setup-2.0.0.exe \
    --acl public-read \
    --endpoint-url https://<your-region>.digitaloceanspaces.com
  ```

- [ ] Verify the URL set in `PRINT_AGENT_WINDOWS_URL` returns the file (HEAD request, 200, sensible Content-Length).

- [ ] Restart the cloud server (or trigger an env reload) so `GET /print-agent/version` returns the new URL.

---

## Step 4 — Pair the pilot restaurant

Pick a real merchant to pilot with. **Notify them before testing — KOTs will fire on real prints.**

On the pilot's counter PC:

- [ ] **Uninstall any previous print-agent build.** Quit it from the tray, run the uninstaller (or delete `%APPDATA%/RestroBomb Print Agent/`).

- [ ] Download the new EXE from the dashboard's link (Settings → Printer & Agent → "Get installer URLs" — opens the version endpoint JSON; click the `windows.url` value).

- [ ] Install it. The first launch opens the setup wizard at `http://localhost:19100`.

On the dashboard (owner login on any browser):

- [ ] Settings → Printer & Agent → make sure mode is **Agent**.

- [ ] Click **+ Pair new device**. A modal appears with:
  - A QR code (ignore for now — Android only)
  - A 6-character short code (e.g. `F2K-9XQ`)
  - 10-minute countdown

Back on the counter PC (EXE setup wizard):

- [ ] Step 1 "Pair with your restaurant": type the 6-char code. Submit.

- [ ] On success, the wizard advances to Step 2 (printer discovery).

- [ ] In the dashboard, the modal flips to "✅ Paired successfully" within 5-10 seconds. Close it. The Paired devices list now shows the new agent ("Windows EXE v2.0.0").

- [ ] Top-bar pill: **✅ Agent connected**.

In the EXE setup wizard:

- [ ] Step 2 "Discover printers": click Scan. The wizard lists Bluetooth + USB + LAN printers. Pair the one the merchant uses for receipts (probably USB or BT).

- [ ] Step 3 "Assign printers": assign the found printer to printerKey `bill`. If the merchant uses a separate kitchen printer, assign a second printer to printerKey `kot`. Otherwise leave `kot` unassigned (bill printer prints both).

- [ ] Step 3 → click **Done**. Wizard closes; the EXE switches to the tray and connects to the cloud automatically.

- [ ] Verify on the dashboard: Settings → paired devices list now shows `printerKeys: [bill]` (or `[bill, kot]`) below the agent.

---

## Step 5 — Test KOT print

- [ ] In the customer-pwa (or dashboard's "Take order" / Fast POS), place a test order. Use the pilot restaurant's table or a counter order.

- [ ] **Expected within 2 seconds:** a KOT slip prints silently on the assigned KOT printer (or the bill printer if `kot` wasn't assigned). The slip has:
  - "** KOT **" header
  - Order number + time
  - Each item in **double-height** font
  - Station tag in brackets (e.g. `[TANDOOR]`) if you configured stations
  - Special instructions in **inverse text** (white on black)

If nothing prints within 5 seconds:
- Check dashboard → Settings → Paired devices: is the agent showing as Connected (green dot)?
- If yes: check the tray icon's "Status" text — it should say "Connected — POS-58 (Bluetooth)" or similar.
- If the agent is Connected but no slip: it's a printer wiring issue. Use the EXE's setup wizard → "Test print" to verify the printer is reachable independently.

- [ ] **Manual KOT reprint test:** From Orders page on the dashboard, find the order. Click "Print KOT ▾" → "Reprint latest". The slip should reprint within 2 seconds.

- [ ] **Older KOT replay test (only relevant if you fired multiple KOTs for the same order, e.g., the customer added items after the initial KOT):** Open the same dropdown — you'll see "KOT #1 (initial)", "KOT #2", etc. Click an older one. The original snapshot reprints (item names, modifiers, special instructions from when that KOT was first fired — even if items have since been edited).

---

## Step 6 — Test bill print

- [ ] On the dashboard, finish a test order: mark it served, then click **Bill done** on the table (or "Print bill" in the Bill management modal).

- [ ] **Expected:** the bill (tax invoice) prints silently on the `bill` printer. The slip has:
  - "TAX INVOICE" header
  - Restaurant legal name + GSTIN if configured
  - Itemized list with prices
  - Subtotal / CGST / SGST / grand total
  - Payment method + transaction ID if paid

- [ ] **Manual bill reprint test:** From Orders page, find the closed order. Click "Print bill" → slip should reprint silently.

- [ ] **Session-invoice test (multi-order session):** Open a table with multiple orders (e.g. dine-in customer ordered twice). Click **Print invoice** on the bill modal. A single combined invoice should print covering all orders in the session.

---

## Step 7 — Test the browser fallback path

(Pilot a small case — don't disrupt the merchant if the agent is working fine.)

- [ ] On a SECOND browser (different device, or incognito with no agent setup), log in as the same restaurant owner.

- [ ] Open Orders page. Find any order. Click "Print KOT ▾" → "Reprint latest".

- [ ] The dashboard should call `dispatchPrint` and:
  - If a Web Bluetooth-capable browser (Chrome/Edge on desktop/Android), it prompts to pair a BT printer the first time, then prints via WebBT.
  - If iOS Safari (no WebBT), opens the system print dialog (`window.print()` with the receipt HTML).

The key behavior: **no 400 errors, no opaque failures**. The operator always gets either a silent print (when the agent is connected from any browser context) or a one-click manual print.

- [ ] If the agent is currently OFFLINE (revoke it temporarily for this test, then re-pair after): the dashboard shows "Agent offline — printed via Web Bluetooth from this browser" toast on print. Confirm.

---

## Step 8 — Test revoke

- [ ] In Settings → Paired devices → click **Revoke** on the test agent. Confirm the prompt.

- [ ] Within 1-2 seconds, the EXE tray icon should change to "Disconnected" (the socket auth fails on its next reconnect attempt).

- [ ] On the EXE setup wizard re-launch (or "Open Settings" from tray → if it auto-opens), the wizard goes back to Step 1 "Pair with your restaurant".

- [ ] Re-pair via Step 4 above. The merchant should be operational again within 60 seconds.

---

## Step 9 — Observation window (24 hours)

For the pilot restaurant:
- [ ] Watch the cloud server logs for `[print]` lines — count `agent:hello`, `print:ack ok`, and `print:ack fail` events. Goal: zero fails, zero unhandled errors.
- [ ] Watch `PrintJob` collection: pending jobs older than 30 min are unhealthy (agent should drain them within seconds when online; the TTL cleanup catches the rest after 1 hour).
- [ ] Watch the cron job at `server/src/services/cron.service.js startDynoStalePendingCron` — any new alerts of `type: 'sync_failed'` mean orders were stuck mid-Dyno-aggregator-handshake (separate concern; document for follow-up).

---

## Rollback plan (if anything goes badly wrong)

**Server rollback** (fast — under 5 min):
```bash
cd server && git checkout <previous-prod-SHA-noted-in-Step-0>
# restart server
```

**No undo for the schema migration is needed** — `printAgents[]` is additive; existing `printAgentToken` field is preserved. The old server code reads only `printAgentToken`, which is untouched.

**Dashboard rollback:** redeploy the previous `dist/` (keep one previous build around for this).

**EXE rollback:** operators just keep using their existing EXE. The new one will pair via short code; the old one keeps connecting via its existing `printAgentToken` (the server's socket auth has a `$or` fallback for legacy tokens — no rollback needed).

---

## Success criteria

- Pilot restaurant prints KOT + bill silently for 24h, zero `print:ack { status: 'fail' }` errors.
- Dashboard's paired devices list shows the EXE as connected (✅ green) continuously.
- Manual reprint from any dashboard page works without 400 errors.
- Revoke + re-pair flow is smooth (under 60 seconds, no support handholding).

When all four are green for 24h, repeat Steps 4-9 for 5 more restaurants in week 2. Then write the Android plan.
