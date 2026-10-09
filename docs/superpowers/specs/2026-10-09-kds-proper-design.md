# KDS, properly — reliable TV, one board for every store, smart layer, extra screens

Date: 2026-10-09. Status: design approved in conversation; each stage gets its own plan.

## Why

Benne Podi Ahmedabad (unified board, paired Android TV, air mouse) reported "can't mark done
when more than 4 orders are on the board". The prod request log (2026-10-08 10:02–10:07 UTC)
showed every tap that reached the server answered in 64–163 ms — the missed taps never left the
TV — and no board requests at all for minutes before a reload, i.e. the page was dead and
nobody knew. Malad's paired screen has `lastSeenAt: null` since pairing (2026-08-13).

The goal is a KDS a restaurant can rely on and that we can sell: rock-solid on cheap TVs
first, then one board for every store, then the smart features, then optional extra screens.

## What exists today (origin/main)

- **Unified board** (`flags.unifiedKds`, spec `2026-10-07-unified-kds-design.md`):
  `client/src/pages/kitchen/unified/*`, routes `kds/done|undo|done-many`, settings
  `settings.kitchen.kds`. ON for both Benne Podi stores only; ~30 stores on rail/cafe/plain.
- **TV app** `print-agent-android/tv-kds` 1.0.0: a Trusted Web Activity (Chrome renders
  `/kitchen`). Device pairing (`Restaurant.kdsDevices[]`, `deviceAuth.middleware.js`),
  `screen: 'kitchen' | 'pickup'`. `KdsDeviceLayout` re-reads `/kds/bootstrap` every 60 s;
  that stamps `lastSeenAt` (throttled to 1/min) — the existing heartbeat.
- **`pos-shell`** (`print-agent-android/pos-shell`): a WebView shell with a JS bridge, boot
  restart and stale-APK detection — the pattern stage 1 follows.
- **Customer pickup board**: `client/src/pages/kitchen/CustomerPickupBoard.jsx`, shown when a
  paired device has `screen: 'pickup'` (`App.jsx`). `flags.pickupBoard` is a different thing
  (the POS ⇄ pickup toggle in `FullScreenPos.jsx`).
- **KDS_AI** on unmerged branch `KDS-Reemerged` (47 commits, built on the OLD boards): pure
  modules `server/src/services/kitchen/{prepMath,predictEta,prepStats.service,serveReadyNotice}.js`
  plus cook-next and voice.

## Decisions (from the brainstorm)

| Question | Decision |
|---|---|
| Driver | Both: reliability first, plan the whole roadmap now |
| Input | All three must work — air-mouse pointer, D-pad + OK, touch. Design target is D-pad; the pointer is what stores use today, so its fix ships first |
| Who learns a screen is down | The TV itself (self-recovery) + the owner on the dashboard. No WhatsApp, no superadmin view (later) |
| Moving stores | Store by store, by hand, user checks each. Old boards stay until the last store moves |
| Smart layer | ETA per order, overload alerts, "order ready" to floor staff. Not cook-next, not voice |
| Extra screens | Station screens + customer pickup screen, each a per-store setting, OFF by default |
| TV app shape | WebView shell like `pos-shell` (option B), board stays the web page |

## Stage 1 — TV reliability

### 1a. Taps that never get lost (web, ships with a web deploy)

**Candidate causes:** element replaced mid-press, the browser taking a touch-type press for a scroll (`pointercancel`) on a board that scrolls past 4 orders, pointer drift. One mechanism handles all three (`pressTracker.js`); each screen reports lost presses (`lost` on `/kds/bootstrap`) so the field shows which one was real.

**Fix:**
- Item rows (and All done / Served / Undo) handle `pointerdown`/`pointerup` themselves. The
  pending press is keyed by **identity** (`orderId` + line index / action), held in a ref
  outside React's render, not by DOM node. A tap = pointerup on the same identity within
  ~30 px of the pointerdown (any time window). Fires exactly once; the native `click` that may
  follow is swallowed. Keyboard activation (Enter/OK) still goes through `click`.
- **D-pad focus:** a roving highlight (one row focused at a time, thick ring, ≥ 4 px). Arrows
  move within a card (up/down) and between cards (left/right, by grid position). OK marks the
  focused row done. Focus is anchored by identity, so it survives re-renders and new orders
  (which only ever append — the board already never re-sorts). When the focused order leaves
  the board, focus moves to the nearest remaining card.
- Pointer hover does not move the D-pad focus (two pointers fighting is how wrong-ticket
  taps happen); a pointer tap moves focus to the tapped row.

### 1b. TV app 1.1 — WebView shell

Rebuild `print-agent-android/tv-kds` on the `pos-shell` pattern:
- `WebView` loads the same board URL with the stored device token (pairing carries over —
  same `DeviceStore`, no re-pair). Same package id, so it installs over 1.0.0.
- **JS bridge** `RbKds`: the board calls `RbKds.alive(stateJson)` every 5 s with
  `{ t, online }` (`startAlivePings`, `kdsHealth.js`); the Kotlin side ignores the payload - the call itself is the heartbeat.
- **Watchdog** (`Watchdog.kt`): 90 s startup grace until the first ping after start or after a reload. After the first ping, 30 s of silence -> in-place reload. A reload that never pings -> RESTART (recreate) 90 s after the reload. Suspended while the shell's offline overlay is up; runs only between `onStart`/`onStop`. The page pings from mount, even before its first bootstrap.
- **Offline:** a main-frame `onReceivedError`, or `onReceivedHttpError` with status >= 500
  (`KdsActivity.kt`; there is no `ConnectivityManager`), shows a native full-screen opaque
  "Offline — reconnecting" over the WebView (`about:blank` behind it) and retries with
  backoff 5/10/20/30 s (capped at 30 s). The page shows its own overlay on window `offline` or a bootstrap
  failure with no response (`KdsDeviceLayout.jsx`).
