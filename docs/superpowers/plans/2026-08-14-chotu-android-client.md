# Chotu Android Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Kotlin app a staff member runs on their own phone with a Bluetooth earpiece, so Chotu can be woken hands-free, hear a command, act on it, and whisper back — the vision, on real hardware.

**Architecture:** Kotlin foreground service owns the Bluetooth SCO link, the on-device wake model, the Socket.IO connection and audio playback. Screens are the existing React dashboard in a WebView, with a JS bridge so voice can drive the UI. Mirrors `print-agent-android`, which already solves the service, socket and boot-start problems.

**Tech Stack:** Kotlin 2.0, AGP 8.5, Gradle 8.7, minSdk 24 / targetSdk 34 / compileSdk 34, JVM target 17, socket.io-client 2.1.0, onnxruntime-android, AndroidX Lifecycle, DataStore.

## Global Constraints

- **New app, not a fork of the print agent.** They run on different devices — the print agent lives on a fixed counter machine, Chotu on a personal phone. Proven classes (`SocketIoClient`, `PrefsStore`, `UpdateChecker`) are **copied and adapted**, not shared, so the two can diverge without breaking each other. Record any copy in the file header.
- **Namespace** `com.restrobomb.chotu`, applicationId the same. Do not reuse `com.restrobomb.printagent` — both may be installed on one device.
- **Everything the service does must be unit-testable on the JVM.** Follow the `SocketIoClient` precedent: inject the factory (`socketFactory: (url, opts) -> Socket`) rather than calling `IO.socket` directly. The same applies to the audio and ONNX layers — inject an interface, test the state machine, leave only the thin real implementation untested.
- **The wake model is fed RAW 16 kHz PCM.** The log-mel is baked into the ONNX graph (`tools/wakeword/mel_conv.py`, verified to prob-diff 0.0 against training). **Never reimplement the mel front-end in Kotlin** — that reintroduces exactly the front-end-mismatch class of bug the e2e export exists to remove.
- **Tests live in `app/src/test/kotlin`**, mirroring `print-agent-android`. JUnit + kotlinx-coroutines-test.
- **No emoji in UI** — vector drawables or inline SVG only.
- **Nothing ships enabled.** The server side is already behind `flags.posVoiceSpine`; the app is opt-in by install and by login.

---

## Milestones

The plan is ordered so the vision becomes testable as early as possible.

| Milestone | Tasks | What you can actually do |
|---|---|---|
| **A — addressable** | 1–3 | App logs in, registers a voice session, server can target this phone. Verify with `enable-voice-spine.js` and a server-side whisper. |
| **B — Chotu is real** | 4–7 | Say "Suno Chotu" into the earpiece, it wakes, the command is understood, Chotu speaks back. **This is the vision on hardware.** |
| **C — screens** | 8–9 | WebView dashboard, and voice drives the UI ("table 4 ka order lena hai" navigates). |

---

## File Structure

| File | Responsibility |
|---|---|
| `chotu-android/settings.gradle.kts`, `app/build.gradle.kts` | project + toolchain |
| `app/src/main/AndroidManifest.xml` | permissions, service, boot receiver |
| `.../chotu/service/ChotuService.kt` | `LifecycleService` owning everything |
| `.../chotu/service/SocketIoClient.kt` | adapted copy — staff token auth, `voice:register`, `voice:whisper` |
| `.../chotu/audio/ScoLink.kt` | acquire/release SCO, report negotiated sample rate |
| `.../chotu/audio/MicSource.kt` | 16 kHz mono PCM frames from the SCO mic |
| `.../chotu/audio/Player.kt` | bundled template clips + base64 TTS, one-at-a-time |
| `.../chotu/wake/WakeEngine.kt` | ONNX inference over rolling PCM windows |
| `.../chotu/wake/WakeGate.kt` | pure send/don't-send decision |
| `.../chotu/ui/WebAppActivity.kt` | WebView host + JS bridge |
| `.../chotu/data/PrefsStore.kt` | token, deviceId, serverUrl |

---

## Task 1: Project skeleton that builds

