# HRMS Project B — Verified Self-Marking

**Date:** 2026-09-18
**Status:** Designed. Not built.
**Branch:** `hrms+payroll`
**Issue:** #68
**Programme context:** `2026-08-18-hrms-payroll-overview.md` §5
**Companions:** `2026-08-18-hrms-attendance-design.md` (project A), `2026-09-02-hrms-pay-adjustments-design.md` (C1), `2026-09-18-hrms-payroll-run-design.md` (C2/C3)

> **How to read this.** **[DECIDED]** was settled with the owner and should not be
> relitigated without a reason. **[PROPOSED]** is a recommendation still open.
> Anything untagged is a fact verified against the codebase on this branch.

---

## 1. What this is

Project A gave the restaurant a digital attendance register that a **manager** fills
in. Project B lets **staff mark themselves**, and attaches enough evidence to the mark
that an owner can trust one they did not witness.

The evidence is a **live selfie** and a **location fix**, captured at the moment of
marking. **[DECIDED]**

Restaurants choose per store whether attendance is manager-marked or self-marked.
**[DECIDED]** Nothing about A is removed; B adds a second write path into the same
register.

### The honest limitation, stated up front

**A selfie plus GPS raises the cost of cheating substantially. It does not make
cheating impossible.** GPS is spoofable with a free app. A selfie can be a photograph
of a photograph. Real liveness detection is a different order of expense.

This is designed for **"cheating leaves a trace an owner can see"**, not for "cheating
is impossible". The same face at the same angle for thirty days running is visible to a
human reviewing the month — which is why the owner-facing review screen ships *with*
this project rather than after it. It is the only detection mechanism the design has.

Promising fraud-proof attendance would be overselling it. Nothing in the UI should.

### What B is not

Not leave application. **[DECIDED]** Staff have never had a surface before and leave is
the obvious next thing to put on one, but it drags in an approval workflow, a
notification path, and entitlement questions that C's rules engine already half-owns.
It is its own project.

Not rostering, not shift swaps, not a staff profile page.

---

## 2. Decisions

Every `[OPEN]` question in overview §5 is closed here.

| # | Question | Decision |
|---|---|---|
| 1 | Which device? | **Both, tablet first.** Build the shared counter tablet now; shape the model so personal phones are an addition, not a rewrite. |
| 2 | Who is authenticated? | **The device, not the person.** A paired kiosk token; staff tap their name from a roster. |
| 3 | Staff-facing surface? | **A new route in `client/`**, outside `OwnerLayout`. No fourth frontend. |
| 4 | How does a mark reach the register? | **Append-only `AttendanceMark` + write-through** into `DailyAttendance`. |
| 5 | Geofence radius and behaviour? | **10 m, and outside it refuses.** Refuse only when *provably* outside — see §6. |
| 6 | Failure paths? | No camera or no photo → **no mark**. No location fix → **mark, flagged**. |
| 7 | Retention and consent? | **Consent recorded at first mark; selfies purged at 90 days**, the mark row kept forever. |
| 8 | Does leave ride here? | **No.** |

Two of these reverse a `[PROPOSED]` in the overview, deliberately:

- The overview proposed `<input type="file" accept="image/*" capture="user">` as the
  cheap capture path. **Rejected.** `capture` is a *hint*: most Android browsers still
  offer the gallery, and on a desktop it degrades to a plain file dialog. The owner's
  requirement is camera-only, and an attribute that can be walked around does not meet
  it. We use `getUserMedia`. This is the single largest new-ground task in the project —
  the codebase has no `getUserMedia` anywhere.
- The overview proposed allow-and-flag outside the fence. **Reversed** to refuse, at the
  owner's decision, with the accuracy-aware rule in §6 that keeps it workable.

---

## 3. Architecture

### 3.1 A kiosk is a paired browser, not a signed-in person

The tablet at the counter is shared and unattended between marks. Making twenty people
type passwords into it at shift start would destroy the thirty-seconds-a-day target the
whole programme is built around, and would put twenty passwords on one shoulder-surfable
screen.

