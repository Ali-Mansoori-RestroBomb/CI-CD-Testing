# Staff App Rollout Runbook

Staff phone app: a staff member marks themselves in and out with a live selfie and a location check from their own phone, sees today / attendance / money / payslips, does their Ops checklist, and raises leave and advance requests. Managers get team screens. Owners decide requests from the dashboard (Team > Requests) when an outlet has no manager.

Spec: `docs/superpowers/specs/2026-10-23-staff-app-design.md`. Plan: `docs/superpowers/plans/2026-10-23-staff-app.md`. Closest precedent: `docs/RUNBOOK-hrms-self-marking-deploy.md`.

Roll out to **Sip & Kush first**, one outlet at a time. Do not widen until a full trading week has held with no unexplained refused marks.

**No DB migration.** Every field defaults on the schema (`flags.staffApp`, `settings.hrSelfMarking.graceMinutes`, `StaffEmployment.appConsent`, `StaffDeviceToken`, `LeaveRequest`, `AdvanceRequest`, `OpsReminderLog`).

---

## 1. One-time: Firebase (push notifications)

Push is optional. Without the credentials below every send is a silent no-op and the app works, minus reminders and decision pings.

1. Create a Firebase project (or reuse the company one) in the Firebase console.
2. Add an **Android app** with package name `com.restrobomb.staff`. Download `google-services.json`.
3. Put it at `print-agent-android/staff-app/google-services.json`. It is per-project, is **not committed**, and the build applies the Google services plugin only when the file exists. A build without it runs, but the app cannot get a push token.
4. Project settings > Service accounts > Generate new private key. Put the **whole JSON, on one line,** in the server environment as `FIREBASE_SERVICE_ACCOUNT_JSON`. Treat it as a secret (same handling as `PAYMENT_ENCRYPTION_KEY`); never log it.

## 2. Deploy the server

1. Deploy the branch and run `npm ci` in `server/` (the `firebase-admin` dependency is new; the server loads it only when `FIREBASE_SERVICE_ACCOUNT_JSON` is set, so a deploy without `npm ci` runs with push silently off).
2. Set `FIREBASE_SERVICE_ACCOUNT_JSON`, then restart.
3. **Smoke test that firebase-admin initialises** (run on the server, from `server/`; it prints only a yes/no and never the credential):

   ```bash
   node --input-type=module -e "
   const j = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
   const { default: admin } = await import('firebase-admin');
   const app = admin.initializeApp({ credential: admin.credential.cert(j) }, 'smoke');
   admin.messaging(app);
   console.log('firebase-admin initialised for project', j.project_id);
   process.exit(0);
   "
   ```

   If it throws, the JSON is truncated or not a service-account key. The server logs `[fcm] init failed` or `[fcm] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON` at the first push attempt in that case, and carries on without push.
4. **Confirm the unique indexes.** `connectDB` (`server/src/config/db.js`) does not set `autoIndex`, so mongoose's default applies; it also builds the staff app's NEW unique indexes explicitly at startup (`STAFF_APP_INDEXED_MODELS`: `opsreminderlogs`, `advancerequests`, `staffdevicetokens` — all new collections — plus `staffadjustments.advanceRequestId_1`) and **refuses to start** if a build fails. It deliberately does not call `StaffAdjustment.createIndexes()`: that would also force the older `opsCaseId` and payroll `(payRunId, staffId, kind)` unique indexes, and pre-existing duplicates there must not crash-loop boot. **Before deploying**, confirm prod `staffadjustments` has no duplicate `advanceRequestId` (expected none, the field is new):

   ```js
   db.staffadjustments.aggregate([{ $match: { advanceRequestId: { $type: 'objectId' } } }, { $group: { _id: '$advanceRequestId', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])   // expect no rows
   ```

   After the restart, check the PM2 log has no `Staff app indexes could not be built — refusing to start` line, then confirm in `mongosh` that each unique index exists:

   ```js
   db.opsreminderlogs.getIndexes().filter(i => i.unique)      // itemRef_1_staffId_1_kind_1
   db.staffadjustments.getIndexes().filter(i => i.unique)     // includes advanceRequestId_1 (partial, $type objectId)
   db.advancerequests.getIndexes().filter(i => i.unique)      // staffId_1, partial on status: 'pending'
   db.staffdevicetokens.getIndexes().filter(i => i.unique)    // token_1
   ```

   If the server refused to start, the log names the duplicate key; resolve the duplicate rows by hand (never delete money rows — find out why there are two) before restarting.
5. Deploy the dashboard client (the grace field and the Requests page are in it).
6. Confirm `GET /api/v1/print-agent/version` answers with a `staffApp` key (`latest: "0.0.0"`, `url: null` until step 3 below).

