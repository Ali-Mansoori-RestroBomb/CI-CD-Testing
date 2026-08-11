# Android TV KDS — a paired kitchen screen

**Date:** 2026-08-10
**Owner:** Sahil
**Status:** built on `feat/android-tv-kds`, not yet run on hardware

> **This document was corrected after the build.** Five things in the original
> design turned out to be wrong or over-claimed, and each is marked **CORRECTED**
> in place with what actually shipped. They are: the Digital Asset Links host
> (§Scope, §4), the socket room a screen joins (§2), the size of the device
> allowlist (§Testing, §Consequences), and the keep-screen-on claim (§3).
>
> The operational half — keystore, `assetlinks.json`, the flag rollout, boot
> autostart, and what is still unproven — lives in
> `print-agent-android/tv-kds/docs/RUNBOOK-android-tv-kds-pilot.md`.

## Problem

A kitchen wants the KDS on the big screen already mounted in the kitchen — an Android TV. Today that is impossible:

- Chrome on Android TV **does not support PWA installation**. There is no "Install app", no WebAPK. "Add to home screen" produces a bookmark that opens with browser chrome, and Android TV's launcher does not treat it as an app. This is a platform limitation, not a gap in our manifest — the dashboard's PWA config is already correct and installs properly on phones and tablets.
- Even if it installed, **the session dies every 24 hours**. `DEFAULT_JWT_EXPIRY` is `'24h'` (`server/src/services/auth.service.js:26`) and there is no refresh endpoint. Someone would retype a password on a shared kitchen screen with a remote, roughly always mid-service.

## Audience & success criteria

**Primary:** kitchen staff, who never interact with setup — they see tickets and mark them done.
**Secondary:** the owner, who pairs the TV once and forgets it.

Success: an owner sideloads the APK once, enters a 6-character code, and the TV shows live tickets indefinitely — surviving reboots, power cuts and web deploys without anyone touching it again.

## Scope

### In

- A new Gradle module in `print-agent-android/` producing a **separate TV APK** (its own `applicationId`).
- A **Trusted Web Activity** rendering `/kitchen` full-screen.
- **Device pairing** for KDS, generalising the pairing flow that already exists.
- A **device-token auth path** scoped to the KDS API surface.
- Digital Asset Links hosting on **`app.restrobomb.com`**. **CORRECTED** — the original said `restrobomb.com`. Chrome checks the fingerprint against the origin the TWA *opens*, which is the origin the board is served from, and nginx serves `client/dist` plus the `/api/` and `/socket.io/` proxies from `app.restrobomb.com` (`docs/nginx-restrobomb-example.conf`). On the marketing host the file is never fetched, so the check silently fails and a URL bar sits across the kitchen wall on every launch.
- D-pad focus styling on the KDS board.
- **Added during the build:** a `Restaurant.flags.tvKds` gate, default `false` everywhere. It hides the Settings section *and* refuses `POST /restaurants/me/kds/pair/start` server-side. Claim and revoke are deliberately **not** gated, so a screen paired before the flag was turned off stays revocable. Neither this spec nor the plan carried the standing house rule that new features ship flag-gated and off — any future plan in this repo should put it in Global Constraints.

### Out, deliberately

- **Printing.** The TV is display-only. The Bluetooth print agent stays on the counter tablet. A TV in the kitchen is usually out of Bluetooth range of the counter printer, and splitting printing across two devices would put two clients in contention for a single-connection SPP printer — the exact failure we just fixed (`71901fbb`).
- **Any dashboard screen other than `/kitchen`.** The device token is KDS-scoped so a TV lifted from a kitchen cannot become a way into the books.
- **iOS/tvOS, Fire TV, generic Android tablets.** Tablets already install the dashboard PWA today.
- **Replacing the existing print-agent pairing UI.** We generalise the backend; the print-agent screens keep working unchanged.

## Approach

### TWA, not WebView, not native

A **Trusted Web Activity** runs the real Chrome engine against our existing web app.

| Option | Why not |
|---|---|
| **WebView APK** | An older, separately-versioned engine. Every KDS bug would need reproducing twice, and Web Bluetooth / service-worker behaviour differs. |
| **Native Kotlin KDS** | Rebuilds every board, rail and cafe view, then re-ships an APK for every KDS change — a TV visit per release. |
| **TWA** ✅ | Same rendering path as the dashboard. KDS changes ship with the normal web deploy. The APK is a shell that rarely changes. |

The cost of a TWA is Digital Asset Links (below). That is a one-time setup, not ongoing work.

## Architecture

### 1. Device pairing, generalised

There are already **two** pairing implementations: `pairing.controller.js` (print agents, storing to `Restaurant.printAgents[]`) and `connectPairing.routes.js`. Both mint a device credential from a short code. Adding a third would be the wrong move, so this generalises rather than copies.