So the device holds a long-lived token and the person is chosen from a roster. The
selfie is what binds the mark to the person. On a fixed tablet, location proves nothing
anyway (the device is always at the shop) — the selfie does all the verification work
there, and the fence only starts earning its keep in the personal-phone phase.

**This is not a new pattern.** `deviceAuth.middleware.js` already does exactly this for
paired kitchen screens: a token on a `Restaurant` subdoc, a middleware that resolves it
to `req.user = { restaurantId, role: 'kds_device', id }`, and — load-bearing —
`requireRestaurantAuth` (`auth.middleware.js:221`) **explicitly refuses** a `kds_device`
principal so a paired screen can never wander into staff routes. B clones that shape.

Two differences from the KDS, both deliberate:

- `allowKdsDevice` **never rejects** — an unrecognised token falls through to normal user
  auth, because its routes serve both screens and humans. The kiosk's routes serve
  *only* kiosks, so `requireHrKiosk` **401s** on a bad token instead of falling through.
- The KDS uses `kdsScreenOr(...)` to branch around a user guard. B needs no such wrapper:
  its routes have no human caller to accommodate.

### 3.2 Pairing

`PairingSession` already exists, already carries `deviceKind` (`'print_agent' | 'kds'`),
already has the 6-char Crockford-style `shortCode` (no `0/O/1/I/L`), the 10-minute TTL,
and the partial-unique index on pending codes. It gains `'hr_kiosk'`.

Flow, matching the KDS one:

1. Owner or manager: `POST /:restaurantId/hr/kiosks/pair/start` → `{ pairingId, shortCode, expiresAt }`
2. Tablet, unauthenticated and rate-limited: `POST /hr-kiosk/pair/claim { shortCode, deviceId, deviceLabel }` → `{ token }`
3. Claim is an atomic `findOneAndUpdate({ status: 'pending' })` — race-safe, idempotent on the same `deviceId`, exactly as `claimKdsPairing` is.
4. Owner can revoke: `DELETE /:restaurantId/hr/kiosks/:deviceId`

The tablet stores the token in `localStorage` and never logs in again.

Note the asymmetry in where these mount. Print-agent pairing lives under
`/restaurants/me/print-agent/*`, and copying that here would be a mistake: a
`/restaurants/me/*` path carries no `:restaurantId`, so `moduleForPath` could never
resolve it to the `hr` module and the permission layer would miss every time. The
owner-facing kiosk routes therefore sit under `/:restaurantId/hr/kiosks` with every
other HR route, and reuse `hr.routes.js`'s existing `gate(...)` helper unchanged. Only
the **claim** route is mountless-by-necessity — its caller has no session and no
restaurant yet — so it goes on a public router beside `publicKdsRouter`.

### 3.3 Why `client/` and not a new frontend

`/hr/kiosk` mounts outside `OwnerLayout`, the way `/kitchen` and `/landing` already do,
and is lazy-loaded so the dashboard's weight does not land on it. This costs no fourth
build, no fourth deploy, no fourth set of CORS origins.

The known cost, recorded so nobody is surprised: `client/` is not mobile-first, so the
personal-phone phase inherits a heavier bundle than a purpose-built PWA would. The route
is standalone, so making it lean later is contained work rather than a rewrite.

---

## 4. Data model

### 4.1 `AttendanceMark` (new collection)

**Append-only. Never updated, never deleted** — except the selfie object itself at 90
days (§8), which nulls two fields on the row and leaves the rest standing.

| Field | Type | Notes |
|---|---|---|
| `restaurantId` | ObjectId | |
| `staffId` | ObjectId | |
| `date` | Date | UTC-midnight marker for the IST business date, same convention as `DailyAttendance.date` |
| `kind` | `'in' \| 'out'` | |
| `at` | Date | Server clock, not the client's |
| `selfieKey` | String\|null | Object-storage key; nulled by the purge |
| `selfieUrl` | String\|null | Nulled by the purge |
| `lat`, `lng` | Number\|null | null when no fix was obtained |
| `accuracy` | Number\|null | metres, the browser's own 95% confidence radius |
| `distanceMeters` | Number\|null | **server-computed**, never trusted from the client |
| `verdict` | enum | `ok \| outside_fence \| no_location` |
| `accepted` | Boolean | whether this mark reached the register |
| `deviceId` | String | which kiosk |
| `createdAt` | Date | |

