# Android POS Shell — Implementation Plan

> **For agentic workers:** implement task-by-task. Steps use `- [ ]` for tracking.

**Goal:** A home-screen Android app that runs the RestroBomb POS, loads the cloud dashboard normally,
and moves itself to the shop's offline hub during an internet outage — so staff see no switch at all:
same icon, same app, the screen reloads and says "Local mode".

**Architecture:** A third Gradle module `pos-shell` in `print-agent-android`, alongside `app` (the
print agent) and `tv-kds` (the kitchen board). A plain `WebView`, NOT a Trusted Web Activity: a TWA
requires HTTPS plus Digital Asset Links verification and therefore cannot load `http://192.168.x.x`,
which is the entire point of the hub. The shell probes the hub NATIVELY before swapping its WebView,
so it never navigates blind — the one advantage it has over a plain browser tablet.

**Tech Stack:** Kotlin 2.0 / AGP 8.5 / Gradle 8.7, Min SDK 24 / Target 34, DataStore Preferences,
OkHttp (already used by `tv-kds`). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-09-02-offline-hub-design.md` — §5 (the failover seam), §11 (this
shell), §12 (failure modes).

## Global Constraints

- Plain `WebView`. Never a TWA. Debug-signed builds must be fully functional, because the shell will
  be installed on real tablets before any keystore ceremony. (`tv-kds` genuinely needs release
  signing — Digital Asset Links match the APK fingerprint. This module does not. Do not copy that
  part of `tv-kds/build.gradle.kts`.)
- `applicationId` and `namespace` = `com.restrobomb.posshell`. Deliberately distinct from
  `com.restrobomb.printagent` and `com.restrobomb.kds` so one device can run all three.
- No emoji anywhere in UI. Inline vector drawables or plain text only.
- The shell never invents a URL. Every URL it navigates to is either the configured cloud origin or
  a value the web app itself produced.

### A spec correction, already verified

§11 says "`print-agent-android/app` already carries" a network-security-config permitting cleartext to
private ranges. **It does not.** That file sets `cleartextTrafficPermitted="false"`; it exists to
bundle the ISRG Root X1 certificate for a TLS chain problem. This module needs its own config. Copy
the ISRG trust-anchor block (the cloud calls need it) but permit cleartext — see Task 2.

---

### Task 1: The module exists and builds

**Files:**
- Create: `print-agent-android/pos-shell/build.gradle.kts`
- Create: `print-agent-android/pos-shell/src/main/AndroidManifest.xml`
- Modify: `print-agent-android/settings.gradle.kts` (add `include(":pos-shell")`)

Model `build.gradle.kts` on `tv-kds/build.gradle.kts` but WITHOUT the release-signing requirement
commentary — keep signing config optional so a debug build installs and works. Carry
`buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://app.restrobomb.com\"")`.

- [ ] **Step 1:** Write the module files and register it in `settings.gradle.kts`.
- [ ] **Step 2:** `cd print-agent-android && ./gradlew :pos-shell:assembleDebug` — must succeed.
- [ ] **Step 3:** Commit.

---

### Task 2: Cleartext to the hub, TLS to the cloud

**Files:**
- Create: `print-agent-android/pos-shell/src/main/res/xml/network_security_config.xml`
- Create: `print-agent-android/pos-shell/src/main/res/raw/isrg_root_x1.pem` (copy from `app`)
- Modify: the manifest to reference the config.

Android's network-security-config cannot express CIDR ranges, and the hub's address is discovered at
runtime and differs per shop, so it cannot be enumerated statically. **Ruling:** permit cleartext for
this module and move the restriction into code, where it can be dynamic — Task 5's allow-list is the
real control. Say exactly that in a comment in the XML, so the next reader does not "tighten" it back
into something that cannot work.

Keep the system CAs and the bundled ISRG Root X1 so cloud HTTPS keeps working.

- [ ] **Step 1:** Write the config and wire it in the manifest.
- [ ] **Step 2:** Rebuild. Commit.

---

### Task 3: Server URL configuration that survives reinstall-free setup

**Files:**
- Create: `print-agent-android/pos-shell/src/main/kotlin/com/restrobomb/posshell/ShellStore.kt`
- Create: `.../SetupActivity.kt` + a minimal layout
- Test: `print-agent-android/pos-shell/src/test/kotlin/com/restrobomb/posshell/ShellStoreTest.kt`

Mirror `tv-kds/DeviceStore.kt`'s DataStore pattern. Stores: `serverUrl` (default from BuildConfig),
`hubUrl` (learned at runtime, Task 4), `lastHubFailureAt`.

The setup screen shows the current server URL with an edit field and a Save. That is all it needs for
an outlet on the default origin; it exists for staging and self-hosted outlets.

