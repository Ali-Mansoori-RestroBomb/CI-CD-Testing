# Android TV KDS — Pilot Runbook

> **Audience:** the operator (you) putting the first RestroBomb kitchen board on
> an Android TV. Covers keystore, Digital Asset Links, the flag rollout, install,
> pairing, and the four things that are genuinely unproven until a TV is on a wall.

Design: `docs/superpowers/specs/2026-08-10-android-tv-kds-design.md` (read the
**CORRECTED** notes — the original spec was wrong in five places).
The sibling runbook for the print agent is `docs/RUNBOOK-android-print-agent-pilot.md`;
this one deliberately mirrors its shape.

>  **1.1 update (WebView shell, hardware pass PENDING):** 1.1.0 is a WebView shell, not a TWA. It needs no `assetlinks.json` and shows no URL bar by construction; the sections below that cover Digital Asset Links apply to 1.0.0 TVs only. Keep the hosted `assetlinks.json` until no 1.0.0 TV remains. Deploy the web client + server BEFORE publishing the 1.1 APK / setting `PRINT_AGENT_KDS_VERSION=1.1.0`. Release APK must be signed with `print-agent-android/restrobomb-kds.keystore`. The 1.1 pass on real hardware has not been done yet.

**Nothing here is optional in order.** Steps 1–4 are one-time and must all be
done *before* the first APK reaches a TV. If you install first and set up asset
links after, the TV caches a failed verification and you will chase a URL bar
that has nothing to do with your JSON.

---

## 0. Prerequisites

- **JDK 17** (`java -version` → `17.x`).
- **Android SDK with cmdline-tools**, wired from the project:
  ```bash
  echo "sdk.dir=/opt/homebrew/share/android-commandlinetools" \
    > print-agent-android/local.properties
  ```
  (`local.properties` is gitignored.)
- **An Android TV running Android 7.0 / API 24 or newer, with Google Chrome
  installed.** Both are hard requirements, not preferences:
  - Below API 24 the app will not install.
  - Without a Custom-Tabs-capable browser there is no Trusted Web Activity to
    launch, and the app says so on screen (`host_no_browser`) rather than
    showing a blank wall. Many cheap Android TV boxes ship without Chrome —
    **check this before buying the panel.**
- **ADB reachable on the TV**, or a way to sideload: the "Downloader" app, or a
  USB stick.
- **`aws` CLI** configured for Digital Ocean Spaces (same credentials as the
  Windows EXE and the Android print agent).

---

## 1. Create and keep the release keystore

**This is the step you cannot undo.** Unlike the print agent, which is
debug-signed, the TV APK *must* be release-signed: Digital Asset Links match the
APK's signing-certificate SHA-256 fingerprint against the JSON hosted on the
board's origin. A debug build has a different fingerprint, so it never verifies.

Lose this keystore and you cannot sign an update that Android will accept over
an existing install — every paired TV needs an uninstall, a reinstall, **and a
re-pair**, because uninstalling clears the DataStore that holds the device token.
For a fleet of wall-mounted screens that is a physical visit each.

First-time setup only (done for 1.0.0). For 1.1 and later, reuse the existing keystore: an update installs in place only when signed with the same key.

```bash
cd print-agent-android
keytool -genkey -v \
  -keystore restrobomb-kds.keystore \
  -alias restrobomb-kds \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Then populate `print-agent-android/keystore.properties` (gitignored, shared with
the print agent module — `build.gradle.kts` reads it from `rootProject`):

```
storeFile=../restrobomb-kds.keystore
storePassword=<the password you just set>
keyAlias=restrobomb-kds
keyPassword=<same unless you used a separate one>
```

`storeFile` is relative to the module directory, so `../` points back at
`print-agent-android/`.

**Back it up now, before you build anything.** Put the `.keystore` file *and*
both passwords in 1Password / Bitwarden / your team secret manager. Treat this
as production infrastructure, because it is: it is the only thing that keeps
`com.restrobomb.kds` updatable in place.

> If `keystore.properties` is missing, the Gradle release config silently has no
> `storeFile` and `:tv-kds:assembleRelease` fails at signing. That failure is the
> intended behaviour — an unsigned TV APK is not shippable.

---

## 2. Build the release APK and read its fingerprint

```bash
cd print-agent-android
./gradlew clean :tv-kds:assembleRelease
```

Artifact:

```
print-agent-android/tv-kds/build/outputs/apk/release/tv-kds-release.apk
```

Now get the SHA-256 you will paste into `assetlinks.json`:

```bash
/opt/homebrew/share/android-commandlinetools/build-tools/34.0.0/apksigner \
  verify --print-certs tv-kds/build/outputs/apk/release/tv-kds-release.apk