**Refused attempts are written too**, with `accepted: false`. A blocked mark is
evidence — someone tried to mark from 4 km away at 09:02 — and discarding it would hide
precisely the behaviour the fence exists to catch.

Index: `{ restaurantId: 1, date: 1, staffId: 1 }` for the review screen and the
write-through's "first mark of the day" test. Plus `{ selfieKey: 1 }` sparse, for the
purge.

### 4.2 `Restaurant.hrKiosks[]` (new subdoc)

`token`, `deviceId`, `deviceLabel`, `lastSeenAt`, `createdAt`. Mirrors `kdsDevices[]`
field for field, including the throttled `lastSeenAt` heartbeat — `Restaurant` is the
largest and most-read document per tenant and an unthrottled stamp on every kiosk
request would write to it continuously through service.

### 4.3 `Restaurant.settings.hrSelfMarking` (new)

```
{ enabled: Boolean (default false), fenceMeters: Number (default 10) }
```

`enabled` is the per-store A-vs-B switch. `fenceMeters` is stored rather than
hard-coded — not as a feature, but because a store whose counter sits in a basement
will need it changed, and a code deploy is the wrong tool for that.

### 4.4 `StaffEmployment.selfConsent` (new)

`{ acceptedAt: Date, acceptedVersion: String }`.

It lives on `StaffEmployment` and **not on `Staff`** for the reason the whole programme
turns on: `staff.controller.js:list` projects with a *blacklist* (`-passwordHash`), so
any field added to `Staff` is returned to every manager. `selfConsent` carries no wage,
but the rule is absolute and `staffListNoWages.test.js` guards the boundary
permanently. Nothing is ever added to `Staff`.

### 4.5 `DailyAttendance` — unchanged

No new field. This is deliberate. The entry subdoc is payroll input that C's pay run
scans; hanging photo keys, coordinates and verdicts off it would bloat the document C
reads most, and would make the entry a mutable record carrying its own evidence — so a
later manager edit could silently overwrite the proof of the original mark. The
overview names `DailyAttendance` as the document backdating fraud targets. Evidence
lives beside it, never inside it.

---

## 5. Capture

`getUserMedia({ video: { facingMode: 'user' } })` → `<video>` → `<canvas>.drawImage` →
`canvas.toBlob('image/jpeg', 0.7)` → multipart upload.

**There is no `<input type="file">` in the component at all.** Not hidden, not disabled —
absent. There is no gallery path because there is no file input to point at a gallery.

Sizing: capture at 640×480. A selfie for human review at a glance needs nothing more,
and at roughly 40 KB a 20-person store generates about 24 MB a month before the purge
reclaims it.

Failure handling:

| Condition | Result |
|---|---|
| Permission denied | **No mark.** Screen explains the manager must mark them in A's register. |
| No camera present | **No mark.** Same message. |
| `getUserMedia` throws anything else | **No mark.** |
| Upload fails | **No mark**, with a retry button. A mark whose selfie never landed is a mark with no evidence. |

A mark without a selfie is refused rather than flagged, unlike a mark without a location
fix. The asymmetry is the point: on a shared tablet the selfie is the *only* thing tying
the mark to a person, so without it the record says nothing more than "someone touched
the tablet". A missing location fix, by contrast, still leaves a mark that a named face
stands behind.

### Secure context — a real, permanent gap

`getUserMedia` requires a secure context. The HTTPS dashboard qualifies. **The offline
hub's LAN origin (`http://192.168.x.x`) does not**, and the hub is not merely degraded
there — the API is `undefined`, the same way CLAUDE.md already records for
`crypto.randomUUID` and `navigator.serviceWorker` on that origin.

**Self-marking therefore cannot work while a store is failed over to the offline hub.**
The kiosk detects the insecure origin up front and says so plainly, directing the
manager to A's register. This is a documented limitation, not a bug to chase, and it
must be in the runbook.

---

## 6. Geofence