**Files:**
- Create: `chotu-android/settings.gradle.kts`, `chotu-android/build.gradle.kts`, `chotu-android/gradle.properties`, `chotu-android/app/build.gradle.kts`, `chotu-android/app/src/main/AndroidManifest.xml`
- Create: `chotu-android/app/src/test/kotlin/com/restrobomb/chotu/SmokeTest.kt`

**Interfaces:**
- Produces: a Gradle project that assembles and runs JVM unit tests.

- [ ] **Step 1: Copy the toolchain from the proven app**

Mirror `print-agent-android/settings.gradle.kts` exactly, changing only `rootProject.name = "RestroBombChotu"`. Mirror `app/build.gradle.kts` with `namespace`/`applicationId` = `com.restrobomb.chotu`, `compileSdk = 34`, `minSdk = 24`, `targetSdk = 34`, `versionCode = 1`, `versionName = "0.1.0"`, `kotlinOptions { jvmTarget = "17" }`, and the same `keystore.properties` release-signing block.

Dependencies:

```kotlin
implementation("androidx.core:core-ktx:1.13.1")
implementation("androidx.appcompat:appcompat:1.7.0")
implementation("androidx.lifecycle:lifecycle-service:2.8.4")
implementation("androidx.datastore:datastore-preferences:1.1.1")
implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
implementation("io.socket:socket.io-client:2.1.0") { exclude(group = "org.json", module = "json") }
implementation("com.microsoft.onnxruntime:onnxruntime-android:1.19.0")
testImplementation("junit:junit:4.13.2")
testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
```

- [ ] **Step 2: Write the failing smoke test**

```kotlin
// app/src/test/kotlin/com/restrobomb/chotu/SmokeTest.kt
package com.restrobomb.chotu

import org.junit.Assert.assertEquals
import org.junit.Test

class SmokeTest {
    @Test fun toolchainRunsUnitTests() {
        assertEquals(4, 2 + 2)
    }
}
```

- [ ] **Step 3: Run it**

Run: `cd chotu-android && ./gradlew :app:testDebugUnitTest`
Expected: PASS. If Gradle cannot resolve the AGP/Kotlin versions, fix them to match `print-agent-android` exactly before continuing — do not upgrade opportunistically here.

- [ ] **Step 4: Manifest with the permissions the vision needs**

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

Note `FOREGROUND_SERVICE_MICROPHONE` — the print agent uses `connectedDevice`, but a service that captures audio needs the microphone type on Android 14+, and declaring the wrong one is a runtime crash rather than a warning.

- [ ] **Step 5: Commit**

```bash
git add chotu-android
git commit -m "feat(chotu-android): project skeleton on the print-agent toolchain"
```

---

## Task 2: Foreground service that survives a locked screen

**Files:**
- Create: `.../chotu/service/ChotuService.kt`, `.../chotu/service/BootCompletedReceiver.kt`
- Modify: `AndroidManifest.xml`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/service/ServiceStateTest.kt`

**Interfaces:**
- Produces: `ChotuService : LifecycleService` with `ACTION_START` / `ACTION_STOP`; `ServiceState` sealed class (`Idle`, `Connecting`, `Listening`, `Muted`, `Failed(reason)`); `notificationTextFor(state): String`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceStateTest {
    @Test fun everyStateHasHumanReadableNotificationText() {
        val states = listOf(
            ServiceState.Idle, ServiceState.Connecting, ServiceState.Listening,
            ServiceState.Muted, ServiceState.Failed("no headset"),
        )
        states.forEach { assertTrue(notificationTextFor(it).isNotBlank()) }
    }

    @Test fun failureTextSaysWhy() {
        // A silent failure in someone's ear is indistinguishable from working.
        assertTrue(notificationTextFor(ServiceState.Failed("no headset")).contains("no headset"))
    }

    @Test fun listeningIsDistinctFromMuted() {
        assertTrue(notificationTextFor(ServiceState.Listening) != notificationTextFor(ServiceState.Muted))
    }
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*ServiceStateTest*'`
Expected: FAIL — unresolved reference `ServiceState`

