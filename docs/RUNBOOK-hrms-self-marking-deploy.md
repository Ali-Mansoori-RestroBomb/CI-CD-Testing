# HRMS Self-Marking Deploy Runbook — 2026-09-18

Deploy + smoke test for HR self-marking (project B): a paired counter tablet at `/hr/kiosk`
lets staff mark themselves in/out with a live selfie and a geofence check, writing through
into the same `DailyAttendance` register project A's manager-marked flow uses.

Spec: `docs/superpowers/specs/2026-09-18-hrms-self-marking-design.md`. Plan:
`docs/superpowers/plans/2026-09-18-hrms-self-marking.md`. Prior art (project A):
`docs/superpowers/specs/2026-08-18-hrms-attendance-design.md`,
`docs/RUNBOOK-offline-hub-deploy.md` (the closest precedent for a two-gate, device-principal
rollout).

Run this on **Sip & Kush only** first, same house rule as every other flag-gated HRMS
feature. Do not widen until a full trading week has held with no unexplained refusals in the
review tab.

**No DB migration is needed.** Every field this feature touches (`Restaurant.hrKiosks[]`,
`Restaurant.settings.hrSelfMarking`, `StaffEmployment.selfConsent`, the `AttendanceMark`
collection) defaults on the schema. There is nothing to run before deploy beyond the usual
`git pull` + restart.

---

## Known issue: `npm run test:node` hangs repo-wide — pre-existing, unrelated to this feature

`cd server && npm run test:node` (the whole-tree suite) does not reliably finish on this
machine. It is **not** this feature's tests that hang, and it is **not** a failure: it is
`node --test`'s process-level runner waiting forever on a handful of worker files that never
exit after their own tests pass.

Evidence gathered while trying to run the full suite for this task: at 62 minutes the
`node --test src/` parent process was sitting at 0% CPU with five worker processes still
alive since minute one, each holding its own `mongodb-memory-server` `mongod`:
`marketing.controller.test.js`, `menuAddonsPersistence.repro.test.js`,
`menuTaxExempt.test.js`, `menuZonePersistence.test.js`, `marketingReview.routes.test.js`.
Running `menuTaxExempt.test.js` alone: its 10 tests finish in about **1.4 milliseconds** and
all pass, then the process never exits. Killed at 75s, it prints `'Promise resolution is
still pending but the event loop has already resolved'`. So nothing in that file is slow or
failing — a worker just will not release the process after its tests pass, and the runner
waits on it indefinitely. Three of the five files have zero commits on this branch; the other
two each have exactly one commit, both predating this plan's first commit. **Nothing in
project B (self-marking) touches any of these five files.**

Practical consequence: **do not use whole-tree `npm run test:node` as a deploy gate on this
machine until that hang is fixed** (a separate piece of work, not part of this feature). Use
a scoped `node --test <files...>` run against the files a change actually touches instead —
see `docs/superpowers/sdd/2026-09-18-hrms-self-marking/task-14-report.md` for the exact
scoped command this feature's own suite was verified with (156 tests, 0 failures, exits
cleanly in ~7s).

---

## The gates — two locks, both required

Same shape as every other HRMS route: the `hr` plan feature (Growth+, `requirePlanFeature('hr')`)
**and** the per-outlet `Restaurant.flags.hrms` flag. Both must be on, or the kiosk's own routes
401/403/404 depending on which layer refuses first (see `hr.routes.js`'s `kioskGate` and
`requireHrFlag`). Check/flip the flag with:

```bash
cd server && node src/scripts/set-store-flag.js hrms                       # who has it
cd server && node src/scripts/set-store-flag.js hrms on "Sip & Ku" --apply # turn it on
```

Turning `flags.hrms` on makes the existing project-A attendance UI visible too — this is the
same flag, not a new one. Self-marking additionally needs its own switch inside HR settings
(see Step 2).

---

## Step 0 — Before touching prod

- [ ] Confirm `flags.hrms` is off everywhere except the pilot before this deploy, and that the
      pilot store is on a Growth+ plan (`node src/scripts/set-store-flag.js hrms`).

