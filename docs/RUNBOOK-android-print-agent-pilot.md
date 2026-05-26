# Android Print Agent — Pilot Smoke Runbook

> **Audience:** the operator (you) preparing the first sideloaded Android pilot of
> the RestroBomb print agent. Walks through everything from keystore generation
> through paired BT printing on a real device.

The companion CLAUDE.md section (search for "Android print agent (2026-05-26)")
gives the architecture overview. This file is the step-by-step you actually run.

---

## 0. Prerequisites

- **JDK 17** (`java -version` → `17.x`).
- **Android SDK with cmdline-tools.** On macOS, easiest path:
  ```bash
  arch -arm64 brew install --cask android-commandlinetools   # use `arch -arm64` on Apple Silicon
  yes | sdkmanager --licenses
  sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools"
  ```
  Then wire it from the project:
  ```bash
  echo "sdk.dir=/opt/homebrew/share/android-commandlinetools" \
    > print-agent-android/local.properties
  ```
  (`local.properties` is gitignored.)
- **A physical Android device** (Android 7.0 / API 24+) with Bluetooth and
  developer options + USB debugging enabled. Emulators can't reliably do Classic
  SPP, so a real device is required for end-to-end smoke.
- **A Bluetooth thermal printer.** The plan was validated against MUNBYN P3-class
  ESC/POS thermals (~₹2-3k). Any SPP-or-BLE ESC/POS printer should work.
- **`aws` CLI** configured for Digital Ocean Spaces uploads (same credentials
  used for the Windows EXE). Set `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`
  + the DO endpoint.

---

## 1. One-time setup (build machine)

### 1a. Generate the upload keystore

You only do this **once per app identity** — keep this keystore safe; if you
lose it, you can never publish updates that overwrite the same installs.

```bash
cd print-agent-android
keytool -genkey -v \
  -keystore restrobomb-print-agent.keystore \
  -alias restrobomb-print-agent \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

You'll be prompted for a store password + a key password (use the **same**
strong password for both for simplicity; or different ones — your call).
Fill the DN fields with whatever organisational data you like. The keystore
ends up at `print-agent-android/restrobomb-print-agent.keystore`.

Both the keystore file (`*.keystore`) and `keystore.properties` are gitignored —
don't commit them.

### 1b. Populate `keystore.properties`

```bash
cd print-agent-android
cp keystore.properties.example keystore.properties
```

Edit `keystore.properties` with the real values:

```
storeFile=../restrobomb-print-agent.keystore
storePassword=<the password you just set>
keyAlias=restrobomb-print-agent
keyPassword=<same as storePassword unless you used a separate one>
```

The `storeFile` path is relative to the `app/` module, so `../...` points back
to the keystore in `print-agent-android/`.

### 1c. (Optional) Back up the keystore + properties to a secure store

Drop the `.keystore` file and the password into 1Password / Bitwarden / your
team secret manager. **Losing this means no more in-place updates** for this
app id (`com.restrobomb.printagent`).

---

## 2. Build the release APK

```bash
cd print-agent-android
./gradlew clean :app:assembleRelease
```

The signed release APK lands at:

```
print-agent-android/app/build/outputs/apk/release/app-release.apk
```

Sanity check the signature:

```bash
/opt/homebrew/share/android-commandlinetools/build-tools/34.0.0/apksigner verify --print-certs \
  app/build/outputs/apk/release/app-release.apk
```

Expect a certificate matching the DN you entered in step 1a.

---

## 3. Upload to Digital Ocean Spaces

Pick a versioned filename so old installs can still fetch their original APK
if needed.

```bash
aws s3 cp app/build/outputs/apk/release/app-release.apk \
  s3://<your-bucket>/print-agent/print-agent-android-1.0.0.apk \
  --acl public-read \
  --endpoint-url https://<region>.digitaloceanspaces.com