Anchor: `Restaurant.location.coordinates` — GeoJSON `Point`, already on the model with a
`2dsphere` index, already populated by the onboarding wizard's "use my location" step.
A store with no `location` set cannot enforce a fence; the kiosk refuses to pair until
one exists, because silently not enforcing would be worse than refusing.

Distance is **Haversine, computed on the server** from the submitted coordinates. The
client computes the same number only to show the user why they were refused. A kiosk
that lies about its own verdict must not be able to write a mark.

### The rule

```
refuse when  distanceMeters - accuracy > fenceMeters
```

**Refuse only when the device is provably outside the fence** — that is, when it cannot
be inside even granting it the full benefit of its own reported error margin.
**[DECIDED]**

The reasoning matters, because a naive `distance > 10` looks like the same rule and is
not. Consumer GPS is accurate to roughly 5–20 m outdoors and **20–100 m indoors**. A
counter tablet is, by definition, indoors. `coords.accuracy` is the browser's own 95%
confidence radius and indoors it is routinely 30–80 m — larger than the fence itself.
Under `distance > 10`, a person standing at the counter would be refused most mornings,
with no recourse but to find a manager. The fence would not be strict; it would be
broken.

Worked examples at `fenceMeters: 10`:

| Reported | `distance - accuracy` | Result |
|---|---|---|
| 40 m away, ±50 m (tablet indoors) | −10 | **accepted** — could genuinely be at the counter |
| 400 m away, ±20 m (marking from the bus) | 380 | **refused** |
| 4 km away, ±30 m (marking from home) | 3970 | **refused** |
| 12 m away, ±3 m (just outside the door) | 9 | **accepted** |

The hard block the owner asked for is intact: nobody marks from home, from the bus, or
from the next street. What it will not do is refuse someone standing at the counter
because the roof is between them and the satellites.

**No fix at all** → `verdict: 'no_location'`, `accepted: true`, flagged. An absent fix
cannot prove someone is outside, and the overview's principle holds: the person did turn
up, and a GPS failure must not stop them being paid.

---

## 7. Reaching the register

`POST /:restaurantId/hr/self-mark`, kiosk-gated, multipart.

Body: `staffId`, `kind`, `lat`, `lng`, `accuracy`, selfie file.

Order of operations:

1. Resolve the business date via `businessDateIST(new Date())` — the same helper
   `attendance.controller.js` already imports from `drawerClose.service.js`. Never the
   client's clock and never the client's date.
2. Verify `staffId` is active at this restaurant and has a `StaffEmployment` record.
   Someone in `needsSetup` cannot self-mark — there is no duty pattern to measure them
   against.
3. Record consent if this is their first ever mark.
4. Upload the selfie via `putPublicObject` (`storage.service.js`, R2 or Spaces).
5. Compute distance, decide the verdict.
6. **Write the `AttendanceMark` either way**, accepted or refused.
7. If accepted, write through into `DailyAttendance`.

### The write-through

For the day's register, for that `staffId`'s entry:

- `kind: 'in'`, and no accepted `in` mark exists for that person that day → set
  `status: 'present'` and `inTime` to the mark's time in `HH:mm`.
- `kind: 'in'`, and one already exists → the mark is recorded, the register is not
  touched. The first arrival is the arrival.
- `kind: 'out'` → set `outTime`. A later `out` overwrites it; the last departure is the
  departure.

This reuses A's own day-opening semantics. The register is opened by the same
`buildPrefillEntries` path `patchDay` uses, and — mirroring the rule A already
enforces — **a refused mark never opens a register**. A write that moves nothing must
not fabricate payroll input.

### A's invariants, all preserved

- **Locked day → the register is not written.** The mark is still recorded and surfaces
  on the review screen for the manager. A self-mark cannot reopen a locked day; only an
  owner can, exactly as in A.
- **Prefill stays additive.** Rows never disappear.
- **`lateMinutes` stays frozen at lock.** B computes no lateness. The register carries a
  real `inTime` and the lock service does what it already does.
- **The manager still overrides.** A self-mark is an input to the register, never the
  last word on it. `patchDay` is unchanged and a manager edit wins.