- [ ] **Confirm object storage is configured.** `selfMark.controller.js` uploads every selfie
      through `putPublicObject` (`storage.service.js`) before it will write anything. If
      neither `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`/`R2_ENDPOINT`/`R2_BUCKET` nor
      `DO_SPACES_KEY`/`DO_SPACES_SECRET`/`DO_SPACES_ENDPOINT`/`DO_SPACES_BUCKET` are set,
      `getObjectStorage()` returns `{ mode: 'none' }`, the upload throws `Error('No object
      storage configured')`, and **every mark returns 503** `{ error: 'Photo storage is not
      configured' }` — not a silent failure, but every tablet in the store is dead until this
      is fixed. This repo already needs object storage for menu images and receipts, so a
      store already on the platform almost certainly has one of the two configured; confirm
      it, don't assume it.

- [ ] **Confirm `Restaurant.location` is set for the pilot store.** Pairing refuses with
      **400** `{ error: 'Set the restaurant location before pairing a kiosk — the geofence
      has nothing to measure against' }` (`hrKiosk.controller.js:startKioskPairing`) if
      `location.coordinates` is missing or malformed. This is the same field the delivery
      radius feature sets — Settings → Delivery area → "Kitchen location" → "Use my current
      location" or the pin-code fallback (`DeliveryAreaSection.jsx`, `PATCH /restaurants/me`
      `{ location: { type: 'Point', coordinates: [lng, lat] } }`). If the store has delivery
      configured already, this is very likely already set; check before assuming it needs
      doing.

- [ ] Note the current prod commit SHA for rollback: `git log --oneline -1`.

---

## Step 1 — Deploy server + client

- [ ] `git pull` on the production server, `npm install --production` in `server/`, restart.
- [ ] Build and deploy the dashboard (`client/`) as usual — this ships the Settings section,
      the pairing modal, and the review tab.
- [ ] No print-agent / offline-hub component is involved. This feature has no dependency on
      the offline hub or any binary release; it is pure cloud dashboard + kiosk web page.

---

## Step 2 — Turn self-marking on for the pilot store

- [ ] Sign in as the pilot store's owner. Settings → **HR self-marking** category (only
      visible once both gates above are open) → **Self-marking** section.
- [ ] Flip "Tablet self-marking" on. This PATCHes `settings.hrSelfMarking.enabled = true` and
      `fenceMeters` together (see `HrSelfMarkingSection.jsx`'s `persist`); `patchMe` now
      merges the pair per-field, so neither can be dropped by the other.
- [ ] Confirm the geofence radius. Default is **10 metres**, maximum **200**
      (`settings.hrSelfMarking.fenceMeters`). **Owner-only** — a manager sees the field
      disabled and a direct PATCH from one is refused with 403. The effective rule is
      `distanceMeters - accuracy > fenceMeters` — see the "fence subtracts accuracy" note
      below before changing this number.
- [ ] Brief the store that **the first tap by each person shows a consent notice** (what is
      captured, why, 90 days, who sees it) and that declining means no mark — the manager
      marks that person in the register instead. Nobody can be marked on the tablet until
      they have accepted it: `selfMark` returns 400 without a matching
      `StaffEmployment.selfConsent.acceptedVersion`.
- [ ] **No data step is needed for the old `'v1'` rows.** `CONSENT_VERSION` is now `'v2'`.
      Any `selfConsent` row left over from a pre-release build says `'v1'` and was written
      as a side effect of a mark, for a notice nobody was shown; those rows no longer
      satisfy the gate, so everyone is asked once, properly, on their next tap. Deleting
      them is optional tidying, not a prerequisite. Do not "fix" a store that suddenly
      re-prompts after this deploy by setting `CONSENT_VERSION` back to `'v1'` — that
      re-arms every fabricated acceptance.
- [ ] Leaving self-marking off (or the flag off) does not remove project-A's manager-marked
      flow — attendance keeps working exactly as before either way.

---

## Step 3 — Pair the counter tablet

- [ ] From the same Settings → HR self-marking screen, start pairing (owner-only —
      `POST /:restaurantId/hr/kiosks/pair/start` is gated `requireOwner`, not
      `requireOwnerOrManager`; a manager can view the paired list but not mint a new pairing
      or revoke one — a kiosk token is at least as sensitive as removing one).
- [ ] On the tablet's own browser, open `/hr/kiosk` and enter the short pairing code (or scan
      the QR). The claim endpoint (`POST /api/v1/hr-kiosk/pair/claim`, unauthenticated,
      rate-limited 5/min/IP) is idempotent for retries from the same device — a tablet that
      missed the response can safely retry without producing a second row.