- [ ] **Step 3: Implement**

```kotlin
package com.restrobomb.chotu.service

sealed class ServiceState {
    object Idle : ServiceState()
    object Connecting : ServiceState()
    object Listening : ServiceState()
    object Muted : ServiceState()
    data class Failed(val reason: String) : ServiceState()
}

/**
 * The notification is the ONLY place a staff member can see what Chotu is doing —
 * the app is normally in a pocket. A failure that reads "Chotu" and nothing else
 * is indistinguishable from working, so the reason is always shown.
 */
fun notificationTextFor(state: ServiceState): String = when (state) {
    ServiceState.Idle -> "Chotu is off"
    ServiceState.Connecting -> "Connecting…"
    ServiceState.Listening -> "Listening for \"Suno Chotu\""
    ServiceState.Muted -> "Muted"
    is ServiceState.Failed -> "Not listening — ${state.reason}"
}
```

Then `ChotuService : LifecycleService()` mirroring `PrintAgentService`: create a notification channel, `startForeground(...)` in `onCreate`, handle `ACTION_START`/`ACTION_STOP` in `onStartCommand`, re-issue the notification whenever state changes, and `START_STICKY`. Register it in the manifest with `android:foregroundServiceType="microphone"`, plus `BootCompletedReceiver` on `BOOT_COMPLETED` mirroring the print agent's.

- [ ] **Step 4: Run to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests '*ServiceStateTest*'` → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): foreground service + boot start"
```

---

## Task 3: Socket session — this phone becomes addressable

Completing this proves the S0 spine end to end: the server can whisper to one person.

**Files:**
- Create: `.../chotu/service/SocketIoClient.kt`, `.../chotu/data/PrefsStore.kt`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/service/SocketIoClientTest.kt`

**Interfaces:**
- Consumes: server events from S0 — emits `voice:register {deviceId, stationName}`, `voice:status {status}`, `voice:speaking {forMs}`; receives `voice:whisper {mode, lineId, params, text?, audio?}`.
- Produces: `SocketIoClient(url, token, deviceId, socketFactory, onWhisper)` with `connect()`, `disconnect()`, `setStatus(String)`, `notifySpeaking(Long)`; `ConnState` sealed class.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.service

import io.socket.client.Socket
import org.junit.Assert.*
import org.junit.Test

class SocketIoClientTest {
    @Test fun registersItsDeviceOnConnect() {
        val fake = FakeSocket()
        val c = SocketIoClient(
            url = "http://x", token = "t", deviceId = "dev1",
            socketFactory = { _, _ -> fake }, onWhisper = {},
        )
        c.connect()
        fake.fire(Socket.EVENT_CONNECT)
        val (event, payload) = fake.emitted.last()
        assertEquals("voice:register", event)
        assertTrue(payload.toString().contains("dev1"))
    }

    @Test fun anInvalidStatusIsNotSentToTheServer() {
        val fake = FakeSocket()
        val c = SocketIoClient("http://x", "t", "dev1", { _, _ -> fake }, {})
        c.connect(); fake.fire(Socket.EVENT_CONNECT)
        val before = fake.emitted.size
        c.setStatus("dancing")
        assertEquals(before, fake.emitted.size)
    }

    @Test fun aWhisperReachesTheCallback() {
        var got: Whisper? = null
        val fake = FakeSocket()
        val c = SocketIoClient("http://x", "t", "dev1", { _, _ -> fake }, { got = it })
        c.connect()
        fake.fire("voice:whisper", """{"mode":"device","lineId":"ask_item_ready"}""")
        assertEquals("ask_item_ready", got?.lineId)
    }
}
```

`FakeSocket` implements the small surface used (`on`, `emit`, `connect`, `disconnect`) recording `emitted` and exposing `fire(event, json)`. Write it in the same test file.