- **`editHistory`** gains a row attributed to the kiosk (`action: 'self_mark'`,
  `byName: '<staff name> (kiosk)'`), so the audit trail names the path the change came
  from.

---

## 8. Retention and consent

Staff selfies plus location are personal data under the **DPDP Act 2023**.

**Consent** is shown the first time a person marks, before the camera opens: what is
captured, why, how long it is kept, and who sees it. Accepting records
`selfConsent.acceptedAt` and the notice's version string. Declining means no mark; the
manager marks them in A's register instead. A version bump re-prompts.

**Retention: 90 days.** **[DECIDED]** A nightly cron deletes selfie objects older than
90 days from storage and nulls `selfieKey`/`selfieUrl`, keeping the row — its times,
coordinates, distance and verdict stand forever, so payroll history and the audit trail
survive while the face does not.

Without the purge a 20-person store accumulates roughly 600 images a month, kept
forever. The purge ships **with** this project; a deletion job deferred is a deletion
job that never runs.

---

## 9. Screens

**Kiosk** — `/hr/kiosk`, outside `OwnerLayout`, lazy-loaded.

A grid of names, large tap targets, no dashboard chrome. Tap a name → consent on first
ever use → camera preview → capture → result, showing accepted or refused and, when
refused, why in plain words ("You're about 400 m from the restaurant"). Returns to the
roster after a few seconds. Marking In or Out is chosen by a toggle that defaults to
whichever the person has not done today.

**Owner review** — a new tab on the existing Attendance page, not a new page.

Today's marks: thumbnail, name, time, distance, verdict. **Flagged and refused marks
sort first.** A month view per person is what makes thirty identical selfies visible,
so it is part of this screen and not a later nicety. This is the entire detection
mechanism; it is not optional and it does not ship afterwards.

**Pairing** — a sibling of the existing `PairNewDeviceModal`: code, countdown,
arrival polling. Paired kiosks list with label, last seen, and revoke.

**Settings** — the A-vs-B switch and the fence radius, in the HR settings section.

---

## 10. Gates

Unchanged from A, and the ordering is as load-bearing here as there.

Owner/manager routes (pairing, review, settings) use the existing
`gate(...)` helper in `hr.routes.js`: role → `requireOutletMatch` → `requireHrFlag` →
`requireActivePlan` → `requirePlanFeature('hr')`.

The kiosk route cannot use that chain — its caller is a device with no JWT. It gets an
equivalent, in this order:

1. `requireHrKiosk` — token → `Restaurant.hrKiosks[]` → 401 if unknown.
2. **Tenant check at the mount**, not in the handler: `:restaurantId` must equal the
   token's own restaurant, or 403. This mirrors `requireDeviceOwnsRestaurant` and exists
   for the same reason — a handler that someday forgets `assertRestaurantMatch` is an
   IDOR, whereas a route built from the helper cannot forget.
3. `requireHrFlag` → **404, not 403**, and after the tenant check. Reversing those two
   turns the 404-vs-403 split into an oracle: a cross-tenant caller could learn whether
   another store has HRMS purely from the status code.
4. `requireActivePlan` + `requirePlanFeature('hr')` — a kiosk at a lapsed outlet stops
   working exactly as its staff do.

`requireRestaurantAuth` gains an explicit deny for `role: 'hr_kiosk'`, alongside the one
it already has for `kds_device`, with a test asserting it. Without that line a kiosk
principal — which carries a real `restaurantId` — would satisfy any guard that checks
only for a restaurant-scoped user.

`moduleForPath` needs no change: `/hr/self-mark` and `/hr/kiosks` both resolve to the
`hr` module because it keys off the **first** path segment after the restaurant id. The
`hr` module keeps its single segment. Sub-path names are `actions`, never segments — the
`ops` module carries a comment recording the bug that rule exists to prevent.

Rate limiting: the claim route gets its own limiter (5/min/IP), like every other claim
route. `self-mark` gets a per-kiosk limiter — a wedged tablet retrying must not spend
the budget the tills run on, the lesson `hubReplayRateLimit` already records.

---