`PairingSession` gains a **`deviceKind`** field (`print_agent` | `kds`, defaulting to `print_agent` so existing rows and clients are unaffected). The model already has what we need: `shortCode`, a TTL index on `expiresAt`, and a partial-unique index on `shortCode` while `status: 'pending'`.

Paired TVs are stored on a new `Restaurant.kdsDevices[]` subdoc rather than reusing `printAgents[]`:

```
kdsDevices[]: { token, deviceId, deviceLabel, platform, version, lastSeenAt, createdAt }
```

Separate arrays because the two device kinds are revoked, listed and authorised differently, and because `printAgents[].printerKeys` is meaningless for a screen. The shapes deliberately mirror each other so the Settings UI can render both from one component.

**Flow** (mirrors the print agent exactly, so the owner learns it once):

1. Owner opens Settings → Devices → *Pair a kitchen screen*. Server creates a `PairingSession` with `deviceKind: 'kds'`, 10-minute TTL, and returns a 6-character Crockford base32 code (no `0/O/1/I/L`).
2. The TV displays the code on first launch.
3. Owner types the code on the dashboard. The claim is an atomic `findOneAndUpdate({ status: 'pending' })` — race-safe, idempotent on the same `deviceId`, and rate-limited per IP as the existing claim already is.
4. The TV receives a long-lived device token and stores it in `DataStore`.

The TV never sees an email or a password. Each screen is revocable individually from the dashboard.

### 2. Device-token auth

A new middleware authenticates a **device**, not a user. It resolves the token against `Restaurant.kdsDevices[].token`, sets `req.device = { restaurantId, deviceId, kind: 'kds' }`, and refuses anything outside the KDS surface.

**CORRECTED — the allowlist is eight routes, not six.** The original table was written from the spec author's reading of the board rather than from the board's own network calls. Two routes it named (`bulk-status`, `kitchen-reject`) had in fact been unregistered on the server since `b89fe2cf` and were 404ing for every web KDS user too; they were restored in this branch. Two it omitted (`PATCH .../status`, `PATCH .../wave-done`) are the single-ticket advances the board leans on hardest. What shipped is the set the KDS really calls:

| Method | Route | Guard it branches from | Purpose |
|---|---|---|---|
| GET | `/restaurants/:rid/orders` | `requireOrdersOps` | the board |
| GET | `/restaurants/:rid/riders?active=true` | `requireOrdersTableMap` | rider names on delivery tickets |
| PATCH | `/restaurants/:rid/orders/:oid/status` | `requireOrdersOps` | advance one ticket |
| PATCH | `/restaurants/:rid/orders/:oid/wave-done` | `requireKitchen` | rail view, one wave |
| POST | `/restaurants/:rid/orders/wave-done-batch` | `requireKitchen` | rail view, all waves |
| POST | `/restaurants/:rid/orders/mark-cafe-items-done` | `requireKitchen` | cafe view |
| POST | `/restaurants/:rid/orders/bulk-status` | `requireOrdersOps` | Start-all |
| PATCH | `/restaurants/:rid/orders/:oid/kitchen-reject` | `requireKitchen` | reject with reason |

Plus one device-only route added later: `GET /api/v1/kds/bootstrap`, which returns a narrow projection of the restaurant so the board can render at all (a staff JWT gets 401 there — a human already has `/restaurants/me`, which returns strictly more).

`assign-rider` is deliberately excluded: it writes `req.user.id`, which for a device is the string `kds:<deviceId>` and would CastError.

Anything else returns 403. No settings, no menu writes, no reports, no cash register. The refusal list is asserted in `server/src/routes/kdsRouteScope.test.js` — read it before adding a ninth.

**CORRECTED — a screen does *not* join `restaurant:${rid}`; it is deliberately kept out of it.** The original text had this exactly backwards, and the inversion is the socket half of the security boundary. `restaurant:${rid}` carries eighteen event families, among them `print:job`, whose payload is the whole bill as ESC/POS base64 — the same content the eight-route HTTP allowlist exists to keep off a kitchen wall. An exclusion list would have been defeated by the next event somebody emits into the shared room, so the boundary is drawn by room membership instead:

- The screen joins `kds:${rid}` (`sockets/rooms.js`) and nothing else broadcast-wide.
- `emitToBoards(io, rid, event, payload)` mirrors the five events a board consumes (`order:new`, `order:updated`, `menu:stock_update`, `menu:availability_changed`, `order:new_aggregator`) into both the shared room and `kds:${rid}`. It is allow-listed by construction: routing something new through it cannot leak — it can only fail to mirror.
- Three rooms were split out of the shared room in the process: `staff:${rid}` (payments, par acceptance, bill contents), `agents:${rid}` (`print:job` — which had been going to every staff browser tab, a pre-existing leak this closed), and `kds:${rid}`.
- The screen still registers `screen:kds` via the existing `screen:register` handler, so it gets the aggregator ring broadcasts aimed at the kitchen.
- The handshake token is stashed on `socket.data.kdsToken` so a revoke can drop that exact screen's live socket immediately (`disconnectKdsDevice`) rather than waiting for a reconnect that never comes on a powered TV.

**Token lifetime:** no expiry, revocation-only — the same contract the print agent token already has. A 24-hour token on an unattended screen is the problem we are solving; a rotating refresh scheme would add a second auth mechanism for one device class. Revocation is the control, and it is immediate.

### 3. The TV app

New module `print-agent-android/tv-kds/`, reusing the project's Kotlin 2.0 / AGP 8.5 / Gradle 8.7 toolchain and signing config. Distinct `applicationId` (`com.restrobomb.kds`) so a device could in principle run both.

Manifest requirements, each of which is load-bearing on TV:

- `<category android:name="android.intent.category.LEANBACK_LAUNCHER" />` — without it the Android TV launcher will not list the app at all.
- `<uses-feature android:name="android.hardware.touchscreen" android:required="false" />` — without it the app is filtered off TV devices.
- A **320×180 banner** in the manifest — Android TV shows nothing for an app without one.
- `android:screenOrientation="landscape"`.
- **CORRECTED — "`keepScreenOn` — a kitchen board must never sleep" was asserted as delivered, and it is not.** `FLAG_KEEP_SCREEN_ON` applies to the activity that is showing. In normal operation that is *Chrome's* TWA activity, not ours — ours is behind it — so the flag protects the one screen the operator almost never looks at. The real protection is the web app's `useWakeLock()` (`client/src/layouts/KdsDeviceLayout.jsx:44`), which now runs on the device path. Whether Chrome honours the Screen Wake Lock API inside a TWA on an Android TV build is **unproven** — it has not been tested on hardware. If a panel sleeps mid-service, the fallback is the TV's own "never sleep" / screensaver-off setting, which the runbook tells the operator to set regardless.

Two screens only: a pairing screen (shows the code, polls for claim) and the TWA host. Once paired, launch goes straight to the board.

### 4. Digital Asset Links

**CORRECTED — the host is `app.restrobomb.com`, not `restrobomb.com`.**

`https://app.restrobomb.com/.well-known/assetlinks.json` must carry the TV APK's signing-certificate SHA-256 fingerprint. Chrome verifies both directions and checks the site against the origin the TWA opens — the board's origin, which is `app.restrobomb.com`. Serving the file from the marketing host means it is never fetched: verification fails and the URL bar stays up permanently, not for one to two seconds.

The three places that name the origin must agree, and nothing at runtime tells you when they drift — the board just looks wrong: `strings.xml:asset_statements`, `BuildConfig.DEFAULT_SERVER_URL`, and the hosted `assetlinks.json`. The pairing screen's overridable "Server address" field is a fourth: any origin other than `app.restrobomb.com` fails verification for the same reason, and the field now says so in its helper text.

This is why the TV APK needs **release signing**, unlike the debug-signed print agent: the fingerprint in `assetlinks.json` must match a stable key. A keystore has to be created and kept — losing it means a new fingerprint and a forced reinstall on every TV.

### 5. Input

A mouse is available, so the board works as-is. The remote will still get used when the mouse is lost, so the KDS gains **visible focus rings** on its interactive controls (`:focus-visible`) — currently focus is effectively invisible, which makes D-pad navigation guesswork.

**Narrowed during the build:** the spec claimed this as a dashboard-wide accessibility bonus. It could not be — 93 components already use `focus-visible:outline-none` plus a hand-rolled ring, and a global rule drew a second concentric indicator on all of them for keyboard users. The rule is scoped to `.kds-board :focus-visible` instead. The dashboard-wide pass is now separate, deliberate follow-up work, not a side effect of this feature.

One layout change, which the spec did not anticipate: the device route renders outside `AppLayout`, which is the only thing supplying page padding. Without it both `RailView` and `CafeView` put their header row at y=0, inside the ~5% overscan an older TV panel crops. `KdsDeviceLayout` wraps the outlet in its own overscan-safe container.

### 6. Install and updates

First install: `adb connect <tv-ip>:5555 && adb install`. Alternatives for a TV we cannot reach: the "Downloader" app by URL, or a USB stick.