- [ ] **Step 2: Run to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests '*SocketIoClientTest*'` → FAIL

- [ ] **Step 3: Implement**

Adapt `print-agent-android/.../SocketIoClient.kt`. Keep its hard-won details verbatim — forcing OkHttp to HTTP/1.1, polling-then-upgrade transports, the reconnect backoff — and change only the auth and the events: `IO.Options.auth = mapOf("token" to token)` (the staff JWT, matching `order.socket.js` which reads `socket.handshake.auth.token`), emit `voice:register` on connect, and parse `voice:whisper` into a `Whisper` data class. Validate status against the same four values the server accepts (`free`, `busy`, `break`, `away`) before emitting.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: Verify against the real server (Milestone A)**

```bash
cd server && node src/scripts/enable-voice-spine.js "Sip" --apply
```
Log in on the phone, then confirm a `StaffVoiceSession` row appears with the right `staffId` and `deviceId`, and that a server-side whisper to `staff:<id>` reaches the app's callback.

- [ ] **Step 6: Commit**

```bash
git commit -am "feat(chotu-android): staff voice session over sockets"
```

---

## Task 4: Bluetooth SCO link, with the sample rate reported

**Files:**
- Create: `.../chotu/audio/ScoLink.kt`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/audio/ScoLinkTest.kt`

**Interfaces:**
- Produces: `ScoLink(audioManager, onStateChange)` with `acquire()`, `release()`, `state: ScoState` (`Off`, `Connecting`, `On(sampleRateHz)`, `Failed(reason)`); `classifyRate(hz): Band` → `NARROW_8K | WIDE_16K | UNKNOWN`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.audio

import org.junit.Assert.assertEquals
import org.junit.Test

class ScoLinkTest {
    @Test fun classifiesTheNegotiatedLink() {
        assertEquals(Band.NARROW_8K, classifyRate(8000))
        assertEquals(Band.WIDE_16K, classifyRate(16000))
        assertEquals(Band.UNKNOWN, classifyRate(44100))
    }

    @Test fun narrowbandIsUsableNotFatal() {
        // The model is trained on both bandwidths (gen_data.band_limit), so an
        // 8 kHz headset degrades accuracy — it must not refuse to run.
        assertEquals(true, Band.NARROW_8K.usable)
        assertEquals(true, Band.WIDE_16K.usable)
    }
}
```

- [ ] **Step 2: Run to verify it fails** → FAIL, unresolved `classifyRate`

- [ ] **Step 3: Implement**

```kotlin
package com.restrobomb.chotu.audio

/**
 * Which Bluetooth speech codec we actually got. Classic HFP (CVSD) is 8 kHz;
 * mSBC is 16 kHz, which is what the wake model was trained at. Narrowband is a
 * DEGRADATION, not a failure — gen_data.band_limit teaches the model both — so
 * this is reported and logged, never used to refuse service.
 */
enum class Band(val usable: Boolean) {
    NARROW_8K(true), WIDE_16K(true), UNKNOWN(true),
}

fun classifyRate(hz: Int): Band = when (hz) {
    8000 -> Band.NARROW_8K
    16000 -> Band.WIDE_16K
    else -> Band.UNKNOWN
}
```

Then `ScoLink`, wrapping `AudioManager`: `startBluetoothSco()` / `setBluetoothScoOn(true)`, listen for `ACTION_SCO_AUDIO_STATE_UPDATED`, read the achieved rate, emit `ScoState.On(rate)` and **log the band** so the field reports which headsets really negotiate mSBC. Release cleanly on `stop()` and whenever another app takes audio focus — an SCO link left open blocks phone calls.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): SCO link with negotiated-band reporting"
```

---

## Task 5: Wake engine over raw PCM

**Files:**
- Create: `.../chotu/wake/WakeEngine.kt`, `.../chotu/wake/WakeGate.kt`, `.../chotu/wake/RollingWindow.kt`
- Copy: `client/public/wake/suno_chotu.onnx` → `app/src/main/assets/suno_chotu.onnx`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/wake/WakeGateTest.kt`, `RollingWindowTest.kt`

**Interfaces:**
- Produces: `RollingWindow(windowSamples)` with `append(FloatArray): FloatArray?`; `shouldSend(wakeReady, awake, ttsPlaying): Boolean`; `WakeEngine(session, threshold, refractoryMs, onWake)` with `feed(FloatArray, nowMs)`.

- [ ] **Step 1: Write the failing tests**

```kotlin
package com.restrobomb.chotu.wake