## 10a. Routes

| Method | Path | Caller | Chain |
|---|---|---|---|
| `POST` | `/:restaurantId/hr/kiosks/pair/start` | owner or manager | `gate(...requireOwnerOrManager)` |
| `GET` | `/:restaurantId/hr/kiosks` | owner or manager | `gate(...requireOwnerOrManager)` |
| `DELETE` | `/:restaurantId/hr/kiosks?deviceId=<id>` | owner | `gate(...requireOwner)` — the shape the dashboard uses; a `.`/`..` id cannot survive a path segment |
| `DELETE` | `/:restaurantId/hr/kiosks/:deviceId` | owner | `gate(...requireOwner)` — same handler, readable form for an ordinary id |
| `GET` | `/:restaurantId/hr/marks?date=YYYY-MM-DD` | owner or manager | `gate(...requireOwnerOrManager)` |
| `GET` | `/:restaurantId/hr/marks?staffId=&from=&to=` | owner or manager | `gate(...requireOwnerOrManager)`, range capped at 92 days like `monthGrid` |
| `POST` | `/:restaurantId/hr/self-mark` | **kiosk** | `kioskGate` (§10), multipart |
| `GET` | `/:restaurantId/hr/self-mark/roster` | **kiosk** | `kioskGate` — names + whether each has marked in/out today |
| `POST` | `/hr-kiosk/pair/claim` | **unauthenticated tablet** | rate limit 5/min/IP only |

Revoking a kiosk is `requireOwner`, not owner-or-manager: a kiosk token is the thing
that lets marks be written at all, and the manager whose register would be affected is
the wrong person to hold that switch — the same reasoning C1 used for putting advance
approval and voiding behind the owner.

## 11. Testing

- **Fence arithmetic** as a pure function, table-driven over the §6 worked examples plus
  the boundary at exactly `distance - accuracy === fenceMeters`.
- **The server recomputes distance** — a request claiming `distanceMeters: 0` from 4 km
  away is refused.
- **Write-through:** first `in` sets status and `inTime`; a second `in` does not move the
  register; `out` sets `outTime`; a later `out` overwrites.
- **A refused mark writes an `AttendanceMark` and does not open a register.**
- **A locked day:** the mark is recorded, the register is untouched, no reopen.
- **Gate order:** a kiosk token for outlet A addressing outlet B gets 403, and gets it
  *before* the flag check can leak whether B has HRMS.
- **`requireRestaurantAuth` refuses `hr_kiosk`**, mirroring the existing `kds_device`
  test.
- **`staffListNoWages.test.js` still passes** — nothing was added to `Staff`.
- **Purge:** a 91-day-old mark loses its object and its keys, keeps everything else.
- **Consent:** no mark without it; a version bump re-prompts.

---

## 12. Deferred

- **Personal phones.** The model is already phone-shaped — the fence does real work
  there, and `AttendanceMark` needs no new field. What is missing is staff login on a
  phone and a mobile-first bundle.
- **Leave application.** §1.
- **Liveness detection.** §1. Would change the threat model; nothing else.
- **Face matching against an enrolment photo.** Tempting and deceptive: it would make
  the product sound proof against a photo-of-a-photo while remaining defeated by one.
- **Kiosk on the offline hub.** Blocked by the secure-context rule in §5, not by effort.

---

## 13. Decision log

| # | Decision | Where |
|---|---|---|
| 15 | Both devices, tablet first | §2 |
| 16 | The device is authenticated, not the person; staff tap a name | §3.1 |
| 17 | Kiosk lives in `client/`, outside `OwnerLayout` | §3.3 |
| 18 | Append-only `AttendanceMark`, write-through to the register | §4.1, §7 |
| 19 | `getUserMedia` only — no file input, so no gallery path | §5 |
| 20 | No selfie → no mark; no location → mark, flagged | §5, §6 |
| 21 | Fence 10 m, refuse only when provably outside | §6 |
| 22 | Consent at first mark; selfies purged at 90 days, rows kept | §8 |
| 23 | Owner review screen ships with B, not after | §9 |
| 24 | Leave application out of scope | §1 |
