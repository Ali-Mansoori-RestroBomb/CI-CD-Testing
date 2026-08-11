# Android TV KDS — a paired kitchen screen

**Date:** 2026-08-10
**Owner:** Sahil
**Status:** design approved, not built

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
- Digital Asset Links hosting on `restrobomb.com`.
- D-pad focus styling on the KDS board.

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

The KDS makes exactly these calls today, and this is the whole allowed set:

| Method | Route | Purpose |
|---|---|---|
| GET | `/restaurants/:rid/orders` (kitchen scope) | the board |
| GET | `/restaurants/:rid/riders?active=true` | rider names on delivery tickets |
| POST | `/restaurants/:rid/orders/bulk-status` | advance tickets |
| POST | `/restaurants/:rid/orders/mark-cafe-items-done` | cafe view |
| POST | `/restaurants/:rid/orders/wave-done-batch` | rail view |
| PATCH | `/restaurants/:rid/orders/:oid/kitchen-reject` | reject with reason |

Anything else returns 403. No settings, no menu writes, no reports, no cash register.

Socket auth follows the same token, joining `restaurant:${rid}` and registering `screen:kds` via the existing `screen:register` handler (`order.socket.js:120`) so the TV gets aggregator ring broadcasts aimed at the kitchen.

**Token lifetime:** no expiry, revocation-only — the same contract the print agent token already has. A 24-hour token on an unattended screen is the problem we are solving; a rotating refresh scheme would add a second auth mechanism for one device class. Revocation is the control, and it is immediate.

### 3. The TV app

New module `print-agent-android/tv-kds/`, reusing the project's Kotlin 2.0 / AGP 8.5 / Gradle 8.7 toolchain and signing config. Distinct `applicationId` (`com.restrobomb.kds`) so a device could in principle run both.

Manifest requirements, each of which is load-bearing on TV:

- `<category android:name="android.intent.category.LEANBACK_LAUNCHER" />` — without it the Android TV launcher will not list the app at all.
- `<uses-feature android:name="android.hardware.touchscreen" android:required="false" />` — without it the app is filtered off TV devices.
- A **320×180 banner** in the manifest — Android TV shows nothing for an app without one.
- `android:screenOrientation="landscape"` and `keepScreenOn` — a kitchen board must never sleep.

Two screens only: a pairing screen (shows the code, polls for claim) and the TWA host. Once paired, launch goes straight to the board.

### 4. Digital Asset Links

`https://restrobomb.com/.well-known/assetlinks.json` must carry the TV APK's signing-certificate SHA-256 fingerprint. Without it the TWA still runs but shows a URL bar for one to two seconds on every launch, which on a TV reads as a broken app.

This is why the TV APK needs **release signing**, unlike the debug-signed print agent: the fingerprint in `assetlinks.json` must match a stable key. A keystore has to be created and kept — losing it means a new fingerprint and a forced reinstall on every TV.

### 5. Input

A mouse is available, so the board works as-is. The remote will still get used when the mouse is lost, so the KDS gains **visible focus rings** on its interactive controls (`:focus-visible`) — currently focus is effectively invisible, which makes D-pad navigation guesswork. This is a small CSS change to shared components and improves keyboard accessibility on every surface, not just TV.

No layout changes. The KDS is already designed for a wall-mounted screen.

### 6. Install and updates

First install: `adb connect <tv-ip>:5555 && adb install`. Alternatives for a TV we cannot reach: the "Downloader" app by URL, or a USB stick.

After that the app self-updates through the mechanism the print agent already uses — polling `GET /print-agent/version` and surfacing an install prompt. That endpoint is extended with a `kds` entry alongside `windows` and `android`, driven by `PRINT_AGENT_KDS_VERSION` / `_URL`.

Because the KDS itself is web, **the APK will rarely need updating** — board changes arrive with the web deploy.

## Error handling

| Situation | Behaviour |
|---|---|
| Not yet paired | Pairing screen with the code; polls for claim; regenerates on expiry |
| Token revoked from dashboard | 401 → return to pairing screen with "This screen was removed" |
| Network down | TWA shows the KDS's own offline state; the service worker already caches the shell |
| Outlet is `kot_only` | `kitchenDisplayEnabled()` is false, so `/kitchen` renders `KitchenDisplayOff`. Correct, but it means a TV is pointless for a printed-ticket outlet — the pairing UI should say so rather than let an owner discover it after mounting a screen |
| Asset-links mismatch | URL bar appears. Loud in QA, harmless in function — worth an explicit check in the release runbook |

## Testing

- **Kotlin unit tests** (JVM, like the existing agent suites): pairing state machine, token storage, claim polling with backoff, revoked-token handling.
- **Server tests**: `deviceKind` on `PairingSession`; claim races; device-token middleware allows exactly the six routes above and 403s a seventh; revocation takes effect immediately.
- **Manual TV checklist**, because none of the above proves it on hardware: app appears in the Leanback launcher with a banner; no URL bar; survives reboot still paired; D-pad reaches every control; screen does not sleep across a service.

## Consequences worth stating

- **A keystore now exists and must be kept.** Losing it forces a reinstall on every TV.
- **A second auth principal enters the system** — a device, not a user. Its blast radius is deliberately six read/advance routes, but it is new surface and should be reviewed as such.
- The print agent stays debug-signed and separate. Nothing in this spec changes it.

## Assumptions to confirm before building

Both are decided here with a default, so implementation is not blocked — but each is cheap to check and expensive to get wrong.

- **Android 7+ (minSdk 24), matching the print agent.** A TWA needs a Chrome capable of it; older TV boxes cannot run one and would need the WebView fallback this spec rejects. **Check the actual TV's Android version first** — if any target is below 7, that changes the approach, not just a constant.
- **One screen per kitchen.** Pairing is per-device so several will work, and nothing in the design forbids it, but the Settings list and the `screen:kds` broadcast were built with one in mind. Treat multi-screen as untested until someone tries it.