- [ ] **This must happen over HTTPS.** `getUserMedia` (the camera) requires a secure context.
      A tablet reaching the dashboard via the offline hub's plain-HTTP LAN origin gets no
      camera and cannot self-mark at all — same root cause as `crypto.randomUUID` being
      undefined there (see CLAUDE.md's Offline Hub section). Self-marking is not part of the
      offline hub's scope; do not attempt to pair or use it while the store is running on the
      hub.
- [ ] Confirm the paired tablet shows up under Settings → HR self-marking → paired tablets
      list, `connected: true` within 90 seconds of the kiosk page loading (same 90-second
      liveness window the print-agent status pill uses).

---

## Step 4 — Smoke test

- [ ] On the tablet, confirm the roster loads with real names (no wages — the roster response
      is a hand-built four-field literal per person, never a spread of an employment/staff
      document; see the comment on `kioskRoster` in `selfMark.controller.js`).
- [ ] Mark one real person **in**, standing at the counter. Confirm: the selfie preview shows
      a live, non-black frame; the response reads `accepted: true`, `verdict: 'ok'`; the
      owner's Attendance page for today shows that person Present with the tablet's in-time.
- [ ] Mark the same person **out** later. Confirm `outTime` lands on the same register row —
      not a second row.
- [ ] Open the review tab (Attendance → the self-marks tab for that day, `attendanceMarks.controller.js`'s `listMarks` /
      `MarksReviewTab.jsx`) and confirm the marks appear with their selfies.
- [ ] **The camera actually opening and the captured frame not being black is the one thing
      that has not been machine-verified anywhere in this feature's build.** Do this
      smoke test on the real tablet hardware the store will use, not just a laptop browser —
      see the first manual test case in `docs/test-cases/hrms-self-marking.md`.

---

## Revoking a lost or stolen tablet

- [ ] Settings → HR self-marking → paired tablets list → **Unpair** next to the device (owner
      only; confirms with a browser dialog: "Unpair this tablet? It will stop marking
      attendance straight away."). This is `DELETE /:restaurantId/hr/kiosks?deviceId=<id>`,
      which `$pull`s the row from `Restaurant.hrKiosks[]` immediately. The id rides in the
      QUERY, not the path: `.`/`..` are dot segments that URL normalisation removes before
      the request leaves, and percent-encoding does not rescue them. The path form
      (`DELETE .../hr/kiosks/:deviceId`) is still mounted for an ordinary id, e.g. from
      `curl`.
- [ ] The tablet's own bearer token stops authenticating on its very next request — there is
      no cache or TTL to wait out. Any mark already in flight when the token was pulled fails
      with 401 and is not written.
- [ ] The revoked tablet's `/hr/kiosk` page has no way to re-pair itself without a fresh code
      from the owner — it does not fall back to a stale session.
- [ ] If the tablet is truly lost (not just being reset), also note that its historical marks
      remain in `AttendanceMark` with `deviceId` set to whatever it self-reported at pairing —
      those rows are not retroactively invalidated by a revoke, only future marks are blocked.

---

## Rollback

- [ ] Flip `settings.hrSelfMarking.enabled` off in Settings, or flip `flags.hrms` off with
      `set-store-flag.js hrms off "Sip & Ku" --apply`. Either stops new marks; nothing already
      written is affected. `flags.hrms` off also hides project-A's attendance UI for that
      store — use the `enabled` toggle alone if only self-marking (not attendance itself)
      needs to stop.
- [ ] There is no schema to roll back — every field defaults, so reverting the code deploy
      alone is safe even with `hrKiosks[]` rows and `AttendanceMark` documents already
      present; they simply stop being written to or read from once the route code is gone.