- Keep screen on (`FLAG_KEEP_SCREEN_ON`), boot autostart (existing receiver), self-update
  (existing `UpdateChecker`, `PRINT_AGENT_KDS_VERSION/URL`).
- Key events reach the page untouched (the WebView must hold focus; the shell consumes only
  BACK, which opens the host panel: back to board / unpair / update.
- Drop the TWA dependencies and the `assetlinks.json` requirement for 1.1. Keep `client/public/.well-known/assetlinks.json` until no 1.0.0 (TWA) TV remains, or the URL bar returns on them.
- Deploy order: web client + server BEFORE publishing the 1.1 APK / setting `PRINT_AGENT_KDS_VERSION=1.1.0`; a 1.1 TV on an old client never pings and cycles reload/restart.
- Signing: same keystore as the field 1.0.0 build (check which one before building — the
  print agent's field APKs are debug-key builds from this Mac).

### 1c. Owner warning

- Each bootstrap poll (already once a minute) carries the app and WebView versions in the
  User-Agent (`RestroBombKDS/<v>`, `Chrome/<major>`; `parseScreenAgent`,
  `server/src/utils/kdsScreenHealth.js`); the only explicit param is `lost` (presses lost
  since the last poll). `getKdsBootstrap` (`kdsBootstrap.controller.js`) writes them to
  `kdsDevices[].health` (`appVersion`, `webView`, `lostTaps`, `lostTapsSince`, `reportedAt`)
  alongside `lastSeenAt`.
- Dashboard banner: a paired kitchen/pickup screen whose `lastSeenAt` is older than 3 min
  while the store is within opening hours → "Kitchen screen '<label>' offline since <time>".
  A screen that has never been seen shows "never connected". Old app version → "Update the
  screen app". Settings → Paired screens shows the same per screen.

**Tests:** re-render-between-press-and-release (fails before, passes after); D-pad movement and
focus survival across re-render and order removal; one tap fires once; watchdog timings
(Kotlin unit test with a fake clock); banner thresholds and opening-hours gate. Then a hardware
pass on a real Android TV box with an air mouse: overscan, focus ring, no URL bar, power-cut
autostart, screen stays on through a service.

## Stage 2 — Moving stores, one at a time

1. **Prerequisite:** the three whole-document `markModified('items')` + `save()` writers that
   can race a kitchen tick (add items, void, table merge — `order.controller.js`,
   `table.controller.js`) retry on `VersionError` (re-read, re-apply, max 3) instead of 500ing.
2. **Readiness script** (read-only) `server/src/scripts/kds-unify-check.js <rid>`: current board
   and settings (rail, batching, stations, serve step), the unified settings it would set,
   paired screens + app versions, and anything the unified board does differently.
3. Per store: user reads the report → set `settings.kitchen.kds` + `flags.unifiedKds` by exact
   `_id` → user checks the store. Order: Sip & Kush test → (Benne Podi done) → K-Town (rail) →
   one busy dine-in → the rest.
4. **Fallback:** flag off restores the old board instantly; old settings were never modified.
5. **Removing old boards:** a separate change, only after the last store has run a week on the
   unified board.

## Stage 3 — Smart layer

Port the pure modules from `KDS-Reemerged` by hand (not a branch merge), with their tests:
- **Learned prep time:** a `KitchenStat` per store × dish, rebuilt nightly from
  preparing→ready durations (skip > 2 h, clamp ≤ 30 min per unit), 14-day backfill on first run.
- **ETA per order** on the card ("~6m left", amber when overdue): slowest dish vs
  total work ÷ concurrency, plus queue ahead. Not enough data → no ETA shown.
  Setting `settings.kitchen.kds.showEta`, default off.
- **Overload alerts:** banner for queue deeper than usual for this hour, an order past its ETA,
  one dish stacked (e.g. "6× Set Dose waiting"). Setting `overloadAlerts`, default off.
- **"Order ready" to floor staff:** when an order becomes ready via the unified board, one
  `order_ready` notification (in-app + socket + push) to owner/manager/captain/supervisor/
  cashier — "Table 4 ka order ready hai — serve karo" (Room N / token for takeaway). Not for
  aggregator orders. Sent from `afterWrite` only on the write that actually flipped the status,
  so two screens tapping All done send one. Setting `readyNotice`, default off.

**Tests:** ported module tests; ETA rendering and the no-data case; notification exactly once
under concurrent All done.

## Stage 4 — Station screens and customer pickup screen

Both per-store settings, OFF by default.

- **Station screens** (`settings.kitchen.kds.stationScreens`, requires `stationSplit`):
  pairing (and Settings → Paired screens) lets a kitchen screen pick a station or "All
  stations" → `kdsDevices[].station`. A station screen shows whole orders with other stations'
  lines greyed and untappable, never offers All done, and `kds/done` from a station device is
  scoped server-side to that station's lines. The order still turns ready only when every live
  line is done.
- **Customer pickup screen** (`settings.kitchen.kds.pickupScreen`): first audit
  `CustomerPickupBoard.jsx`, then make it read the unified board's data (Preparing / Ready by
  token or order number, never names or phones), clear after `readyClearMinutes` or on serve,
  optional chime. Reuse, don't write a second board. With the setting off, a device paired as
  `pickup` shows "Pickup screen is off in Settings".

**Tests:** station device can't tick another station's line (server); ready only when all
stations done; pickup payload contains no customer fields.

## Out of scope

Cook-next, voice, expediter screen, WhatsApp/superadmin screen alerts, deleting the old boards
(its own change after stage 2).