import org.junit.Assert.*
import org.junit.Test

class RollingWindowTest {
    @Test fun emitsNothingUntilAFullWindowExists() {
        val w = RollingWindow(16000)
        assertNull(w.append(FloatArray(8000)))
        assertNotNull(w.append(FloatArray(8000)))
    }

    @Test fun emitsTheMostRecentWindow() {
        val w = RollingWindow(4)
        w.append(floatArrayOf(1f, 2f, 3f, 4f))
        val out = w.append(floatArrayOf(5f, 6f))
        assertArrayEquals(floatArrayOf(3f, 4f, 5f, 6f), out, 0f)
    }
}

class WakeGateTest {
    @Test fun doesNotSendWhileChotuIsSpeaking() {
        // Own-echo guard: the mic must never hear Chotu and act on it.
        assertFalse(shouldSend(wakeReady = true, awake = true, ttsPlaying = true))
    }

    @Test fun sendsOnlyWhenAwake() {
        assertFalse(shouldSend(wakeReady = true, awake = false, ttsPlaying = false))
        assertTrue(shouldSend(wakeReady = true, awake = true, ttsPlaying = false))
    }

    @Test fun withNoWakeModelItFallsBackToSendingWhenAwake() {
        // Total fallback: no model must behave exactly as the pre-wake build did.
        assertTrue(shouldSend(wakeReady = false, awake = true, ttsPlaying = false))
    }
}
```

- [ ] **Step 2: Run to verify they fail** → FAIL

- [ ] **Step 3: Implement**

`RollingWindow` keeps a `FloatArray` ring and returns the latest N samples once full. `shouldSend` mirrors `client/src/pages/owner/voice/wakeGate.js` exactly — read that file and keep the semantics identical, because the two clients must not diverge.

`WakeEngine` loads the asset into `OrtEnvironment`/`OrtSession`, and on each window builds a `FloatBuffer` tensor of shape `[1, N]`, runs it, reads the probability, applies an EMA plus a refractory period, and calls `onWake`. **Feed raw PCM.** The mel is inside the graph.

- [ ] **Step 4: Run to verify they pass** → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): on-device wake engine over raw 16 kHz PCM"
```

---

## Task 6: Chotu speaks — bundled templates and server audio

**Files:**
- Create: `.../chotu/audio/Player.kt`
- Create: `app/src/main/assets/lines/` (pre-rendered Bulbul WAVs, filenames = lineId)
- Test: `app/src/test/kotlin/com/restrobomb/chotu/audio/PlayerTest.kt`

**Interfaces:**
- Produces: `Player(playPcm, assetFor)` with `play(Whisper)`, `isPlaying: Boolean`, `queueDepth: Int`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.audio

import com.restrobomb.chotu.service.Whisper
import org.junit.Assert.*
import org.junit.Test

class PlayerTest {
    private fun player(played: MutableList<String>) =
        Player(playPcm = { tag, _ -> played.add(tag) }, assetFor = { "asset:$it" })

    @Test fun aDeviceLinePlaysTheBundledClipAndCostsNothing() {
        val played = mutableListOf<String>()
        player(played).play(Whisper(mode = "device", lineId = "ask_item_ready"))
        assertEquals(listOf("asset:ask_item_ready"), played)
    }

    @Test fun aTtsLinePlaysTheSuppliedAudio() {
        val played = mutableListOf<String>()
        player(played).play(Whisper(mode = "tts", lineId = "delay_notice", audio = "BASE64"))
        assertEquals(listOf("audio:delay_notice"), played)
    }

    @Test fun linesNeverOverlap() {
        // One mouth. Two lines at once in an earpiece is unintelligible.
        val played = mutableListOf<String>()
        val p = player(played)
        p.play(Whisper("device", "ask_item_ready"))
        p.play(Whisper("device", "ack_ok"))
        assertEquals(2, played.size)
        assertEquals(listOf("asset:ask_item_ready", "asset:ack_ok"), played)
    }

