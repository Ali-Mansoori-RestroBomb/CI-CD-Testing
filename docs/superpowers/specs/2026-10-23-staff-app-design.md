# Staff App — attendance, HR and Ops on each person's own phone

Date: 2026-10-23 · Status: draft for approval · Asked for by: 9 Teas (follows #16 Ops incentives & penalties)

## 1. Why

9 Teas staff do their Ops checklist on a shared tablet or the manager's phone. Tasks get
missed, and everyone sees everyone's tasks. Attendance today is either typed by the manager
or marked on a shared counter tablet (HRMS project B), which the owner does not want.

The owner wants **an app on each staff member's own phone** where they:
- mark their own attendance at the shop (selfie + location), with late / early recorded;
- see and do only their own Ops work, with reminders so nothing is missed;
- see their own HR records and ask for leave and advances.

Managers use the same app and additionally see and manage their outlet's team.

Success: at 9 Teas, every staff member marks in and out from their phone at the shop,
Ops completion rises because people are reminded of their own tasks, and nobody can mark
attendance from home.

## 2. Goals, non-goals, anti-goals

**Goals**
1. A native Android app, shared as an APK by link (not Play Store), that updates its screens
   without reinstalling.
2. Log in with the staff member's **existing** staff login — no new accounts or PINs.
3. Staff see only their own things; managers also see and manage their outlet's team.
4. Self attendance marking: selfie + location, refused when outside the shop.
5. Late arrival, early arrival, early exit, late exit recorded in minutes.
6. Manager can mark a staff member in/out (phone dead/lost) with a reason.
7. "My Ops": own tasks + own role's tasks, do them with photo/note, see send-backs.
8. Reminders: before a task is due and when overdue; the manager is pinged at overdue.
9. Leave requests and advance requests, approved in the app.
10. Own records: attendance history, advances / incentives / penalties, payslips.

**Non-goals (this version)**
- iPhone. Play Store listing. Offline marking (no network ⇒ cannot mark).
- Any pay effect of early/late (recorded and shown only; existing `lateGraceMinutes`
  payroll rule keeps working off `lateMinutes` exactly as today). Overtime pay.
- Face matching / liveness. Chat. Leave balances / accrual.
- POS, orders, menu or anything outside HR and Ops.
- Chain (COO) screens in the app — the COO keeps using the chain console.

**Anti-goals — failing any of these is a failure even if it "works"**
- A staff member can see another staff member's tasks, attendance, money or requests.
- Someone can mark attendance without being at the shop.
- A mark exists that was not taken by the camera at that moment (gallery upload).
- Phones get spammed: the same reminder more than once per task per person.
- Every screen change needs everyone to reinstall the APK.
- Turning the feature on for one outlet changes anything at another outlet.

## 3. What exists and is reused (verified in code)

- **Login**: `POST /api/v1/auth/login` (`auth.controller.js:202`) accepts email *or* phone +
  password for staff, issues a JWT `{id, restaurantId, role, name, modulePerms}` backed by a
  revocable `Session` row, sets httpOnly cookie `rb_auth`; `authenticate` also accepts
  `Authorization: Bearer`. Lifetime `JWT_EXPIRES_IN` (24h). Staff roles:
  `manager, supervisor, kitchen, cashier, captain, accountant, custom` (`Staff.js:42`).
- **Self-marking (kiosk)**: `selfMark.controller.js` — selfie upload, `isEmployedOn`,
  consent `CONSENT_VERSION 'v2'`, `decideFence` (`selfMarkFence.service.js`, refuses only when
  `distance − accuracy > fenceMeters`), `AttendanceMark` always written (refusals too),
  `applyMarkToRegister` writes accepted marks into `DailyAttendance`. Bound to the kiosk
  device principal (`requireHrKiosk`), but the core is reusable.
- **Attendance**: `DailyAttendance` entries (`status, leaveType ∈ casual|sick|earned|other,
  leavePaid, inTime, outTime, lateMinutes, incomplete, note`), `lateMinutes` frozen at lock
  (`attendanceLock.service.js:34-52`). `StaffEmployment` holds `dutyStart`/`dutyEnd`/`weeklyOff`.
- **Advances**: `StaffAdjustment` kind `advance`; manager-recorded ⇒ `pending`, owner approves
  (`staffAdjustment.controller.js`, `hr.routes.js:68-78`).
- **Ops**: `GET /:rid/ops/today`, tick entry, `POST /:rid/ops/photo`, `GET /:rid/ops/tasks`,
  `POST .../tasks/:id/submit`. "My tasks" rule `visibleTo` (`opsTask.controller.js:47-55`):
  person-assigned to me, or role-assigned to my role. Ops incentives & penalties (just merged).
- **Android**: `print-agent-android/` Kotlin modules (`app`, `tv-kds`, `pos-shell`; minSdk 24,
  target 34). `pos-shell` = WebView shell with URL policy + `UpdateChecker` polling
  `GET /api/v1/print-agent/version` (env `PRINT_AGENT_*_VERSION/_URL`) and opening the APK URL.
- **Push**: Web Push (VAPID) only. **No FCM anywhere.**

## 4. The app

### 4.1 How it is built (my calls)
- **New Android module `staff-app`** in `print-agent-android/` (Kotlin, package
  `com.restrobomb.staff`, minSdk 24 / target 34), same toolchain as `pos-shell`.
- It is a **native shell around web screens**: a WebView loading the staff screens from the
  server, so screen changes ship with a normal web deploy. Native code owns only:
  camera + location permissions (granted to the WebView via `onPermissionRequest` /
  `onGeolocationPermissionsShowPrompt` for our origin only), push notifications (FCM),
  the update banner (reuse `UpdateChecker`, new key `staffApp`, env
  `PRINT_AGENT_STAFF_APP_VERSION` / `_URL`), and a fixed server URL (no setup screen — one
  production build; a debug build may point elsewhere).
- **URL policy**: only our HTTPS origin loads inside the app; anything else opens in the browser.
- **Screens live in `client/`** as a separate, lazy-loaded, mobile-first route tree
  `/staff-app/*` with its own light layout (no dashboard chrome), so it costs no new build,
  deploy or CORS origin. (Known cost: shares the dashboard's bundle infrastructure; the route
  tree is code-split so it stays light.)
- **Selfie is camera-only**: in-page `getUserMedia` capture (reuse `SelfieCapture.jsx`); no
  file input anywhere in these screens.

### 4.2 Login and session
- Login screen = the existing login (phone or email + password, forgot-password). Only
  **Staff** accounts may sign in to the app (owners and chain members are refused with a clear
  message: "This app is for team members — use the dashboard").
- App sessions last **30 days** (my call — daily re-login on a personal phone would kill
  adoption), still a revocable `Session` row. The login request marks itself as from the app
  (`client: 'staff_app'`) to get the longer lifetime; the cookie stays httpOnly in the WebView's
  cookie store.
- `authenticate` does **not** check that a staff member is still active (verified) — with 30-day
  sessions that matters. My call: deactivating a staff member revokes all their `Session` rows
  (dashboard included — a deactivated person should not stay signed in anywhere), and
  `authenticate` refuses an inactive staff member on app sessions.
- **Several phones per person are allowed**; each device has its own `Session` and its own push
  token; logout revokes only that device. The 24h dashboard session is unaffected.
- Manager vs staff screens come from the person's role: `manager` and `supervisor` (my call)
  get the team screens; every other role, including `custom`, gets only their own.
- "Outlet managers" for pings and approvals = active `manager` + `supervisor` staff of that
  outlet. If an outlet has none, requests and overdue pings go to the owner (existing dashboard
  notification bell + owner web push), and the owner decides them from the dashboard.

### 4.3 Gates
- New per-outlet flag **`Restaurant.flags.staffApp`** (default off), plus the existing
  `flags.hrms` and plan feature `hr` for attendance/HR screens, and `flags.ops` for Ops screens.
  A section whose gate is off is simply absent from the app. Same 404-not-403 ordering as HR.
- **`settings.hrSelfMarking.enabled`** must be on for phone marking (same switch as the
  tablet; the tablet keeps working for outlets that use it).

## 5. Staff screens

### 5.1 Home — mark in / out
- One large button: **Mark in** (or **Mark out** once in). Shows today's duty time and status.
- Flow: first time only, the consent notice (same text + version as the kiosk, recorded by the
  existing consent endpoint, now also callable by the staff member for themselves) → camera
  → selfie → location fix → submit.
- **Location comes from the native shell, not the WebView** (my call — fake-GPS apps are the
  standard way to cheat phone attendance): the app reads the fused location provider and passes
  `{lat, lng, accuracy, isMock}` to the page over a JS bridge. A **mock location is refused**
  ("Fake location apps are not allowed") and the refused `AttendanceMark` records `mock: true`.
  On Android < 12 use `Location.isFromMockProvider()`, on 12+ `isMock()`.
- **Location is required**: no fix ⇒ cannot mark ("Turn on location and try again"). This is
  stricter than the tablet (which accepts `no_location`). Refusal when provably outside the
  fence, same rule as today. Every attempt, refused or not, writes an `AttendanceMark`.
- Refused if: not employed that business date, on approved leave that day, consent stale,
  outside the fence, no location.
- After an accepted mark the screen shows e.g. "In at 09:14 — 4 min late".

### 5.2 Early / late
For each day, from first accepted `in` and last accepted `out` vs `dutyStart` / `dutyEnd`:
- `lateMinutes` = in after dutyStart (existing field, existing meaning),
- `earlyArrivalMinutes` = in before dutyStart,
- `earlyExitMinutes` = out before dutyEnd,
- `lateExitMinutes` = out after dutyEnd.

**Grace**: an owner setting `settings.hrSelfMarking.graceMinutes` (default **10**, my call —
the owner did not set one) — within grace a mark is "on time" for display and the
three new fields store 0. `lateMinutes` keeps its existing raw meaning so payroll's own
`lateGraceMinutes` rule is untouched. Shown live on the phone and the manager's team screen;
the three new fields are frozen at lock alongside `lateMinutes`. Duty spanning midnight is out
of scope unless the existing lock code already handles it (builder: follow `finaliseEntries`).

### 5.3 My Ops
- Today's work for me only: checklist entries and tasks assigned to me by name, plus those
  assigned to my role (`visibleTo` rule). Nothing else is listed, and the server enforces it.
- Role items: once anyone does it, it shows done with who did it.
- Do it: tick, with photo / note when the item requires proof (existing endpoints).
- Sent back: reappears with the manager's comment.
- **Fix found in recon**: ticking a checklist entry does not check the assignee today
  (`opsRun.controller.js:203-228`). The app's tick path must refuse an entry not assigned to me
  or my role; the dashboard path gets the same check (managers/owners exempt).

### 5.4 My records
- Attendance: month calendar of my days (present / late / early / leave / absent, in/out times).
- Money: my advances (with balance), incentives, penalties (with the Ops reason), payslips that
  exist. Read-only.
- My Ops score: my done / late / missed for the last 30 days (from the Ops incentives People
  report, filtered to me).

### 5.5 Requests
- **Leave**: from date, to date, type (`casual | sick | earned | other` — existing enum), reason.
- **Advance**: amount (₹, > 0), reason.
- List of my requests with status; a push when one is decided. I may cancel a request that is
  still waiting.

## 6. Manager screens (role manager / supervisor)

- **Team today**: everyone employed today — marked in (time, late/early), not yet in, on leave,
  week off, marked out. Tap a person → their day.
- **Mark for someone**: manager picks the person, gives a **reason (required)**, takes a photo of
  that person on the manager's phone; the manager's phone's location is fence-checked. Saved as
  an `AttendanceMark` with `source: 'manager'`, `markedBy`, `reason`; register shows
  "marked by <manager>: <reason>".
- **Correct attendance**: the existing register edit (`PATCH /hr/attendance/:date`) on a phone
  layout; same rules (locked days need the owner to reopen).
- **Team Ops**: today's board for the outlet — done / late / overdue / waiting review; assign a
  task to a named person; review submissions and send back with a comment; decide pending
  incentive/penalty cases (existing endpoints and rules — a manager still cannot decide a case
  about themselves).
- **Requests to approve**:
  - Leave: approve (choosing paid / unpaid) or reject with a reason. Approval writes the leave
    into the register for those dates (status `leave`, `leaveType`, `leavePaid`) — for dates
    whose register does not exist yet, the prefill must read approved leave.
    My calls on overlaps: if **any** date in the range is locked, approval is refused and the
    message lists the locked dates (owner reopens, or the staff member re-requests a shorter
    range). A date where the person already has an accepted mark is **skipped** (they worked it)
    and the approval says which dates were skipped; a prefilled/unmarked "present" is overwritten.
  - Advance: manager approves or rejects. Manager approval creates a **pending**
    `StaffAdjustment` advance (recordedBy = manager), which the **owner confirms** exactly as today.
    The staff member sees "Approved by manager — waiting for owner" then the owner's decision.
- Managers also have all staff screens for themselves.

## 7. Notifications

- **FCM** (Firebase Cloud Messaging) via the server (`firebase-admin`, service-account env
  `FIREBASE_SERVICE_ACCOUNT_JSON`); the app registers its device token after login; tokens
  stored per staff member per device, removed on logout or when FCM says the token is dead.
  Feature degrades gracefully: no Firebase config ⇒ no pushes, everything else works.
- **Ops reminders** (a cron every 5 min, only for outlets with `flags.staffApp` + `flags.ops`):
  - **Due soon**: 15 min before an item's due time → the assignee (person) or every on-duty
    member of the role.
  - **Overdue**: at due time if not done → the same people **and** the outlet manager(s).
  - Each reminder at most **once per item per person** (a unique send-log key), stops once done.
  - Due times today: `OpsTask.dueTime` ("HH:mm", optional, local; `dueInstantMs(dueYmd, dueTime)`
  in `opsRecurrence.service.js`). **Checklist lines have no due time.** My call: add an optional
  owner-set "due by" time per checklist category (e.g. opening by 10:00) so checklists get
  reminders too; a line with no time from either source gets no reminders.
- "On duty" must be a shared, callable helper extracted from `opsJudge.service.js` (the
  `EXCUSED` roster filter), used by both the judge and the reminder cron.
- **Requests**: manager gets a push for a new request; staff gets one when it is decided.
- "On duty" for role reminders = employed that day, not on leave / week off (same rule the Ops
  judge uses).

## 8. Data changes (summary)

- `Restaurant.flags.staffApp`; `settings.hrSelfMarking.graceMinutes`.
- `AttendanceMark`: `source: 'kiosk' | 'app' | 'manager'`, `markedBy` (Staff id), `reason`.
  Existing kiosk rows read as `kiosk`.
- `DailyAttendance` entry: `earlyArrivalMinutes`, `earlyExitMinutes`, `lateExitMinutes`.
- New `LeaveRequest` and `AdvanceRequest` (status `pending | approved | rejected | cancelled`,
  decidedBy/At, reason; `AdvanceRequest.adjustmentId` once forwarded).
- New `StaffDeviceToken` and a reminder send-log.
- Server: a staff-self mark endpoint and a manager mark-for endpoint sharing one extracted core
  with the kiosk `selfMark`; staff-self read endpoints (`/me/...`) that can only ever return the
  caller's own data; request endpoints; reminder cron; longer app session.

## 9. Rollout

1. Owner/manager adds every staff member on the Staff page with phone + password, and an
   employment record (duty times) — 9 Teas currently has very few staff accounts.
2. Each outlet's location must be set (fence needs it) — Vasai, Nalasopara, Virar are missing.
3. Turn on `flags.staffApp` (script, dry-run default), set the fence (suggest 30–50 m for phones).
4. Share the APK link; staff install, log in, accept the notice once.
5. One-time Firebase project setup for push — **done by you**: create the Firebase project,
   register package `com.restrobomb.staff`, download `google-services.json` (needed at APK build
   time) and a server service-account key (`FIREBASE_SERVICE_ACCOUNT_JSON`). Steps in the runbook.
   Push is in the first release, not later; until the files exist the app builds and runs
   without push.
6. APK signing and hosting follow the existing Android modules (`keystore.properties`, release
   build, URL in `PRINT_AGENT_STAFF_APP_URL`). The 9 Teas pilot uses a release-signed build, not
   a debug build, because staff phones keep it long-term and a debug→release switch forces
   uninstall.

## 10. Left to the builder
- Exact screen layouts (mobile-first, inline SVG icons, no emoji), component structure.
- Native shell details (activity structure, permission prompts wording).
- Whether the staff-self endpoints are new routes or a `me` mode of existing ones — as long as
  the server, not the client, guarantees a staff caller only ever gets their own data.
- Reminder cron batching.

## 11. Open items
- Advance approval: owner confirms after the manager; COO confirmation from the chain console is
  not in this version.