```

Copy the line `Signer #1 certificate SHA-256 digest:` — a 64-hex-character
string. Asset links want it **colon-separated and uppercase**
(`AA:BB:CC:…`). To convert:

```bash
keytool -list -v -keystore restrobomb-kds.keystore -alias restrobomb-kds \
  | grep 'SHA256:'
```

`keytool` prints it already colon-separated. Use that form.

---

## 3. Host `assetlinks.json` on `app.restrobomb.com`

**The host is `app.restrobomb.com`, not `restrobomb.com`.** The original spec
said the marketing host and was wrong. Chrome checks the fingerprint against the
origin the Trusted Web Activity *opens* — which is the origin the board is served
from. nginx serves `client/dist` and proxies `/api/` and `/socket.io/` from
`app.restrobomb.com` (`docs/nginx-restrobomb-example.conf`). A file on the
marketing host is never fetched, verification fails, and the URL bar stays up
**permanently** — not for a second or two.

### 3a. The exact content

Served from `https://app.restrobomb.com/.well-known/assetlinks.json`, as
`Content-Type: application/json`:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.restrobomb.kds",
      "sha256_cert_fingerprints": [
        "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
      ]
    }
  }
]
```

Replace the fingerprint with the real one from step 2. It is a JSON **array** at
the top level — a bare object does not verify.

> **If the print agent ever becomes a TWA too**, add a second object to the same
> array with `package_name: "com.restrobomb.printagent"`. One file, many apps.
> Do not create a second file.

### 3b. Where to put it so a deploy does not delete it

`app.restrobomb.com` serves `/var/www/restrobomb/client/dist`, and a Vite build
wipes `dist`. Put the file in the source tree instead, where Vite copies it into
every build:

```
client/public/.well-known/assetlinks.json
```

Vite copies `public/` verbatim into `dist/`, so the file survives every deploy
without anyone remembering it. nginx's existing `location /` block
(`try_files $uri $uri/ /index.html`) serves it as-is; no nginx change is needed.

> Do **not** drop it straight into `/var/www/restrobomb/client/dist/.well-known/`
> on the server. It works until the next deploy, and then the URL bar comes back
> and nobody connects the two events.

### 3c. Verify before touching a TV

```bash
curl -sS https://app.restrobomb.com/.well-known/assetlinks.json
```

Expect your JSON and a `200`. Then let Google's validator check both directions:

```
https://developers.google.com/digital-asset-links/tools/generator
```

The **app half** of the same handshake is already in the APK —
`tv-kds/src/main/res/values/strings.xml`, the `asset_statements` string, naming
`https://app.restrobomb.com`. Chrome verifies both directions; miss either and
you get the URL bar.

### 3d. The three places that must agree

Nothing at runtime tells you when these drift. The board just looks broken.

| Where | Value |
|---|---|
| `tv-kds/src/main/res/values/strings.xml` → `asset_statements` | `https://app.restrobomb.com` |
| `tv-kds/build.gradle.kts` → `DEFAULT_SERVER_URL` | `https://app.restrobomb.com` |
| The hosted file | `https://app.restrobomb.com/.well-known/assetlinks.json` |

`DEFAULT_SERVER_URL` is the origin the TV uses for **both** the pairing claim
(`<origin>/api/v1/kds/pair/claim`) and the board (`<origin>/kitchen`). One
origin, not two — which is also what asset links require, since the fingerprint
is checked against the origin the TWA opens.

**The pairing screen's "Server address" field can override it**, for staging or a
self-hosted outlet. Using it costs you the TWA: any origin other than the one in
`asset_statements` fails verification and Chrome degrades to a Custom Tab with a
permanent URL bar. The field's helper text says this. Believe it.

---

## 4. Upload the APK and wire the update channel

Deploy order: web client + server first, then upload the APK and set `PRINT_AGENT_KDS_VERSION`/`_URL` (a 1.1 TV on an old client gets no pings and cycles reload/restart). Use `<version>` = `1.1.0` for the current build.

```bash
aws s3 cp tv-kds/build/outputs/apk/release/tv-kds-release.apk \
  s3://<your-bucket>/print-agent/restrobomb-kds-<version>.apk \
  --acl public-read \
  --endpoint-url https://<region>.digitaloceanspaces.com
```