```

The resulting public URL looks like:

```
https://<your-bucket>.<region>.digitaloceanspaces.com/print-agent/print-agent-android-1.0.0.apk
```

---

## 4. Wire the cloud server's `/print-agent/version` endpoint

The dashboard's "Update available" banner reads from
`GET /api/v1/print-agent/version`, which the Node server populates from these
env vars:

```
PRINT_AGENT_ANDROID_VERSION=1.0.0
PRINT_AGENT_ANDROID_URL=https://<your-bucket>.<region>.digitaloceanspaces.com/print-agent/print-agent-android-1.0.0.apk
```

Set them in your deploy environment (DO App Platform / systemd / etc.) and
restart the Node server. Confirm:

```bash
curl https://api.restrobomb.com/api/v1/print-agent/version
```

Response should include the new `android` block.

---

## 5. Install on the pilot Android device

1. **Allow sideloads.** On the device, go to Settings → Apps → Special access →
   Install unknown apps → pick the browser you'll download with → toggle on.
   (Exact path varies by Android skin; the OS will prompt automatically the
   first time anyway.)
2. **Download the APK.** Open the public DO Spaces URL from step 3 in the
   device's browser. The browser downloads `print-agent-android-1.0.0.apk`.
3. **Open the download → tap Install.** Grant whatever post-install prompts
   appear (Bluetooth, Camera, Notifications). The launcher shows
   **RestroBomb Print**.

> If you see "App not installed" the most common cause is keystore mismatch —
> verify the APK is signed with the cert from step 1a, not the debug cert.

---

## 6. Pair with the cloud

1. On the **dashboard** (web), go to Settings → Printer & Agent → **Pair new
   device**. A QR + 6-character code appear with a 10-minute countdown.
2. On the **Android app** (which opens to the Pair screen since no
   `AgentConfig` is persisted yet):
   - Tap **Scan QR** → point at the dashboard. The form auto-fills and submits.
   - OR type the 6 characters into the code field (case-insensitive; hyphen
     optional). The app strips `-`/whitespace and uppercases.
3. On success the app advances to the **Choose printer** screen.
4. Back on the dashboard, the "Paired devices" list shows a fresh
   `Android v1.0.0` entry with a green status pill.

> Common issue: code expired. Generate a new one — pairing sessions live
> 10 minutes from `POST /pair/start`.

---

## 7. Pair the Bluetooth printer

1. Power on the BT thermal printer (and put it in pairing mode if its model
   requires that).
2. In the Android app's **Choose printer** screen, tap **Scan for printers**.
3. Grant the BT permissions when prompted. On Android 12+ the prompt covers
   `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT`. On Android ≤11 it covers
   `ACCESS_FINE_LOCATION`. Denial shows a Snackbar with an Open Settings
   shortcut.
4. The app scans for ~12 seconds. Discovered devices appear in a list with name
   + MAC + RSSI.
5. Tap your printer. The app first tries Classic SPP (UUID
   `00001101-0000-1000-8000-00805F9B34FB`). If SDP fails, it falls back to BLE
   GATT (looks for any writable characteristic). On success the persisted
   `PrinterConfig` carries `kind = SPP | BLE` and the app advances to the
   **Status** screen.

---

## 8. Smoke print

The Status screen shows:
- A coloured dot + label (green Connected / yellow Connecting / red Offline / gray Disconnected).
- The paired printer name.
- A short list of recent prints (empty at first).
- **Test print** button — directly prints a "RestroBomb Test Print" ESC/POS
  page, bypassing the cloud queue. Use this to confirm pairing without an
  order in the system. The button respects `StatusBus.btClient` so it shares
  the service's 5-minute keep-alive cache (no double-socket races).
- **Reconnect** button — bounces the Socket.IO connection through
  `StatusBus.reconnectRequests`. Use this if the conn dot is red/yellow.

### End-to-end with a real order

From customer-pwa, place a test order against the same restaurant. The cloud
queues a `print:job` event with the KOT/bill payload to
`restaurant:${restaurantId}`. The Android service receives it, decodes the
base64 ESC/POS payload, prints via the paired BT client, and emits
`print:ack` with `{ jobId, status: "ok", agentId }`. The Status screen's
recent-prints list updates within a second; the dashboard's Paired devices
list shows `lastSeenAt` < 90s = connected.

---

## 9. Reboot persistence

Reboot the Android device. After boot (within ~30 seconds), the persistent
"RestroBomb Print" notification should reappear without you touching the app.
That confirms `BootCompletedReceiver` fired and restarted the foreground
service.

If the notification doesn't reappear:
- Check **Settings → Apps → RestroBomb Print → Battery** and disable battery
  optimisation for this app. Some OEM skins (Xiaomi, Oppo, Vivo) kill
  background services aggressively.
- Confirm the device is unlocked at least once after boot — Android holds
  `BOOT_COMPLETED` until the user unlocks for the first time on encrypted
  devices.
- Tap the launcher to re-launch the app once; it'll route straight to
  `StatusFragment` since `AgentConfig` + `PrinterConfig` are both persisted.

---

## 10. Verifying auto-update (when you ship 1.0.1)

1. Bump `versionCode` + `versionName` in `print-agent-android/app/build.gradle.kts`.
2. Repeat steps 2 + 3 — build a new signed APK, upload as
   `print-agent-android-1.0.1.apk`.
3. Update `PRINT_AGENT_ANDROID_VERSION=1.0.1` + `PRINT_AGENT_ANDROID_URL=<new url>`
   on the cloud server and restart.
4. The running 1.0.0 app fetches `/print-agent/version` on every socket reconnect.
   It dotted-int-compares (`isNewerSemver`), sees `1.0.1 > 1.0.0`, and surfaces
   a blue "Update available — tap to install (1.0.1)" banner in StatusFragment.
5. Tap the banner → `Intent.ACTION_VIEW` opens the new APK URL in the browser.
   The operator downloads + sideloads as in step 5.

> V2 will replace the manual sideload with `Intent.ACTION_INSTALL_PACKAGE` via
> `FileProvider` for one-tap install. Out of scope here.

---

## 11. Revoking a paired device

If the merchant retires an Android tablet (or you want to force a re-pair):

1. Dashboard → Settings → Printer & Agent → Paired devices → click the X next
   to the device row (`Android v1.0.0`).
2. Server runs `DELETE /restaurants/me/print-agent/:agentId` which pulls the
   subdoc from `printAgents[]`.
3. The next time the device's Socket.IO handshake fires, server-side auth
   fails (`agentToken` no longer in the array), and the Android app falls
   back to the **Pair** screen.

---

## 12. Known limitations / V2 backlog

- **BLE writes don't await `onCharacteristicWrite`.** Fire-and-proceed. Fine
  for tested printers; production hardening should pause between chunks via
  the callback to handle slow BLE links cleanly.
- **No Play Store distribution.** V1 ships as sideload. The `applicationId`
  (`com.restrobomb.printagent`) is reserved; Play upload + signing-key
  rotation comes in V2.
- **No instrumented tests in CI yet.** The 47 JVM unit tests cover the data
  layer, pairing API, ViewModel branches, BT keep-alive cache logic, queue
  manager, socket lifecycle, and semver comparison. End-to-end BT smoke is
  manual (this runbook).
- **Single-process StatusBus.** Multi-process services aren't on the table
  for V1, so the singleton state-holder is fine. If V2 ever splits the
  service into a separate process, switch to ServiceBinder / Messenger.
- **Launcher icon is a placeholder.** Solid orange `#F97316` PNGs at all
  densities. Replace with the proper RestroBomb logo before any public
  distribution.