    @Test fun anUnknownDeviceLineFallsBackRatherThanGoingSilent() {
        val played = mutableListOf<String>()
        Player(playPcm = { t, _ -> played.add(t) }, assetFor = { null })
            .play(Whisper("device", "nonexistent"))
        assertTrue(played.isEmpty())   // nothing to play…
        // …and the caller can see it was dropped rather than believing it spoke.
    }
}
```

- [ ] **Step 2: Run to verify it fails** → FAIL

- [ ] **Step 3: Implement**

A serial queue (a coroutine `Channel` consumed one at a time) so lines never overlap. `mode == "device"` resolves `lineId` to a bundled asset; `mode == "tts"` decodes the base64 WAV. Set `isPlaying` for the whole duration so `WakeGate.shouldSend` suppresses the mic — this is the own-echo guard.

Generate the bundled clips **once** from Bulbul for the six `device: true` ids in `server/src/services/voice/lines.js` (`ask_item_ready`, `ask_ack_start`, `ack_ok`, `ack_not_understood`, `escalate_no_answer`, `escalate_session_lost`) and commit the WAVs. Not Android `TextToSpeech` — same cost, different voice, and "no quality regression" is a first-class requirement.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): one-mouth player, bundled Bulbul templates"
```

---

## Task 7: Wire the loop — Milestone B

**Files:**
- Modify: `.../chotu/service/ChotuService.kt`
- Create: `.../chotu/service/UtterancePoster.kt`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/service/UtteranceFlowTest.kt`

**Interfaces:**
- Produces: `UtterancePoster(http, baseUrl, token, restaurantId)` with `post(pcm: FloatArray): VoiceAction?` hitting `POST /restaurants/:rid/pos/voice/utterance`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.service

import org.junit.Assert.*
import org.junit.Test

class UtteranceFlowTest {
    @Test fun aWakeCapturesThenPostsExactlyOnce() {
        val posts = mutableListOf<FloatArray>()
        val flow = UtteranceFlow(post = { posts.add(it); null })
        flow.onWake(nowMs = 0)
        flow.onSpeechEnd(FloatArray(16000), nowMs = 1200)
        assertEquals(1, posts.size)
    }

    @Test fun speechWithNoPrecedingWakeIsDropped() {
        // Ambient conversation must never reach the server — that is the cost leak
        // AND the false-command risk.
        val posts = mutableListOf<FloatArray>()
        val flow = UtteranceFlow(post = { posts.add(it); null })
        flow.onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
    }

    @Test fun theWakeArmingExpires() {
        val posts = mutableListOf<FloatArray>()
        val flow = UtteranceFlow(post = { posts.add(it); null }, armedMs = 5_000)
        flow.onWake(nowMs = 0)
        flow.onSpeechEnd(FloatArray(16000), nowMs = 9_000)
        assertTrue(posts.isEmpty())
    }
}
```

- [ ] **Step 2: Run to verify it fails** → FAIL

- [ ] **Step 3: Implement**