Then set on the Node server and restart:

```
PRINT_AGENT_KDS_VERSION=<version>   # 1.1.0 for the WebView shell
PRINT_AGENT_KDS_URL=https://<your-bucket>.<region>.digitaloceanspaces.com/print-agent/restrobomb-kds-<version>.apk
```

Confirm:

```bash
curl -sS https://app.restrobomb.com/api/v1/print-agent/version
```

The response now carries three blocks — `windows`, `android`, `kds`.

**Set these even for the very first install.** The TV compares against
`versionName`, and with the default `0.0.0` no update will ever be offered. See
§9 for how narrow this channel actually is.

---

## 5. Turn on `flags.tvKds` — for one outlet, first

The feature ships **off everywhere**. `Restaurant.flags.tvKds` gates the Settings
section in the dashboard *and* `POST /restaurants/me/kds/pair/start` on the
server, so without it there is no way to generate a pairing code.

```bash
cd server
node src/scripts/set-store-flag.js tvKds                        # who has it now
node src/scripts/set-store-flag.js tvKds on "Sip & Ku"           # dry run
node src/scripts/set-store-flag.js tvKds on "Sip & Ku" --apply   # do it
```

House rule: Sip & Kush first, then one store at a time once it has held up.

**Claim and revoke are deliberately not gated.** A screen paired while the flag
was on stays revocable after you turn the flag off — otherwise turning the flag
off would strand a live TV you could no longer remove.

> **A `kot_only` outlet is the wrong place for a TV.** `kitchenDisplayEnabled()`
> is false there, so `/kitchen` renders `KitchenDisplayOff` and the board is
> blank by design. Check the outlet's service model before mounting a panel.

---

## 6. Install on the TV

```bash
adb connect <tv-ip>:5555
adb install -r tv-kds/build/outputs/apk/release/tv-kds-release.apk
```

No ADB? Open the public Spaces URL in the TV's browser, or use the "Downloader"
app, or a USB stick. You will have to allow installs from unknown sources the
first time; the OS prompts.

The app appears in the Android TV launcher as **RestroBomb KDS**, with a banner.
If it does *not* appear, the APK is the wrong one — `LEANBACK_LAUNCHER` and the
320×180 banner are both in the manifest and both are required for the launcher to
list it at all.

> **"App not installed"** is almost always a signing mismatch against a previous
> install. The debug build carries `applicationIdSuffix = ".debug"` precisely so it
> can sit beside a release build without this — but a *previous release built with a
> different keystore* must be uninstalled first, and that unpairs the screen.

---

## 7. Pair the screen

1. **Dashboard** → Settings → *Kitchen screens (Android TV)* → **Pair a kitchen
   screen**. Name it after the wall — "Hot pass", "Cold pass", "Tandoor" — not
   "Kitchen screen", which is what an unnamed one falls back to. **The name is
   attached to the pairing code, so it cannot be changed later**; getting it
   wrong means unpair and re-pair. You will be reading this list when you need to
   blank one screen and not the other. The list also shows each screen's short id,
   the same 8 characters the TV prints on its own host screen, so a screen stays
   matchable even if two end up sharing a label.
2. A code appears, shaped like `F2K-9XQ`, with a 10-minute countdown.
3. **On the TV**, type the code with the remote. Hyphen and case do not matter.
4. The TV stores its device token and opens the board.

**Full-screen, no URL bar, is the pass criterion.** If a URL bar appears, stop and
go back to §3 — do not carry on and hope. Common causes, in order: the JSON is on
the wrong host; the fingerprint is the debug cert's; the "Server address" field was
changed; the file is not `application/json`.

**Pairing failures the TV recovers from on its own** (it keeps retrying and says
so — nobody has to stand there): server unreachable, rate limiting, a non-RestroBomb
response. The claim limit is **5/min/IP**, and a kitchen's devices all share one
NAT address, so pairing two TVs back to back can trip it; the TV names that case
specifically rather than blaming your code. Screen claims have their own budget,
separate from print-agent claims, so a wedged print agent cannot lock out a TV.

**Failures that stop dead** and need a new code from the dashboard: an expired
code (404) and an already-claimed one (409).

---

## 8. What is genuinely unproven — read before you promise anything

Four things in this feature have never run on real TV hardware. Do not present
them to a merchant as working until you have watched them work on *their* panel.