After that the app self-updates through the mechanism the print agent already uses — polling `GET /print-agent/version` and surfacing an install prompt. That endpoint is extended with a `kds` entry alongside `windows` and `android`, driven by `PRINT_AGENT_KDS_VERSION` / `_URL`. Shipped as specified (`tv-kds/.../UpdateChecker.kt` + `getAgentVersion`), ported from the print agent's rather than shared with it — two separate `applicationId`s with no Gradle dependency between them, and a shared library module to save forty lines would couple a shipped app running on real tablets to one that has never run on hardware.

**One real limitation, stated because the difference matters on a wall:** the print agent re-checks on every socket reconnect. The TV has no socket, so it checks **on launch only**, and the offer surfaces as a D-pad-focusable button on the host screen *behind* the TWA. Nobody standing in the kitchen sees it — it is visible only to someone who has deliberately backed out of the board. Updating a fleet therefore means visiting each TV or asking an operator to back out and press a button; it is not a push channel.

Because the KDS itself is web, **the APK will rarely need updating** — board changes arrive with the web deploy. But the handful of things the web deploy *cannot* fix are exactly the ones a first hardware test is most likely to break: boot autostart, keep-screen-on, the Digital Asset Links host, and the default origin. All four are APK-side, which is why this channel exists at all rather than being deferred.

## Error handling

| Situation | Behaviour |
|---|---|
| Not yet paired | Pairing screen with the code; polls for claim; regenerates on expiry |
| Token revoked from dashboard | 401 → return to pairing screen with "This screen was removed" |
| Network down | TWA shows the KDS's own offline state; the service worker already caches the shell |
| Outlet is `kot_only` | `kitchenDisplayEnabled()` is false, so `/kitchen` renders `KitchenDisplayOff`. Correct, but it means a TV is pointless for a printed-ticket outlet — the pairing UI should say so rather than let an owner discover it after mounting a screen |
| Asset-links mismatch | URL bar appears, permanently — not for one to two seconds. Loud in QA, harmless in function. Explicit check in the release runbook |
| Power cut | `BootCompletedReceiver` relaunches. **Best-effort, not a guarantee:** background activity starts are restricted from API 29, and several TV makers (Xiaomi, TCL, Realme) gate autostart behind a per-app settings toggle. The fallback is an operator pressing the app icon. Confirmable only on the target TV's skin |
| Board renders but the TV shows a login page | The dashboard's auth is cookie-based end to end. A device token could not render the board at all until a KDS-scoped bootstrap route (`GET /api/v1/kds/bootstrap`) was added — a narrow projection, deliberately not `/restaurants/me`, which would have handed a paired TV plan tier, integrations and every setting |

## Testing

- **Kotlin unit tests** (JVM, like the existing agent suites): pairing state machine, token storage, claim polling with backoff, revoked-token handling.
- **Server tests**: `deviceKind` on `PairingSession`; claim races; device-token middleware allows exactly the **eight** routes listed in §2 and 403s a ninth (`routes/kdsRouteScope.test.js`); revocation takes effect immediately over both HTTP and socket.
- **Manual TV checklist**, because none of the above proves it on hardware: app appears in the Leanback launcher with a banner; no URL bar; survives reboot still paired; D-pad reaches every control; screen does not sleep across a service. The last two are the ones most likely to fail — see the runbook's honesty notes on boot autostart and keep-screen-on.

## Consequences worth stating

- **A keystore now exists and must be kept.** Losing it forces a reinstall on every TV.
- **A second auth principal enters the system** — a device, not a user. **CORRECTED:** its blast radius is deliberately **eight** read/advance routes (enumerated in §2) plus one device-only bootstrap route, not six. It is new surface and should be reviewed as such.
- **A screen can read historical orders, including customer phone and payment method**, because `GET /orders` is not clamped for devices — parity with the web KDS was chosen over a device-specific window. Ruled deliberately; stated here so it is not rediscovered as a surprise.
- **A screen is not a strict subset of the `kitchen` role.** `GET /riders` branches from `requireOrdersTableMap`, which does not include `kitchen`, so a kitchen human on the web KDS is refused rider names while the paired TV is allowed. Follows from allow-listing what the board calls rather than what a role grants.
- The print agent stays debug-signed and separate. Nothing in this spec changes it.

## Assumptions to confirm before building

Both are decided here with a default, so implementation is not blocked — but each is cheap to check and expensive to get wrong.

- **Android 7+ (minSdk 24), matching the print agent.** A TWA needs a Chrome capable of it; older TV boxes cannot run one and would need the WebView fallback this spec rejects. **Check the actual TV's Android version first** — if any target is below 7, that changes the approach, not just a constant.
- **One screen per kitchen.** Pairing is per-device so several will work, and nothing in the design forbids it, but the Settings list and the `screen:kds` broadcast were built with one in mind. Treat multi-screen as untested until someone tries it.