## 3. Build, host and publish the Android app

1. Release signing needs `print-agent-android/keystore.properties` (gitignored; format in `keystore.properties.example`). **There is none in the repo.** Without it `assembleRelease` produces an *unsigned* APK, which phones will not install. Create or locate the signing keystore, keep it backed up, and always sign with the same one: a different key makes every later update fail to install over the old one.
2. Build: `cd print-agent-android && ./gradlew :staff-app:assembleRelease` (needs `staff-app/google-services.json` from step 1 for push). The server URL defaults to `https://app.restrobomb.com`.
3. Host the APK somewhere staff can download over https (the CDN used for the other agents).
4. Set `PRINT_AGENT_STAFF_APP_VERSION` (must match `versionName` in `staff-app/build.gradle.kts`) and `PRINT_AGENT_STAFF_APP_URL` (the APK link) in the server env and restart. The app's update checker reads these and shows an install banner when its own version is older.

## 4. Per-outlet checklist

Do these in order for each outlet. All of 1-6 are dashboard work, no code.

1. **Plan and HR flag.** The outlet is Growth+ and `flags.hrms` is on (`node src/scripts/set-store-flag.js hrms on "<store>" --apply`). The rollout script refuses otherwise.
2. **Staff accounts.** Each person has a Staff account with their **phone number** and a password (they sign in with phone + password). The account must be active.
3. **Employment records.** Dashboard > Team > People: every person has a `StaffEmployment` record with **duty start and duty end** and weekly off. Late / early figures and prefill depend on these; someone with no record cannot mark ("not set up in HR yet").
4. **Outlet location pin.** Settings: set the restaurant's location coordinates. Marks are measured against it; without it every app mark is refused as no location.
5. **Fence 30 to 50 m.** Settings > HR self-marking > Geofence radius. The kiosk default of 10 m is too tight for phones, whose accuracy is often 10 to 30 m. A mark is refused only when it is provably outside (`distance - accuracy > fence`). Owner only; the cap is 200 m.
6. **Self-marking on, grace set.** On the same section turn **Tablet self-marking** on (this switch also governs app marks), and set **Grace minutes** (owner only, 0 to 60, default 10): within it a mark counts as on time.
7. **Approve the app notice wording.** The app shows its own consent notice (own phone camera and location, distance recorded, refused attempts kept, photo kept 90 days, who sees it). **The owner must approve that wording before the first outlet goes live.** It is versioned (`app-v1`); changing the text means bumping the version in code, which re-prompts everyone.
8. **Switch the app on** for the outlet. Dry run first, read the output, then apply:

   ```bash
   cd server
   node src/scripts/set-staff-app.js "<store>" on            # dry run
   node src/scripts/set-staff-app.js "<store>" on --apply
   ```

   The match is a case-insensitive substring of the name, or an exact 24-hex `_id`. More than one match refuses and writes nothing; on a DB with similar names ("Sip & Kush" and "Sip & Kush - Test Branch B") use the `_id`. `off --apply` switches it back off at any time.
9. **If the outlet has Ops:** assign checklist lines to people or roles. Unassigned lines do not show in a person's My Ops (they stay tickable from the dashboard).
10. **If the outlet has no manager,** the owner decides leave and advance requests from Team > Requests. A manager's advance approval still waits for the owner to confirm on the Adjustments page.

## 5. Staff onboarding (per person)

1. Install the APK (allow install from the download source once). Camera, location and notification permissions are asked on first use; all three are needed.
2. Sign in with phone + password. The session lasts 30 days.
3. Read and accept the notice. Mark in. First mark of the day sets the in-time; the last mark out sets the out-time.

## 6. Verify on the first outlet

- A mark from inside the fence: accepted, shows in Dashboard > Attendance for today with the in-time.
- A mark from outside (go well past the fence): refused with `outside_fence`, still listed as an attempt.
- A phone with a mock-location app on: refused with `mock_location`.
- Raise a leave request from a phone; the manager approves in the app (or the owner on Team > Requests); the register shows leave for those days.
- Raise an advance; manager approves; it appears on the Adjustments page as waiting for the owner; the owner confirms; the phone shows Approved.
- With Firebase configured, an Ops item due in 15 minutes pings its assignee's phone.

## 7. Roll back

`node src/scripts/set-staff-app.js "<store>" off --apply`. The app then gets 404 on every staff-app route for that outlet; nothing already marked is changed. To retire an app update, lower or clear `PRINT_AGENT_STAFF_APP_VERSION` / `_URL`.

## Known limits

- Marking does not work offline, and the app is not served by the offline hub.
- Push depends on Firebase; a phone without Google Play services gets no push but everything else works.
- Selfies are purged after 90 days (the mark row stays), same cron as the kiosk.