### 8a. Boot autostart is best-effort, not a guarantee

`BootCompletedReceiver` relaunches the board after a power cut, and it only fires
when the screen is already paired. But:

- **Background activity starts are restricted from API 29.** The platform may
  simply refuse. The receiver catches the throw rather than crashing on boot.
- **Several TV makers gate autostart behind a per-app settings toggle** —
  Xiaomi, TCL and Realme all do this, under names like "Autostart",
  "Auto-launch" or "Startup manager". Find it and turn it on for RestroBomb KDS.
- **Battery/background optimisation** can kill it on some skins even when the
  toggle is on.

**The fallback is an operator pressing the app icon in the launcher.** That is
the honest contract. Test it: pull the plug, wait, plug back in, and time how
long until tickets are on the wall. If it does not come back by itself, tell the
kitchen that pressing the icon is part of opening up.

### 8b. Keep-screen-on is unproven

The spec asserted `keepScreenOn` as delivered. It is not.
`FLAG_KEEP_SCREEN_ON` applies to the activity that is *showing*, and in normal
operation that is Chrome's TWA activity, not ours — ours sits behind it. The real
protection is the web app's `useWakeLock()` (`KdsDeviceLayout.jsx`), and **whether
Chrome honours the Screen Wake Lock API inside a TWA on an Android TV build has
not been tested.**

Belt and braces, regardless of how the test goes: in the **TV's own settings**,
disable the screensaver / daydream and set sleep to Never. Do this on every panel.
Then watch one across a full service before you call it done.

### 8c. The focus ring has never been seen rendered

D-pad focus rings were verified by compiled-CSS inspection and contrast maths, not
by looking at a screen. On the board's most-hit buttons (DONE, Mark Served) a D-pad
user will see a **double concentric ring** — the button's own `ring-primary-500`
plus the new outline 2px further out, in two close shades of orange. It was judged
non-conflicting on paper. Look at it, and say if it reads as a mistake.

### 8d. Multi-screen is untested

Pairing is per-device and several screens will work, but the Settings list and the
`kds:${rid}` broadcast were built with one in mind. Treat two TVs in one kitchen as
a thing to try deliberately, not to assume.

### 8e. Does the queue board fit without vertical scrolling?

`CafeView.jsx` sizes the queue board with `minHeight: 'calc(100vh - 280px)'`, tuned for
`AppLayout`'s 64px vertical padding. The device layout now adds `py-[5vh]` (about 108px
at 1080p) on top, and the header, toggle, and stat stack already consume much of the
280px allowance. The result may overflow the fold — and a TV has no scrollbar to recover
with, and D-pad scrolling mid-service is not viable.

**Test:** Open the Cafe or queue view on the TV and confirm all tickets fit within the
screen bounds. If the board scrolls, `CafeView`'s height constant needs to widen to account
for `KdsDeviceLayout`'s additional spacing.

---

## 9. Updating the APK — a narrow channel, by construction

On launch, the TV polls `GET /api/v1/print-agent/version` and compares the `kds`
block against its own `versionName`. If a newer one is published, an
**"Install KDS update"** button appears — on the host screen *behind* the TWA.

**Nobody in the kitchen will ever see it.** The board covers the screen the moment
it opens. The button is visible only to somebody who has deliberately backed out
of the board — i.e. someone who came to do maintenance. This is a pull channel for
a technician, not a push channel for a fleet. Updating several TVs means visiting
them, or talking an operator through backing out and pressing a button.

To ship 1.0.1:

1. Bump `versionCode` + `versionName` in `tv-kds/build.gradle.kts`.
2. Rebuild and re-upload (§2, §4) — **same keystore**.
3. Update `PRINT_AGENT_KDS_VERSION` / `PRINT_AGENT_KDS_URL`, restart the server.
4. On the TV: back out of the board → the update button → the APK URL opens in the
   browser → download → install over the top.

V1 hands the URL to whatever can open it. If the TV has nothing that can
(`update_no_handler`), it prints the URL so you can fetch it from another device.
`TODO(update-v2)`: `FileProvider` + `ACTION_INSTALL_PACKAGE` for one-tap install.

**The four things this channel exists for**, because the web deploy cannot fix
any of them: boot autostart, keep-screen-on, the asset-links host, and the default
origin. They are also the four most likely to need changing after the first
hardware test — which is exactly why shipping without this channel was not an option.

---

## 10. Revoking a screen