---

## 13. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| "App not installed" on sideload | Keystore mismatch with prior install | Uninstall the old debug build, retry |
| Pair screen shows "Network error" | Phone offline / wrong server URL | Check Wi-Fi; confirm Server URL field on Pair screen |
| Pair screen shows "That code expired" | 10-minute window elapsed | Generate a new code from the dashboard |
| Choose-printer scan finds nothing | BT permission denied / printer off / out of range | Settings → Apps → RestroBomb Print → Permissions; power-cycle the printer |
| Connected to printer but print is garbled | Wrong charset or BT chunk size | Most ESC/POS thermals expect ASCII; if BLE chunking is the issue, lower the 180-byte chunk in `BtPrinterClient.kt` |
| Recent prints list shows red ✗ marks | Print failed | Tap the row to see error; common causes: printer paper out, BT range, printer slept |
| Notification disappears overnight | OEM battery killer | Disable battery optimisation for the app |
| Status dot is red "Offline (connect_error)" | agentToken revoked OR server unreachable | Dashboard → Paired devices: if device is gone, re-pair. Otherwise check server status. |

---

## 14. What "shipped" looks like

You're done with the pilot when:

- The release APK is signed, uploaded, and the `/print-agent/version`
  endpoint returns the new URL.
- One pilot device is paired, has a BT printer paired, and prints at least
  one real order from customer-pwa silently.
- The persistent notification stays up across a reboot.
- The dashboard's Paired devices list shows the device with `lastSeenAt`
  refreshing on schedule.

After that, expand to additional pilot merchants by repeating step 5 (sideload)
and step 6 (pair). The rest is on the merchant's side.