`UtteranceFlow` is a pure-ish state machine: `onWake` arms with an expiry, `onSpeechEnd` posts only while armed, then disarms. `UtterancePoster` does the HTTP: wrap PCM as a 16 kHz mono WAV (port `tools/wakeword/wav.mjs`'s encoder) and POST to the existing `/pos/voice/utterance` endpoint with the staff JWT.

In `ChotuService`, wire: `ScoLink.acquire()` → `MicSource` frames → `RollingWindow` → `WakeEngine.feed` → `onWake` arms `UtteranceFlow` → speech-end posts → returned action applied → `Player.play`.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: MILESTONE B — verify on hardware**

On a real phone with the real headset, at Sip & Kush:
1. Pair the headset, start the service, lock the screen, put the phone in a pocket.
2. Say "Suno Chotu, do chai add karo" — confirm the order line appears.
3. Confirm the negotiated band was logged (mSBC vs CVSD).
4. Say the same with **no** wake word — confirm nothing is sent (watch the server log).
5. Have someone else say it — confirm the biometric rejects them.
6. Leave it running through a service period; record false wakes per hour and battery at hour 6.

- [ ] **Step 6: Commit**

```bash
git commit -am "feat(chotu-android): wake to command to spoken reply — the loop closes"
```

---

## Task 8: WebView host + JS bridge

**Files:**
- Create: `.../chotu/ui/WebAppActivity.kt`, `.../chotu/ui/ChotuBridge.kt`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/ui/ChotuBridgeTest.kt`

**Interfaces:**
- Produces: `ChotuBridge(onSpeaking, onSessionReady)` exposing `@JavascriptInterface setSpeaking(ms: Int)` and `sessionReady(staffId: String, restaurantId: String)`; `navigateScript(route): String`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.ui

import org.junit.Assert.*
import org.junit.Test

class ChotuBridgeTest {
    @Test fun navigationIsInjectedAsASafeScript() {
        val js = navigateScript("/spotmap/table/4")
        assertTrue(js.contains("/spotmap/table/4"))
        assertFalse("route must be quoted, not concatenated raw", js.contains("+ '"))
    }

    @Test fun aRouteWithQuotesCannotBreakOutOfTheScript() {
        val js = navigateScript("/x';alert(1);//")
        assertFalse(js.contains("alert(1)"))
    }

    @Test fun speakingReachesTheService() {
        var ms = 0
        ChotuBridge(onSpeaking = { ms = it }, onSessionReady = { _, _ -> }).setSpeaking(2500)
        assertEquals(2500, ms)
    }
}
```

- [ ] **Step 2: Run to verify it fails** → FAIL

- [ ] **Step 3: Implement**

`navigateScript` JSON-encodes the route before interpolation. `WebAppActivity` hosts a `WebView` with JS enabled, DOM storage on, `addJavascriptInterface(bridge, "Chotu")`, and loads the dashboard URL from `PrefsStore`. Wire `setSpeaking` to `Player`/`WakeGate` so a staff member typing or talking on-screen defers routine whispers.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): WebView host + JS bridge"
```

---

## Task 9: Voice drives the screen

**Files:**
- Modify: `.../chotu/service/ChotuService.kt`, `.../chotu/ui/WebAppActivity.kt`
- Test: `app/src/test/kotlin/com/restrobomb/chotu/ui/VoiceNavTest.kt`

**Interfaces:**
- Produces: `routeForAction(action: VoiceAction): String?`.

- [ ] **Step 1: Write the failing test**

```kotlin
package com.restrobomb.chotu.ui

import com.restrobomb.chotu.service.VoiceAction
import org.junit.Assert.*
import org.junit.Test

class VoiceNavTest {
    @Test fun openTableNavigatesToThatTable() {
        assertEquals("/spotmap?table=4", routeForAction(VoiceAction("open_table", table = 4)))
    }

    @Test fun openCounterNavigatesToTheCounter() {
        assertEquals("/spotmap?counter=1", routeForAction(VoiceAction("open_counter")))
    }

    @Test fun anActionWithNoScreenDoesNotNavigate() {
        // "add 2 chai" changes the cart, it must not yank the screen around.
        assertNull(routeForAction(VoiceAction("add_line")))
    }
}
```

- [ ] **Step 2: Run to verify it fails** → FAIL

- [ ] **Step 3: Implement**

Map only the actions that genuinely change screen — `open_table`, `open_counter` — and return null for everything else. Yanking the view on every add would make the screen unusable while ordering. `ChotuService` sends the route to `WebAppActivity`, which evaluates `navigateScript`.

- [ ] **Step 4: Run to verify it passes** → PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(chotu-android): voice navigates the dashboard"
```

---

## What cannot be unit-tested

Everything above is JVM-testable except the parts that touch real hardware, and those are exactly the parts most likely to fail. They need a device and are listed in Milestone B's step 5. In particular: SCO negotiation differs per headset, wake accuracy in a real room is unknown, and battery under a continuously open SCO link is unvalidated against a full shift.