Dashboard → Settings → Kitchen screens → **Remove** on the row. Match the row by
its short id, which the TV prints on its own host screen, not by the label alone.

Revocation is immediate on both halves: the token is pulled from
`Restaurant.kdsDevices[]`, and `disconnectKdsDevice` drops that exact screen's live
socket rather than waiting for a reconnect that never comes on a powered TV. Other
screens in the same kitchen are untouched.

The revoked TV sees a **"This screen was removed"** panel within **up to a minute**
— the board re-reads its own bootstrap every 60s, and that poll is how a screen
with no live socket finds out at all. The only way off that panel is **Unpair this screen** on the
app's host screen — the board runs inside Chrome and cannot report its 401 back to
the app. Then pair again with a fresh code.

---

## 11. Pilot notes for the merchant

- **With `flags.spotMapOrdering` on, the TV behaves differently from the tablet.**
  Feature flags are deliberately withheld from a screen — leaking the whole flag
  set to an unattended device is the worse trade — so at an outlet with SpotMap
  ordering enabled, staff will **serve items individually on a tablet but close
  whole tickets on the TV**. That is a real behavioural divergence, not a bug.
  Say it out loud to the kitchen before they find it mid-service.

- **The TV is display-and-advance only. It does not print.** The Bluetooth print
  agent stays on the counter tablet. A TV in the kitchen is usually out of
  Bluetooth range of the counter printer anyway, and two clients contending for a
  single-connection SPP printer is a failure mode we have already fixed once.

- **A paired screen can read historical orders**, including customer phone number
  and payment method, because `GET /orders` is not clamped for devices — parity
  with the web KDS was chosen deliberately. A TV lifted from a kitchen is a read of
  order history, not a way into settings, menu, reports or the cash register.

- **A screen is not a strict subset of the `kitchen` role.** Rider names on
  delivery tickets branch from `requireOrdersTableMap`, which excludes `kitchen`,
  so the paired TV shows rider names that a kitchen human on the web KDS is
  refused. Follows from allow-listing what the board calls rather than what a role
  grants.

---

## 12. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| URL bar across the top, permanently | Asset links not verifying | §3 — wrong host, wrong fingerprint, overridden Server address, or wrong content type |
| App missing from the TV launcher | Wrong APK, or install failed | Confirm `LEANBACK_LAUNCHER` + banner in the artifact (`aapt2 dump badging`) |
| "This TV has no browser that can show the board" | No Custom-Tabs-capable browser | Install Google Chrome from the Play Store, reopen the app |
| "App not installed" | Signing mismatch with a prior install | Uninstall the old build (this unpairs), reinstall, re-pair |
| Pairing says the server is unreachable | Wi-Fi, or a wrong Server address | The TV retries on its own; check the address field |
| Pairing keeps getting rate-limited | 5/min/IP shared across the kitchen NAT | Wait; the TV retries. Do not generate more codes |
| "That code is not valid" / already claimed | Expired (10 min) or already used | New code from the dashboard |
| Board is blank but paired | `kot_only` outlet, or an expired plan | Check the service model; a device stops when its outlet's staff do |
| Board shows a login page | Device token not reaching the app | Check that the launch URL used `#kdsToken=`; re-pair |
| Screen sleeps mid-service | Wake lock not honoured in the TWA | §8b — disable the TV's own screensaver/sleep; report it |
| Board gone after a power cut | Autostart blocked | §8a — vendor autostart toggle; fallback is pressing the app icon |
| Two rows in Settings look identical | Both labelled "Kitchen screen" | Match on the short id the TV prints; re-pair with real labels |

---

## 13. What "shipped" looks like

The pilot is done when, on the merchant's own hardware:

- The APK is release-signed with a backed-up keystore, uploaded, and
  `/print-agent/version` returns a `kds` block.
- `assetlinks.json` is served from `app.restrobomb.com` from `client/public/`, so
  a deploy cannot delete it.
- `flags.tvKds` is on for that one outlet and nobody else.
- The TV shows the board **full-screen with no URL bar**, live tickets update
  without a refresh, and DONE / Mark Served advance them.
- It survives a power cut — **or** the kitchen has been told, in words, that
  pressing the app icon is part of opening up.
- It survives a full service without the panel sleeping.
- A D-pad reaches every control and the focus ring reads as deliberate.
- Removing the screen from the dashboard blanks that screen within a minute and
  leaves any other screen alone.

Only then repeat §5 (flag) and §6–7 (install, pair) for the next outlet.
