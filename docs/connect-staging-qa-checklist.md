# Connect — Staging QA checklist (manual, real data)

The automated harness (`server/tests/e2e-realuser/run.mjs`) covers the HTTP layer with synthetic data. This checklist covers what it can't: a **real owner clicking through a real browser** with a **real CSV exported from a real restaurant**, and loading the **actual Chrome extension**. Run on staging before the first pilot restaurant. Owner: whoever runs the pilot. ~30 min.

Prereqs: staging server + sling + client deployed (per `RUNBOOK-connect-deploy.md`), migrations run, real DPA text in `docs/legal/dpa-v0.1.md`, a test owner account on staging, and one real POS CSV export (ideally Petpooja-format; from a friendly restaurant or your own test merchant).

---

## A. Owner dashboard flow (browser)

- [ ] Log in as the test owner. Sidebar shows **"Connect your POS"**.
- [ ] Click it → routed to consent. **DPA modal shows the REAL agreement text** (not the `[Loading the DPA text…]` placeholder). If you see the placeholder, the DPA file wasn't updated or the fetch failed — STOP, fix before pilot.
- [ ] DPA **Accept stays disabled until you scroll to the bottom**. Scroll → Accept enables. Click → advances to minor attestation (Step 2 of 2).
- [ ] Minor-attestation **Accept disabled until the checkbox is ticked**. Tick → Accept → lands on the import page.
- [ ] Drag the real CSV onto the dropzone (or "Choose files"). Filename + size appear.
- [ ] Click **Start import**. The phase indicator moves uploading → parsing → (mapping? ) → ingesting → finalising, and the **running row counter updates** with real numbers.
- [ ] If the CSV auto-detects (Petpooja-format): it ingests without a mapping step. If it's an unknown format: it **parks at "Reviewing column mapping"** and shows your columns — map order id / date / total, then **Confirm import**. (Verify it does NOT silently complete with 0 rows — the skeleton-detector guard should route it here.)
- [ ] On completion it **redirects to First Pulse** within ~1–2 s of "Done".
- [ ] **First Pulse numbers are correct for the restaurant's local time:**
  - Total revenue + order count match the CSV's scale.
  - **Busiest day / busiest hour reflect the restaurant's actual rush in IST** (not shifted by ~5.5 h — that was the timezone bug; confirm it's right). E.g. an 8 PM dinner rush shows as **8 PM**, not 2–3 PM.
  - Top item is plausible.
- [ ] Click **Open your dashboard** → lands on the normal dashboard. Imported orders do NOT trigger KOTs/printing/`order:new` (check the KDS/kitchen screen stays quiet — the operational guards should suppress imported orders).

## B. Re-import + cancel

- [ ] Re-upload the **same file** → it dedupes (no doubled revenue on First Pulse; order count unchanged).
- [ ] Start a large import and click **Cancel import** mid-flight → it stops; no partial garbage left (or it completes cleanly if too fast to catch).

## C. Data rights (DPDPA)

- [ ] `GET /api/v1/restaurants/me/data/export` (or the UI button if wired) → downloads a zip with orders/menu/customers/inventory/imports CSVs. Open `orders.csv` in Excel — **a cell that started with `=`/`+`/`-`/`@` shows as text, not an executed formula** (CSV-injection escaping).
- [ ] Second export within 24 h → 429 (rate-limited).
- [ ] File a grievance via `POST /api/v1/connect/grievance` → a ticket is created and an email reaches `grievance@restrobomb.com`. (Confirm the mailbox is monitored — 90-day SLA.)

## D. Security spot-checks

- [ ] As owner of restaurant A, call `GET /api/v1/restaurants/<restaurant B id>/brain/extension/pulse` → **403** (cross-tenant blocked).
- [ ] Upload >100 MB total → **413**. Fire 6 imports in an hour → 6th is **429**.
- [ ] Upload a `.exe` (rename a file) → rejected (415/400 INVALID_FILE_TYPE).

## E. Chrome extension (browser)

- [ ] `cd connect-extension && npm run build`. In Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → select `connect-extension/dist`.
- [ ] First launch shows the **install-consent screen** with plain-language copy and **"your existing POS"** (NO brand name). Privacy + Terms links must each be clicked before **Continue** enables.
- [ ] Dashboard → generate a pairing code. Enter the 6-char code in the extension popup → it claims and flips to the **Connected** screen.
- [ ] Popup **Sync now** + **Disconnect** work. Disconnect returns to the pair screen.
- [ ] **(Needs Petpooja or a fake page)** Serve a page with the automator's marker elements (`data-test-id="reports-export-area"`, `data-test-id="user-menu"`) on a host the manifest matches (temporarily add `http://localhost/*` to `content_scripts.matches` + `host_permissions` for dev). Confirm the **floating chip** mounts (bottom-right, shadow-DOM) and doesn't break the page. The actual export click is a stub (`fallback_to_csv`) until real Petpooja DOM work — verify it degrades gracefully (popup says "upload your file instead").

## F. Funnel / metrics

- [ ] After the test import + First Pulse, `GET /api/v1/superadmin/connect/funnel` (superadmin token) returns counts with `consented`, `imported`, `importCompleted`, `activated` ≥ 1 and an `activationRate` + `timeToActivateMs.p50`. This is how you'll track the PRD kill-criteria (activation >70%, time-to-first-Pulse same session) during the pilot.

---

### Sign-off
- [ ] All of A–D green with a real CSV.
- [ ] E green except the stubbed export click (expected).
- [ ] F returns live numbers.
- [ ] Legal prerequisites (real DPA, privacy notice, grievance officer) confirmed live.

If all checked → cleared for a controlled pilot (CSV path). Extension automation + payment follow per the go-live plan.