- [ ] **Step 1:** Write a failing `ShellStoreTest` covering default, override, and persistence.
- [ ] **Step 2:** Run it, confirm it fails.
- [ ] **Step 3:** Implement. **Step 4:** Confirm pass. **Step 5:** Commit.

---

### Task 4: The shell learns the hub address from the page

**Files:**
- Modify: `client/src/services/hubSwitch.js` (expose a single bridge function)
- Create: `.../PosActivity.kt` (the WebView host)
- Test: `client/src/services/__tests__/hubSwitch.test.js` (extend)

The web app already caches the hub address in `localStorage` under `rb_hub_url` (`HUB_URL_KEY`) and
already knows how to build a handoff URL carrying the in-flight cart (`buildHandoffUrl`). The shell
must NOT reimplement either — a second copy of the fragment format would drift silently, exactly as
`tv-kds/BoardUrl.kt`'s own comment warns about its token separator.

**Ruling:** expose ONE function on `window` from `hubSwitch.js`, e.g.
`window.__RB_HUB_HANDOFF__ = () => buildHandoffUrl(<cached hub url>, location.pathname, <pending cart>) || null`
returning `null` when there is no usable hub. The shell calls it via `evaluateJavascript` while the
page is healthy, and stores the result. The web stays the single source of truth for both the address
and the fragment format; the shell only remembers a string.

Guard it: the bridge must return `null` rather than throw when no hub is designated, and must be safe
to call on any page of the dashboard.

- [ ] **Step 1:** Write the failing client test for the bridge (present, returns null with no hub,
      returns a handoff URL with one).
- [ ] **Step 2:** Confirm it fails. **Step 3:** Implement in `hubSwitch.js`. **Step 4:** Confirm pass.
- [ ] **Step 5:** Implement `PosActivity` loading the configured server URL in a WebView with
      JavaScript enabled and DOM storage enabled, polling the bridge every 60s while healthy.
- [ ] **Step 6:** Commit.

---

### Task 5: Failover — probe natively, then swap. Never navigate blind.

**Files:**
- Create: `.../HubProbe.kt`
- Create: `.../UrlPolicy.kt` + `.../UrlPolicyTest.kt`
- Modify: `PosActivity.kt`

`UrlPolicy` is the real cleartext restriction promised in Task 2. It permits: any URL on the
configured cloud origin (https), and http ONLY to an RFC1918 private address
(10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) on the hub port. Everything else is refused. Anchor the
host check properly — a past defect on the web side let `192.168.1.1@evil.com` through an unanchored
regex and into `location.assign`. Parse the host, do not pattern-match the string.

`HubProbe` does a native `GET <hubUrl>/health` with a **3 second** timeout via OkHttp. The shell
swaps its WebView only on a successful probe. This is the shell's whole advantage over a browser
tablet, which must navigate blind.

Behaviour:
- WebView reports the cloud page failed to load (`onReceivedError` for the main frame) → probe the
  stored hub URL → if it answers, load the stored handoff URL and show a persistent "Local mode"
  banner. If it does not answer, show a plain retry screen; do not navigate.
- While in local mode, probe the cloud origin every 30s. On success, return to the cloud origin and
  drop the banner.
- The banner is a text view, not an emoji or an image.

- [ ] **Step 1:** Write failing `UrlPolicyTest` — include the `192.168.1.1@evil.com` case, an
      `http://` public address, and a valid private-range hub URL.
- [ ] **Step 2:** Confirm it fails. **Step 3:** Implement `UrlPolicy` and `HubProbe`.
- [ ] **Step 4:** Confirm pass. **Step 5:** Wire into `PosActivity`. **Step 6:** Commit.

---

### Task 6: Boot receiver and update check

**Files:**
- Create: `.../BootCompletedReceiver.kt` (model on `tv-kds`'s)
- Create: `.../UpdateChecker.kt` (model on `tv-kds`'s; polls `GET /print-agent/version`)

A counter tablet that reboots must come back to the POS without anyone finding an icon.

- [ ] **Step 1:** Implement both, modelled on the `tv-kds` equivalents.
- [ ] **Step 2:** `./gradlew :pos-shell:assembleDebug :pos-shell:testDebugUnitTest` green. Commit.

---

## Self-review

- Spec §11 coverage: WebView not TWA (Task 1), cleartext config (Task 2), reuses tv-kds boot receiver
  and UpdateChecker (Task 6), "Local mode" (Task 5), native probe before swap (Task 5, spec §5 line
  170). Pairing is deliberately NOT ported: the POS authenticates by staff login on the web page, so
  a device token would add a credential with nothing to spend it on.
- The one cross-repo coupling (Task 4's bridge) is deliberately a single function in the web app
  rather than a format duplicated in Kotlin, because a silent format drift is the failure mode
  `BoardUrl.kt` already documents.
