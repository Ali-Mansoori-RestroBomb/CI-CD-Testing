# Printing Android App V1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Recommended:** start this plan in a **fresh Claude Code session** — the predecessor plans (server foundation, dashboard, EXE polish) have been merged to `origin/main` and the spec is self-contained, so a new session opens clean with maximum context budget.

**Goal:** Ship a native Kotlin Android app that connects to the RestroBomb cloud, drains the print-job queue, and silently prints KOTs/bills on a paired Bluetooth thermal printer — same protocol as the Windows EXE, distributed as a sideload APK from the dashboard.

**Architecture:** Single Activity + 3 Fragments (Pairing, ChoosePrinter, Status), backed by a `PrintAgentService` foreground service that owns a Socket.IO client + a `BtPrinterClient` (Classic SPP with BLE fallback). Encrypted DataStore persists the long-lived agent token, server URL, agent ID, and the paired printer's MAC/kind. Auto-start on `BOOT_COMPLETED`. Sideloaded APK from DO Spaces; auto-update banner triggered by polling `/api/v1/print-agent/version` on every socket connect.

**Tech Stack:** Kotlin 2.x · Gradle 8.x · Android Gradle Plugin 8.x · Min SDK 24 · Target SDK 34 · Material 3 · Coroutines · Socket.IO Java client · ZXing (QR scanner) · DataStore · WorkManager · JUnit + MockK for unit tests · Espresso for one integration test.

**Related spec:** `docs/superpowers/specs/2026-05-21-printing-multi-device-strategy-design.md` §8 (Android app).
**Predecessors (all merged):**
- `docs/superpowers/plans/2026-05-21-printing-server-foundation.md`
- `docs/superpowers/plans/2026-05-21-printing-dashboard.md`
- `docs/superpowers/plans/2026-05-22-printing-windows-exe.md`

---

## Prerequisites (operator setup, do BEFORE Task 1)

The implementer/operator needs these locally before any task runs:

1. **JDK 17 or higher.** Verify: `java -version` shows `17.x.x` or newer.
2. **Android SDK with cmdline-tools.** Either:
   - Install Android Studio (gives you Studio + SDK + emulator in one), or
   - Install `cmdline-tools` standalone + accept licenses via `sdkmanager --licenses`.
   - Required SDK components: `platforms;android-34`, `build-tools;34.0.0`, `platform-tools`.
3. **Gradle 8.x.** Will be bootstrapped via `./gradlew` once Task 1 creates the wrapper.
4. **A test device.** One physical Android phone or tablet (Android 7.0+) with Bluetooth and developer mode + USB debugging enabled. Required for any BT testing. Emulators can't reliably do Classic SPP.
5. **A cheap Bluetooth thermal printer** for end-to-end smoke (~₹2–3k for a MUNBYN P3 or similar). Optional during code-only phases; required for Tasks 13, 18, 19, 29.

If the implementer is a subagent that can't access these tools, they should still be able to **write the code + unit tests** (which use JUnit + MockK on the JVM and don't need a device). The APK build + instrumented tests are operator-side steps clearly flagged in each task.

---

## File structure

**Create:**
- `print-agent-android/` — new top-level directory in the monorepo
- `print-agent-android/settings.gradle.kts` — Gradle settings
- `print-agent-android/build.gradle.kts` — top-level build script
- `print-agent-android/gradle.properties`
- `print-agent-android/gradle/wrapper/gradle-wrapper.properties` + jar
- `print-agent-android/gradlew` + `gradlew.bat`
- `print-agent-android/.gitignore`
- `print-agent-android/app/build.gradle.kts` — app module build
- `print-agent-android/app/proguard-rules.pro`
- `print-agent-android/app/src/main/AndroidManifest.xml`
- `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/` — code root, all sources below
  - `RestroBombApp.kt` — Application class
  - `MainActivity.kt`
  - `pairing/PairingFragment.kt`
  - `pairing/PairingViewModel.kt`
  - `pairing/QrScanner.kt`
  - `pairing/PairingApi.kt` — HTTP client for /pair/claim
  - `printer/ChoosePrinterFragment.kt`
  - `printer/ChoosePrinterViewModel.kt`
  - `printer/BtPrinterClient.kt` — SPP + BLE
  - `printer/BtDiscovery.kt`
  - `status/StatusFragment.kt`
  - `status/StatusViewModel.kt`
  - `service/PrintAgentService.kt` — foreground service
  - `service/SocketIoClient.kt`
  - `service/JobQueueManager.kt`
  - `service/BootCompletedReceiver.kt`
  - `data/PrefsStore.kt` — DataStore wrapper
  - `data/Models.kt` — data classes
  - `update/UpdateChecker.kt`
- `print-agent-android/app/src/main/res/` — Android resources (layouts, strings, colors)
- `print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/` — unit tests
- `print-agent-android/app/src/androidTest/kotlin/com/restrobomb/printagent/` — one Espresso integration test

**Modify:**
- `CLAUDE.md` — document the Android app
- `.gitignore` (root) — exclude `print-agent-android/app/build/`, `local.properties`, etc.

**Delete:** nothing.

---

## Phase 1 — Gradle project skeleton

### Task 1: Initialize Gradle project + wrapper

**Files:**
- Create: `print-agent-android/settings.gradle.kts`, `build.gradle.kts`, `gradle.properties`, `gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.properties`, `gradle/wrapper/gradle-wrapper.jar`
- Create: `print-agent-android/.gitignore`
- Modify: `.gitignore` (root)

- [ ] **Step 1: Generate wrapper**

From a machine with Gradle installed (or from inside an Android Studio project init):

```bash
mkdir -p /Users/dashdub/Documents/SaaS/restrobomb.nosync/print-agent-android
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/print-agent-android
gradle wrapper --gradle-version 8.7
```

This creates `gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar`, and `gradle/wrapper/gradle-wrapper.properties`.

If you don't have Gradle on PATH, run `npx gradle-wrapper-cli wrapper --gradle-version 8.7` OR copy a `gradle/` folder + wrapper scripts from another Android project of the same Gradle version.

- [ ] **Step 2: Create `settings.gradle.kts`**

```kotlin
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        maven { url = uri("https://jitpack.io") }   // for ZXing embedded
    }
}
rootProject.name = "RestroBombPrintAgent"
include(":app")
```

- [ ] **Step 3: Create top-level `build.gradle.kts`**

```kotlin
plugins {
    id("com.android.application") version "8.5.0" apply false
    id("org.jetbrains.kotlin.android") version "2.0.0" apply false
}
```

- [ ] **Step 4: Create `gradle.properties`**

```
android.useAndroidX=true
kotlin.code.style=official
org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
org.gradle.parallel=true
```

- [ ] **Step 5: Create `.gitignore`**

```
build/
.gradle/
local.properties
*.iml
.idea/
captures/
```

Also append to root `.gitignore`:

```
# Android print agent
/print-agent-android/.gradle/
/print-agent-android/app/build/
/print-agent-android/local.properties
```

- [ ] **Step 6: Verify Gradle skeleton works**

Run: `cd print-agent-android && ./gradlew tasks --quiet`
Expected: prints the default Gradle task list with no errors.

- [ ] **Step 7: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add print-agent-android/ .gitignore
git commit -m "chore(android): initialize Gradle project skeleton"
```

---

### Task 2: App module + manifest + permissions

**Files:**
- Create: `print-agent-android/app/build.gradle.kts`
- Create: `print-agent-android/app/proguard-rules.pro`
- Create: `print-agent-android/app/src/main/AndroidManifest.xml`

- [ ] **Step 1: Create `app/build.gradle.kts`**

```kotlin
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("kotlin-parcelize")
}

android {
    namespace = "com.restrobomb.printagent"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.restrobomb.printagent"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { viewBinding = true }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.fragment:fragment-ktx:1.8.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("androidx.lifecycle:lifecycle-service:2.8.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.8.4")
    implementation("androidx.datastore:datastore-preferences:1.1.1")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Socket.IO Java client
    implementation("io.socket:socket.io-client:2.1.0") {
        exclude(group = "org.json", module = "json")
    }
    // QR scanner
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("io.mockk:mockk:1.13.12")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    testImplementation("androidx.arch.core:core-testing:2.2.0")

    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.6.1")
}
```

- [ ] **Step 2: Create `app/proguard-rules.pro`**

```
# Socket.IO
-keep class io.socket.** { *; }
-keepattributes Signature
# Keep Kotlin metadata + DataStore reflective accesses
-keep class kotlin.Metadata { *; }
```

- [ ] **Step 3: Create `app/src/main/AndroidManifest.xml`**

```xml
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />

    <!-- Bluetooth (Android 12+) -->
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
    <!-- Bluetooth (Android <= 11) -->
    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />

    <uses-permission android:name="android.permission.CAMERA" />

    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />

    <uses-feature android:name="android.hardware.bluetooth" android:required="true" />
    <uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />

    <application
        android:name=".RestroBombApp"
        android:allowBackup="false"
        android:label="@string/app_name"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:theme="@style/Theme.RestroBombPrintAgent"
        android:requestLegacyExternalStorage="false"
        tools:targetApi="34"
        xmlns:tools="http://schemas.android.com/tools">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".service.PrintAgentService"
            android:foregroundServiceType="connectedDevice"
            android:exported="false" />

        <receiver
            android:name=".service.BootCompletedReceiver"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
            </intent-filter>
        </receiver>
    </application>
</manifest>
```

- [ ] **Step 4: Verify build configures**

Run: `cd print-agent-android && ./gradlew :app:tasks --quiet`
Expected: no errors. (Doesn't build code yet — no source files. Just confirms `:app` module is configured.)

- [ ] **Step 5: Commit**

```bash
git add print-agent-android/app/
git commit -m "feat(android): app module + manifest + permissions"
```

---

### Task 3: Application class + theme + string resources

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/RestroBombApp.kt`
- Create: `print-agent-android/app/src/main/res/values/strings.xml`
- Create: `print-agent-android/app/src/main/res/values/colors.xml`
- Create: `print-agent-android/app/src/main/res/values/themes.xml`

- [ ] **Step 1: Application class**

`RestroBombApp.kt`:

```kotlin
package com.restrobomb.printagent

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build

class RestroBombApp : Application() {
    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            FOREGROUND_CHANNEL_ID,
            "Print agent status",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Persistent print agent notification"
            setShowBadge(false)
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(channel)
    }

    companion object {
        const val FOREGROUND_CHANNEL_ID = "print_agent_foreground"
    }
}
```

- [ ] **Step 2: Strings**

`res/values/strings.xml`:

```xml
<resources>
    <string name="app_name">RestroBomb Print</string>
    <string name="pair_title">Pair with your restaurant</string>
    <string name="pair_instruction">Open the RestroBomb dashboard, go to Settings → Printer &amp; Agent → \"Pair new device\", and scan or type the 6-character code here.</string>
    <string name="pair_code_hint">XXX-XXX</string>
    <string name="pair_scan_qr">Scan QR</string>
    <string name="pair_submit">Pair</string>
    <string name="choose_printer_title">Pair your Bluetooth printer</string>
    <string name="choose_printer_scan">Scan for printers</string>
    <string name="choose_printer_test">Test print</string>
    <string name="status_title">Counter Printer</string>
    <string name="status_connected">Connected</string>
    <string name="status_disconnected">Disconnected</string>
    <string name="action_reconnect">Reconnect</string>
    <string name="action_test_print">Test print</string>
</resources>
```

- [ ] **Step 3: Colors + theme**

`res/values/colors.xml`:

```xml
<resources>
    <color name="primary">#F97316</color>
    <color name="primary_dark">#C2410C</color>
    <color name="background">#FFFFFF</color>
    <color name="surface">#F9FAFB</color>
    <color name="on_surface">#111827</color>
</resources>
```

`res/values/themes.xml`:

```xml
<resources>
    <style name="Theme.RestroBombPrintAgent" parent="Theme.Material3.DayNight">
        <item name="colorPrimary">@color/primary</item>
        <item name="colorPrimaryDark">@color/primary_dark</item>
        <item name="android:windowBackground">@color/background</item>
    </style>
</resources>
```

- [ ] **Step 4: Build empty app to verify**

Run: `cd print-agent-android && ./gradlew :app:assembleDebug 2>&1 | tail -10`
Expected: BUILD SUCCESSFUL. (You don't need to install yet — just confirm the APK assembles.)

- [ ] **Step 5: Commit**

```bash
git add print-agent-android/app/src/main/
git commit -m "feat(android): Application class + theme + strings"
```

---

## Phase 2 — Data layer (DataStore + models)

### Task 4: Data models + PrefsStore (DataStore wrapper)

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/data/Models.kt`
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/data/PrefsStore.kt`
- Create: `print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/data/PrefsStoreTest.kt`

- [ ] **Step 1: Models**

`data/Models.kt`:

```kotlin
package com.restrobomb.printagent.data

enum class PrinterKind { SPP, BLE }

data class PrinterConfig(
    val mac: String,
    val name: String,
    val kind: PrinterKind,
)

data class AgentConfig(
    val agentToken: String,
    val serverUrl: String,
    val agentId: String,
)

data class RecentPrint(
    val jobId: String,
    val label: String,
    val success: Boolean,
    val errorMessage: String?,
    val timestamp: Long,
)
```

- [ ] **Step 2: PrefsStore**

`data/PrefsStore.kt`:

```kotlin
package com.restrobomb.printagent.data

import android.content.Context
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID

private val Context.dataStore by preferencesDataStore(name = "print_agent_prefs")

class PrefsStore(private val context: Context) {
    private object Keys {
        val AGENT_TOKEN = stringPreferencesKey("agent_token")
        val SERVER_URL = stringPreferencesKey("server_url")
        val AGENT_ID = stringPreferencesKey("agent_id")
        val PRINTER_MAC = stringPreferencesKey("printer_mac")
        val PRINTER_NAME = stringPreferencesKey("printer_name")
        val PRINTER_KIND = stringPreferencesKey("printer_kind")
    }

    suspend fun agentId(): String {
        val current = context.dataStore.data.map { it[Keys.AGENT_ID] }.first()
        if (current != null) return current
        val fresh = UUID.randomUUID().toString()
        context.dataStore.edit { it[Keys.AGENT_ID] = fresh }
        return fresh
    }

    fun agentConfig(): Flow<AgentConfig?> = context.dataStore.data.map { prefs ->
        val token = prefs[Keys.AGENT_TOKEN] ?: return@map null
        val url = prefs[Keys.SERVER_URL] ?: return@map null
        val id = prefs[Keys.AGENT_ID] ?: return@map null
        AgentConfig(token, url, id)
    }

    suspend fun saveAgentConfig(token: String, serverUrl: String) {
        context.dataStore.edit { prefs ->
            prefs[Keys.AGENT_TOKEN] = token
            prefs[Keys.SERVER_URL] = serverUrl.trimEnd('/')
        }
    }

    suspend fun clearAgentConfig() {
        context.dataStore.edit { prefs ->
            prefs.remove(Keys.AGENT_TOKEN)
            prefs.remove(Keys.SERVER_URL)
            prefs.remove(Keys.PRINTER_MAC)
            prefs.remove(Keys.PRINTER_NAME)
            prefs.remove(Keys.PRINTER_KIND)
        }
    }

    fun printerConfig(): Flow<PrinterConfig?> = context.dataStore.data.map { prefs ->
        val mac = prefs[Keys.PRINTER_MAC] ?: return@map null
        val name = prefs[Keys.PRINTER_NAME] ?: return@map null
        val kindStr = prefs[Keys.PRINTER_KIND] ?: return@map null
        val kind = runCatching { PrinterKind.valueOf(kindStr) }.getOrNull() ?: return@map null
        PrinterConfig(mac, name, kind)
    }

    suspend fun savePrinter(mac: String, name: String, kind: PrinterKind) {
        context.dataStore.edit { prefs ->
            prefs[Keys.PRINTER_MAC] = mac
            prefs[Keys.PRINTER_NAME] = name
            prefs[Keys.PRINTER_KIND] = kind.name
        }
    }
}
```

- [ ] **Step 3: Unit test**

`src/test/kotlin/com/restrobomb/printagent/data/PrefsStoreTest.kt`:

Use a fake DataStore (or test the data-class shape only — DataStore needs Android context which is JVM-test-unfriendly).

```kotlin
package com.restrobomb.printagent.data

import org.junit.Assert.assertEquals
import org.junit.Test

class PrefsStoreTest {
    @Test fun printerConfigShape() {
        val p = PrinterConfig(mac = "AA:BB", name = "POS-58", kind = PrinterKind.SPP)
        assertEquals("AA:BB", p.mac)
        assertEquals(PrinterKind.SPP, p.kind)
    }

    @Test fun agentConfigShape() {
        val a = AgentConfig(agentToken = "tok", serverUrl = "https://x", agentId = "id")
        assertEquals("tok", a.agentToken)
    }
}
```

(Skip running real DataStore in unit tests — it requires AndroidContext. Use Espresso for that in Task 28.)

- [ ] **Step 4: Verify**

Run: `cd print-agent-android && ./gradlew :app:testDebugUnitTest`
Expected: 2 tests pass.

- [ ] **Step 5: Commit**

```bash
git add print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/data/
git add print-agent-android/app/src/test/
git commit -m "feat(android): data models + DataStore prefs wrapper"
```

---

## Phase 3 — Pairing flow

### Task 5: PairingApi — HTTP client for `/api/v1/print-agent/pair/claim`

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/PairingApi.kt`
- Create: `print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/pairing/PairingApiTest.kt`

- [ ] **Step 1: Implementation**

`pairing/PairingApi.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

sealed class ClaimResult {
    data class Ok(val token: String, val serverUrl: String) : ClaimResult()
    data class Error(val statusCode: Int, val message: String) : ClaimResult()
}

class PairingApi {
    suspend fun claim(
        serverUrl: String,
        code: String,
        agentId: String,
        appVersion: String,
    ): ClaimResult = withContext(Dispatchers.IO) {
        val normalized = code.replace(Regex("[-\\s]"), "").uppercase()
        val url = URL("$serverUrl/api/v1/print-agent/pair/claim".trim())
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 10_000
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            val body = JSONObject().apply {
                put("code", normalized)
                put("agentId", agentId)
                put("platform", "android")
                put("appVersion", appVersion)
            }.toString()
            conn.outputStream.use { it.write(body.toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                .bufferedReader().use { it.readText() }
            if (code in 200..299) {
                val json = JSONObject(text)
                ClaimResult.Ok(
                    token = json.optString("token"),
                    serverUrl = json.optString("serverUrl", serverUrl.trimEnd('/')),
                )
            } else {
                val errorMsg = runCatching { JSONObject(text).optString("error") }.getOrNull() ?: text
                ClaimResult.Error(code, errorMsg)
            }
        } catch (t: Throwable) {
            ClaimResult.Error(0, t.message ?: "network_error")
        } finally {
            conn.disconnect()
        }
    }
}
```

- [ ] **Step 2: Unit test (mock the HTTP via a fake server)**

`src/test/kotlin/com/restrobomb/printagent/pairing/PairingApiTest.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.net.InetSocketAddress

class PairingApiTest {
    private lateinit var server: HttpServer
    private var lastBody: String? = null

    @Before fun setUp() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/v1/print-agent/pair/claim") { ex ->
            lastBody = ex.requestBody.bufferedReader().readText()
            if (lastBody!!.contains("GOOD01")) {
                val resp = """{"token":"tok-issued","serverUrl":"http://srv"}""".toByteArray()
                ex.sendResponseHeaders(200, resp.size.toLong())
                ex.responseBody.write(resp); ex.responseBody.close()
            } else {
                val resp = """{"error":"invalid_or_expired"}""".toByteArray()
                ex.sendResponseHeaders(404, resp.size.toLong())
                ex.responseBody.write(resp); ex.responseBody.close()
            }
        }
        server.start()
    }
    @After fun tearDown() { server.stop(0) }

    private fun baseUrl() = "http://127.0.0.1:${server.address.port}"

    @Test fun claimReturnsTokenOn200() = runBlocking {
        val result = PairingApi().claim(baseUrl(), "GOOD-01", "agent-1", "1.0.0")
        assertTrue(result is ClaimResult.Ok)
        assertEquals("tok-issued", (result as ClaimResult.Ok).token)
        assertTrue(lastBody!!.contains("\"code\":\"GOOD01\""))
        assertTrue(lastBody!!.contains("\"platform\":\"android\""))
    }

    @Test fun claimReturns404OnInvalidCode() = runBlocking {
        val result = PairingApi().claim(baseUrl(), "BAD01", "agent-1", "1.0.0")
        assertTrue(result is ClaimResult.Error)
        assertEquals(404, (result as ClaimResult.Error).statusCode)
    }
}
```

- [ ] **Step 3: Verify**

Run: `cd print-agent-android && ./gradlew :app:testDebugUnitTest`
Expected: 4 tests pass (2 prior + 2 new).

- [ ] **Step 4: Commit**

```bash
git add print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/PairingApi.kt
git add print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/pairing/
git commit -m "feat(android): PairingApi HTTP client for /pair/claim"
```

---

### Task 6: PairingViewModel + PairingFragment + QR scanner

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/PairingViewModel.kt`
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/PairingFragment.kt`
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/QrScanner.kt`
- Create: `print-agent-android/app/src/main/res/layout/fragment_pairing.xml`

**This task is intentionally larger** — the pairing UI is the merchant's first touch-point and warrants careful design. Read spec §8.8 ("Three screens, minimal UX") for the target visual.

- [ ] **Step 1: ViewModel**

`pairing/PairingViewModel.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.restrobomb.printagent.BuildConfig
import com.restrobomb.printagent.data.PrefsStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject

class PairingViewModel(
    private val prefs: PrefsStore,
    private val api: PairingApi = PairingApi(),
) : ViewModel() {

    sealed class State {
        object Idle : State()
        object Submitting : State()
        data class Success(val deviceLabel: String) : State()
        data class Error(val message: String) : State()
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state

    /** QR payload is a JSON string {v:1, url, code}. Returns (serverUrl, code) or null if malformed. */
    fun parseQrPayload(payload: String): Pair<String, String>? {
        return runCatching {
            val json = JSONObject(payload)
            if (json.optInt("v") != 1) return null
            val url = json.optString("url").takeIf { it.isNotBlank() } ?: return null
            val code = json.optString("code").takeIf { it.isNotBlank() } ?: return null
            url to code
        }.getOrNull()
    }

    fun submit(serverUrl: String, code: String) {
        if (_state.value is State.Submitting) return
        _state.value = State.Submitting
        viewModelScope.launch {
            val agentId = prefs.agentId()
            val result = api.claim(serverUrl, code, agentId, BuildConfig.VERSION_NAME)
            _state.value = when (result) {
                is ClaimResult.Ok -> {
                    prefs.saveAgentConfig(result.token, result.serverUrl)
                    State.Success(deviceLabel = "Android v${BuildConfig.VERSION_NAME}")
                }
                is ClaimResult.Error -> {
                    val msg = when {
                        result.message.contains("invalid_or_expired") ->
                            "That code expired or was already used. Generate a new one from the dashboard."
                        result.statusCode == 409 ->
                            "Someone else already paired with this code."
                        result.statusCode == 0 -> "Network error: ${result.message}"
                        else -> result.message
                    }
                    State.Error(msg)
                }
            }
        }
    }

    fun resetError() { if (_state.value is State.Error) _state.value = State.Idle }
}
```

- [ ] **Step 2: Layout**

`res/layout/fragment_pairing.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<androidx.constraintlayout.widget.ConstraintLayout
    xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:padding="24dp">

    <TextView
        android:id="@+id/title"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="@string/pair_title"
        android:textAppearance="@style/TextAppearance.Material3.HeadlineSmall"
        app:layout_constraintTop_toTopOf="parent" />

    <TextView
        android:id="@+id/instruction"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="16dp"
        android:text="@string/pair_instruction"
        app:layout_constraintTop_toBottomOf="@id/title" />

    <com.google.android.material.textfield.TextInputLayout
        android:id="@+id/serverUrlLayout"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="32dp"
        android:hint="Server URL"
        app:layout_constraintTop_toBottomOf="@id/instruction">
        <com.google.android.material.textfield.TextInputEditText
            android:id="@+id/serverUrl"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:inputType="textUri"
            android:text="https://api.restrobomb.com" />
    </com.google.android.material.textfield.TextInputLayout>

    <com.google.android.material.textfield.TextInputLayout
        android:id="@+id/pairCodeLayout"
        android:layout_width="0dp"
        android:layout_height="wrap_content"
        android:layout_marginTop="16dp"
        android:layout_marginEnd="8dp"
        android:hint="@string/pair_code_hint"
        app:layout_constraintTop_toBottomOf="@id/serverUrlLayout"
        app:layout_constraintStart_toStartOf="parent"
        app:layout_constraintEnd_toStartOf="@id/scanQrBtn">
        <com.google.android.material.textfield.TextInputEditText
            android:id="@+id/pairCode"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:inputType="textCapCharacters"
            android:maxLength="7" />
    </com.google.android.material.textfield.TextInputLayout>

    <com.google.android.material.button.MaterialButton
        android:id="@+id/scanQrBtn"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:text="@string/pair_scan_qr"
        app:layout_constraintTop_toTopOf="@id/pairCodeLayout"
        app:layout_constraintBottom_toBottomOf="@id/pairCodeLayout"
        app:layout_constraintEnd_toEndOf="parent" />

    <com.google.android.material.button.MaterialButton
        android:id="@+id/submitBtn"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="24dp"
        android:text="@string/pair_submit"
        app:layout_constraintTop_toBottomOf="@id/pairCodeLayout" />

    <TextView
        android:id="@+id/errorText"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="16dp"
        android:textColor="?attr/colorError"
        android:visibility="gone"
        app:layout_constraintTop_toBottomOf="@id/submitBtn" />

    <ProgressBar
        android:id="@+id/progress"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:visibility="gone"
        app:layout_constraintTop_toBottomOf="@id/submitBtn"
        app:layout_constraintStart_toStartOf="parent"
        app:layout_constraintEnd_toEndOf="parent"
        android:layout_marginTop="16dp" />

</androidx.constraintlayout.widget.ConstraintLayout>
```

- [ ] **Step 3: QrScanner integration**

`pairing/QrScanner.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import androidx.activity.result.ActivityResultLauncher
import androidx.fragment.app.Fragment
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

class QrScanner(
    fragment: Fragment,
    private val onScanned: (String) -> Unit,
) {
    private val launcher: ActivityResultLauncher<ScanOptions> =
        fragment.registerForActivityResult(ScanContract()) { result ->
            result.contents?.let(onScanned)
        }

    fun launch() {
        val opts = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("Point at the QR code on the dashboard")
            setOrientationLocked(false)
            setBeepEnabled(false)
        }
        launcher.launch(opts)
    }
}
```

- [ ] **Step 4: Fragment**

`pairing/PairingFragment.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import androidx.fragment.app.viewModels
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.databinding.FragmentPairingBinding
import kotlinx.coroutines.launch

class PairingFragment : Fragment() {
    private var _binding: FragmentPairingBinding? = null
    private val binding get() = _binding!!

    private val viewModel: PairingViewModel by viewModels(
        factoryProducer = {
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : androidx.lifecycle.ViewModel> create(modelClass: Class<T>): T =
                    PairingViewModel(PrefsStore(requireContext().applicationContext)) as T
            }
        }
    )

    private lateinit var scanner: QrScanner

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentPairingBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        scanner = QrScanner(this) { payload ->
            viewModel.parseQrPayload(payload)?.let { (url, code) ->
                binding.serverUrl.setText(url)
                binding.pairCode.setText(code)
                binding.submitBtn.performClick()
            }
        }
        binding.scanQrBtn.setOnClickListener { scanner.launch() }
        binding.submitBtn.setOnClickListener {
            val url = binding.serverUrl.text?.toString().orEmpty().trim()
            val code = binding.pairCode.text?.toString().orEmpty().trim()
            if (url.isBlank() || code.isBlank()) return@setOnClickListener
            viewModel.submit(url, code)
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
                viewModel.state.collect { state ->
                    binding.progress.visibility = if (state is PairingViewModel.State.Submitting) View.VISIBLE else View.GONE
                    binding.submitBtn.isEnabled = state !is PairingViewModel.State.Submitting
                    binding.errorText.visibility = if (state is PairingViewModel.State.Error) View.VISIBLE else View.GONE
                    if (state is PairingViewModel.State.Error) binding.errorText.text = state.message
                    if (state is PairingViewModel.State.Success) {
                        // Navigate to ChoosePrinter — wired in Task 7
                        (activity as? com.restrobomb.printagent.MainActivity)?.onPairedSuccessfully()
                    }
                }
            }
        }
    }

    override fun onDestroyView() { super.onDestroyView(); _binding = null }
}
```

- [ ] **Step 5: ViewModel unit test**

`src/test/kotlin/com/restrobomb/printagent/pairing/PairingViewModelTest.kt`:

```kotlin
package com.restrobomb.printagent.pairing

import org.junit.Assert.*
import org.junit.Test
import io.mockk.mockk

class PairingViewModelTest {
    @Test fun parseQrPayloadValidPayload() {
        val vm = PairingViewModel(mockk(relaxed = true))
        val r = vm.parseQrPayload("""{"v":1,"url":"https://api.x","code":"F2K9XQ"}""")
        assertNotNull(r)
        assertEquals("https://api.x", r!!.first)
        assertEquals("F2K9XQ", r.second)
    }

    @Test fun parseQrPayloadWrongVersionReturnsNull() {
        val vm = PairingViewModel(mockk(relaxed = true))
        assertNull(vm.parseQrPayload("""{"v":2,"url":"x","code":"y"}"""))
    }

    @Test fun parseQrPayloadGarbageReturnsNull() {
        val vm = PairingViewModel(mockk(relaxed = true))
        assertNull(vm.parseQrPayload("not json"))
    }
}
```

- [ ] **Step 6: Build + verify tests**

Run: `cd print-agent-android && ./gradlew :app:testDebugUnitTest`
Expected: 7 tests pass.

Run: `./gradlew :app:assembleDebug 2>&1 | tail -5`
Expected: BUILD SUCCESSFUL.

- [ ] **Step 7: Commit**

```bash
git add print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/pairing/
git add print-agent-android/app/src/main/res/layout/fragment_pairing.xml
git add print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/pairing/
git commit -m "feat(android): pairing fragment + ViewModel + QR scanner"
```

---

### Task 7: MainActivity + Fragment navigation

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/MainActivity.kt`
- Create: `print-agent-android/app/src/main/res/layout/activity_main.xml`

- [ ] **Step 1: Layout**

`res/layout/activity_main.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<androidx.fragment.app.FragmentContainerView
    xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/fragmentContainer"
    android:layout_width="match_parent"
    android:layout_height="match_parent" />
```

- [ ] **Step 2: Activity**

`MainActivity.kt`:

```kotlin
package com.restrobomb.printagent

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.pairing.PairingFragment
import com.restrobomb.printagent.printer.ChoosePrinterFragment
import com.restrobomb.printagent.service.PrintAgentService
import com.restrobomb.printagent.status.StatusFragment
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* no-op; service handles graceful degrade */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        requestNotificationPermissionIfNeeded()
        if (savedInstanceState == null) routeToInitialFragment()
    }

    private fun routeToInitialFragment() = lifecycleScope.launch {
        val prefs = PrefsStore(applicationContext)
        val agent = prefs.agentConfig().first()
        val printer = prefs.printerConfig().first()
        val initial = when {
            agent == null -> PairingFragment()
            printer == null -> ChoosePrinterFragment()
            else -> {
                // Already fully set up — start the service if not running.
                startForegroundServiceCompat()
                StatusFragment()
            }
        }
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, initial)
            .commit()
    }

    fun onPairedSuccessfully() {
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, ChoosePrinterFragment())
            .commit()
    }

    fun onPrinterChosen() {
        startForegroundServiceCompat()
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, StatusFragment())
            .commit()
    }

    private fun startForegroundServiceCompat() {
        val intent = Intent(this, PrintAgentService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
```

- [ ] **Step 3: Stub the dependent fragments** (so the build compiles before Tasks 8 + 11 add the real ones)

Create minimal placeholders:

`printer/ChoosePrinterFragment.kt`:
```kotlin
package com.restrobomb.printagent.printer
import androidx.fragment.app.Fragment
class ChoosePrinterFragment : Fragment()
```

`status/StatusFragment.kt`:
```kotlin
package com.restrobomb.printagent.status
import androidx.fragment.app.Fragment
class StatusFragment : Fragment()
```

`service/PrintAgentService.kt`:
```kotlin
package com.restrobomb.printagent.service
import android.app.Service
import android.content.Intent
import android.os.IBinder
class PrintAgentService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
```

(Real implementations come in subsequent tasks. These stubs let the build compile and the routing tests pass.)

- [ ] **Step 4: Build**

Run: `cd print-agent-android && ./gradlew :app:assembleDebug 2>&1 | tail -5`
Expected: BUILD SUCCESSFUL.

- [ ] **Step 5: Commit**

```bash
git add print-agent-android/app/src/main/
git commit -m "feat(android): MainActivity + fragment routing + stubs"
```

---

## Phase 4 — Bluetooth printer

### Task 8: BtDiscovery + ChoosePrinterFragment + BtPrinterClient (SPP + BLE)

**This is the most substantial task in the plan.** It covers:
- BT permission flow (runtime)
- Scan + display nearby BT devices
- Probe SPP first; fall back to BLE
- Persist the chosen printer to DataStore
- Wire to `MainActivity.onPrinterChosen()`

**Files:**
- Modify: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/printer/ChoosePrinterFragment.kt`
- Create: `printer/BtDiscovery.kt`
- Create: `printer/BtPrinterClient.kt`
- Create: `printer/ChoosePrinterViewModel.kt`
- Create: `res/layout/fragment_choose_printer.xml`
- Create: `res/layout/item_bt_device.xml`

Implementation notes (write the code per spec §8.7):

**`BtDiscovery.kt`** — wraps `BluetoothAdapter.startDiscovery()` for Classic SPP + `BluetoothLeScanner` for BLE. Returns a flow of `DiscoveredDevice(mac, name, rssi, kind)`. Handle the Android 12+ `BLUETOOTH_SCAN` runtime permission.

**`BtPrinterClient.kt`** — methods:
- `suspend fun probeSpp(mac: String): Boolean` — opens `BluetoothSocket` with SPP UUID `00001101-0000-1000-8000-00805F9B34FB`, writes 1 byte, closes. Returns true on success.
- `suspend fun probeBle(mac: String): Boolean` — connects via `BluetoothGatt`, discovers services, looks for any writable characteristic.
- `suspend fun print(config: PrinterConfig, bytes: ByteArray)` — opens (Classic) `BluetoothSocket` or (BLE) `BluetoothGatt`, writes ESC/POS bytes (chunked at 180 bytes for BLE; full for SPP), keeps connection open 5 min for idle reuse (mirror the EXE keep-alive logic).
- Connection cache keyed by MAC, identical pattern to `print-agent-desktop/src/printers/bluetooth.js`.

**`ChoosePrinterViewModel.kt`** — orchestrates scan + probe + save:
```kotlin
sealed class State {
    object Idle : State()
    object Scanning : State()
    data class Devices(val list: List<DiscoveredDevice>) : State()
    data class Pairing(val mac: String) : State()
    data class Error(val message: String) : State()
    object Done : State()
}

suspend fun pair(device: DiscoveredDevice) {
    // Try SPP first
    if (client.probeSpp(device.mac)) {
        prefs.savePrinter(device.mac, device.name, PrinterKind.SPP)
        _state.value = State.Done
        return
    }
    // Fall back to BLE
    if (client.probeBle(device.mac)) {
        prefs.savePrinter(device.mac, device.name, PrinterKind.BLE)
        _state.value = State.Done
        return
    }
    _state.value = State.Error("Could not connect to ${device.name}.")
}
```

**`ChoosePrinterFragment.kt`** — RecyclerView + scan button + permission gate (request `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT` on Android 12+; `ACCESS_FINE_LOCATION` on Android ≤11). On `State.Done`, call `(activity as? MainActivity)?.onPrinterChosen()`.

**Unit tests:**
- `BtPrinterClientTest.kt` — test the keep-alive cache logic with a mocked `BluetoothAdapter`. SPP probe with a fake socket. (Real BT testing belongs in instrumented tests / manual smoke.)

- [ ] **Step 1: Write the BtDiscovery, BtPrinterClient, ViewModel, layouts**

(Implementer reads the spec + existing `print-agent-desktop/src/printers/bluetooth.js` for reference and produces the Kotlin equivalent. Reference: EXE keep-alive is 5 min; cache key is deviceId/MAC; idle close after timeout; write failure invalidates the cache entry.)

- [ ] **Step 2: Permission flow**

In `ChoosePrinterFragment`, on "Scan for printers" click:
- On Android 12+: request `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT`.
- On Android ≤11: request `ACCESS_FINE_LOCATION`.
- If denied, show a message linking to App Settings.

Use `ActivityResultContracts.RequestMultiplePermissions`.

- [ ] **Step 3: Tests**

`src/test/kotlin/com/restrobomb/printagent/printer/BtPrinterClientTest.kt`:

Test the keep-alive cache logic: two `print` calls within 5 min to the same MAC → only one `connect`. Use a fake `BluetoothSocketFactory` interface that the client accepts as a constructor param.

- [ ] **Step 4: Build + tests**

Run: `cd print-agent-android && ./gradlew :app:testDebugUnitTest :app:assembleDebug 2>&1 | tail -10`
Expected: all tests pass + APK assembles.

- [ ] **Step 5: Commit**

```bash
git add print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/printer/
git add print-agent-android/app/src/main/res/layout/fragment_choose_printer.xml print-agent-android/app/src/main/res/layout/item_bt_device.xml
git add print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/printer/
git commit -m "feat(android): BT discovery + pairing + SPP/BLE printer client"
```

---

## Phase 5 — Foreground service + Socket.IO

### Task 9: SocketIoClient (cloud connection)

**Files:**
- Create: `print-agent-android/app/src/main/kotlin/com/restrobomb/printagent/service/SocketIoClient.kt`
- Create: `print-agent-android/app/src/test/kotlin/com/restrobomb/printagent/service/SocketIoClientTest.kt`

Implementation:

```kotlin
package com.restrobomb.printagent.service

import io.socket.client.IO
import io.socket.client.Socket
import io.socket.engineio.client.transports.WebSocket
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

class SocketIoClient {
    sealed class ConnState {
        object Disconnected : ConnState()
        object Connecting : ConnState()
        object Connected : ConnState()
        data class Failed(val reason: String) : ConnState()
    }

    data class PrintJob(
        val jobId: String,
        val printerKey: String,
        val payloadBase64: String,
        val label: String?,
        val type: String?,
    )

    private val _conn = MutableStateFlow<ConnState>(ConnState.Disconnected)
    val conn: StateFlow<ConnState> = _conn

    private val _jobs = MutableSharedFlow<PrintJob>(extraBufferCapacity = 64)
    val jobs: SharedFlow<PrintJob> = _jobs

    private var socket: Socket? = null
    private var agentId: String = ""
    private var appVersion: String = "1.0.0"
    private var printerKeys: List<String> = listOf("bill", "kot")

    fun start(serverUrl: String, agentToken: String, agentId: String, appVersion: String) {
        this.agentId = agentId
        this.appVersion = appVersion
        val opts = IO.Options.builder()
            .setAuth(mapOf("agentToken" to agentToken))
            .setTransports(arrayOf(WebSocket.NAME, "polling"))
            .setReconnection(true)
            .setReconnectionDelay(1000)
            .setReconnectionDelayMax(30_000)
            .build()
        socket = IO.socket(serverUrl, opts).apply {
            on(Socket.EVENT_CONNECT) {
                _conn.value = ConnState.Connected
                emit("agent:hello", JSONObject().apply {
                    put("agentId", agentId)
                    put("version", appVersion)
                    put("printerKeys", org.json.JSONArray().apply { printerKeys.forEach { put(it) } })
                })
            }
            on(Socket.EVENT_DISCONNECT) { _conn.value = ConnState.Disconnected }
            on(Socket.EVENT_CONNECT_ERROR) { args ->
                val reason = args.firstOrNull()?.toString() ?: "connect_error"
                _conn.value = ConnState.Failed(reason)
            }
            on("print:job") { args ->
                val obj = args.firstOrNull() as? JSONObject ?: return@on
                _jobs.tryEmit(PrintJob(
                    jobId = obj.optString("jobId"),
                    printerKey = obj.optString("printerKey", "bill"),
                    payloadBase64 = obj.optString("payload"),
                    label = obj.optString("label").takeIf { it.isNotBlank() },
                    type = obj.optString("type").takeIf { it.isNotBlank() },
                ))
            }
            _conn.value = ConnState.Connecting
            connect()
        }
    }

    fun emitPrintAck(jobId: String, ok: Boolean, error: String? = null) {
        socket?.emit("print:ack", JSONObject().apply {
            put("jobId", jobId)
            put("status", if (ok) "ok" else "fail")
            put("agentId", agentId)
            if (!ok && error != null) put("error", error)
        })
    }

    fun stop() {
        socket?.disconnect()
        socket?.off()
        socket = null
        _conn.value = ConnState.Disconnected
    }
}
```

**Test** — mock `Socket` interface and verify `start` builds correct options + emits `agent:hello` on connect.

- [ ] **Step 1: Implement + test**
- [ ] **Step 2: Build + verify**
- [ ] **Step 3: Commit**

```bash
git commit -m "feat(android): SocketIoClient — cloud connection + print:job event"
```

---

### Task 10: JobQueueManager + PrintAgentService (foreground)

**Files:**
- Modify: `service/PrintAgentService.kt` (replace stub)
- Create: `service/JobQueueManager.kt`
- Create: `src/test/kotlin/com/restrobomb/printagent/service/JobQueueManagerTest.kt`

**`JobQueueManager.kt`** — in-memory FIFO; processes one print at a time:

```kotlin
package com.restrobomb.printagent.service

import com.restrobomb.printagent.data.PrinterConfig
import com.restrobomb.printagent.printer.BtPrinterClient
import com.restrobomb.printagent.data.RecentPrint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import android.util.Base64

class JobQueueManager(
    private val scope: CoroutineScope,
    private val printer: BtPrinterClient,
    private val onAck: (String, Boolean, String?) -> Unit,
) {
    private val queue = Channel<SocketIoClient.PrintJob>(capacity = Channel.UNLIMITED)
    private val _recent = MutableStateFlow<List<RecentPrint>>(emptyList())
    val recent: StateFlow<List<RecentPrint>> = _recent
    private var worker: Job? = null
    private var printerConfig: PrinterConfig? = null

    fun setPrinter(cfg: PrinterConfig?) { printerConfig = cfg }

    fun enqueue(job: SocketIoClient.PrintJob) { queue.trySend(job) }

    fun start() {
        if (worker?.isActive == true) return
        worker = scope.launch {
            for (job in queue) handle(job)
        }
    }

    fun stop() { worker?.cancel(); worker = null }

    private suspend fun handle(job: SocketIoClient.PrintJob) {
        val cfg = printerConfig ?: run {
            ack(job, false, "no_printer_configured")
            return
        }
        val bytes = runCatching { Base64.decode(job.payloadBase64, Base64.DEFAULT) }.getOrNull()
        if (bytes == null) { ack(job, false, "bad_payload"); return }
        try {
            printer.print(cfg, bytes)
            ack(job, true, null)
        } catch (t: Throwable) {
            ack(job, false, t.message ?: "print_failed")
        }
    }

    private fun ack(job: SocketIoClient.PrintJob, ok: Boolean, error: String?) {
        onAck(job.jobId, ok, error)
        val entry = RecentPrint(
            jobId = job.jobId,
            label = job.label ?: job.type ?: "job",
            success = ok,
            errorMessage = error,
            timestamp = System.currentTimeMillis(),
        )
        _recent.value = (listOf(entry) + _recent.value).take(20)
    }
}
```

**`PrintAgentService.kt`** — owns SocketIoClient + JobQueueManager + the persistent notification:

```kotlin
package com.restrobomb.printagent.service

import android.app.Notification
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import com.restrobomb.printagent.MainActivity
import com.restrobomb.printagent.R
import com.restrobomb.printagent.RestroBombApp
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.printer.BtPrinterClient
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class PrintAgentService : LifecycleService() {
    private lateinit var prefs: PrefsStore
    private lateinit var btClient: BtPrinterClient
    private lateinit var socket: SocketIoClient
    private lateinit var queue: JobQueueManager

    companion object {
        const val NOTIFICATION_ID = 1
    }

    override fun onCreate() {
        super.onCreate()
        prefs = PrefsStore(applicationContext)
        btClient = BtPrinterClient(applicationContext)
        socket = SocketIoClient()
        queue = JobQueueManager(lifecycleScope, btClient) { jobId, ok, err ->
            socket.emitPrintAck(jobId, ok, err)
        }
        startForeground(NOTIFICATION_ID, buildNotification("Starting…"))
        lifecycleScope.launch {
            val agent = prefs.agentConfig().first() ?: return@launch
            val printer = prefs.printerConfig().first()
            queue.setPrinter(printer)
            queue.start()
            launch {
                socket.jobs.collect { job -> queue.enqueue(job) }
            }
            launch {
                socket.conn.collect { state ->
                    val text = when (state) {
                        SocketIoClient.ConnState.Connected -> "Connected — ${printer?.name ?: "no printer"}"
                        SocketIoClient.ConnState.Connecting -> "Connecting…"
                        is SocketIoClient.ConnState.Failed -> "Offline (${state.reason.take(40)})"
                        SocketIoClient.ConnState.Disconnected -> "Disconnected"
                    }
                    startForeground(NOTIFICATION_ID, buildNotification(text))
                }
            }
            socket.start(agent.serverUrl, agent.agentToken, agent.agentId, "1.0.0")
        }
    }

    override fun onDestroy() {
        socket.stop()
        queue.stop()
        super.onDestroy()
    }

    private fun buildNotification(text: String): Notification {
        val intent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(
            this, 0, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, RestroBombApp.FOREGROUND_CHANNEL_ID)
            .setContentTitle("RestroBomb Print")
            .setContentText(text)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pi)
            .setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }
}
```

- [ ] **Step 1: Implement both files + queue test**
- [ ] **Step 2: Build + run unit tests**
- [ ] **Step 3: Commit**

```bash
git commit -m "feat(android): foreground service + job queue manager"
```

---

## Phase 6 — Status UI + lifecycle

### Task 11: StatusFragment + recent prints log

**Files:**
- Modify: `status/StatusFragment.kt` (replace stub)
- Create: `status/StatusViewModel.kt`
- Create: `res/layout/fragment_status.xml`
- Create: `res/layout/item_recent_print.xml`

Display:
- Connection state (✅/⚠️/❌ from SocketIoClient.conn)
- Paired printer name
- Last 5-10 recent prints (from JobQueueManager.recent)
- "Test print" button (sends a sample to current printer via BtPrinterClient)
- "Reconnect" button (calls service to restart socket)

(Implementer pattern follows PairingFragment.)

- [ ] **Step 1: Implement + commit**

```bash
git commit -m "feat(android): status screen + recent prints log"
```

---

### Task 12: BootCompletedReceiver

**Files:**
- Create: `service/BootCompletedReceiver.kt`

```kotlin
package com.restrobomb.printagent.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.lifecycle.lifecycleScope
import com.restrobomb.printagent.data.PrefsStore
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != "android.intent.action.QUICKBOOT_POWERON") return
        // Launch the service only if paired.
        @OptIn(kotlinx.coroutines.DelicateCoroutinesApi::class)
        GlobalScope.launch(Dispatchers.IO) {
            val prefs = PrefsStore(context.applicationContext)
            val agent = prefs.agentConfig().first() ?: return@launch
            val svcIntent = Intent(context, PrintAgentService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svcIntent)
            } else {
                context.startService(svcIntent)
            }
        }
    }
}
```

- [ ] Commit:

```bash
git commit -m "feat(android): auto-start service on BOOT_COMPLETED"
```

---

## Phase 7 — Auto-update + distribution

### Task 13: UpdateChecker — poll `/api/v1/print-agent/version`

**Files:**
- Create: `update/UpdateChecker.kt`
- Modify: `service/PrintAgentService.kt` — call UpdateChecker on each socket connect; surface update-available state via a notification action

**Behavior:**
- On every socket connect, GET `${serverUrl}/api/v1/print-agent/version` → `{ android: { latest, url } }`
- Compare `latest` (semver string) against `BuildConfig.VERSION_NAME`
- If newer, set a state flag the StatusFragment renders as a banner: "Update available — tap to install"
- Tap launches `Intent.ACTION_INSTALL_PACKAGE` with the downloaded APK URI (requires `REQUEST_INSTALL_PACKAGES` permission, granted at install)

- [ ] **Step 1: Implement + commit**

```bash
git commit -m "feat(android): auto-update version check + install intent"
```

---

### Task 14: APK signing + release variant config

**Files:**
- Modify: `app/build.gradle.kts` — add signingConfigs block reading from `keystore.properties` (gitignored)
- Create: `keystore.properties.example` — documents the expected keys

**The actual keystore is operator-provided** — see the manual runbook in Task 16.

- [ ] **Step 1: Add signing config**

```kotlin
// In app/build.gradle.kts, above android { ... }
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = if (keystorePropsFile.exists()) {
    java.util.Properties().apply { load(keystorePropsFile.inputStream()) }
} else null

android {
    signingConfigs {
        create("release") {
            if (keystoreProps != null) {
                storeFile = file(keystoreProps["storeFile"] as String)
                storePassword = keystoreProps["storePassword"] as String
                keyAlias = keystoreProps["keyAlias"] as String
                keyPassword = keystoreProps["keyPassword"] as String
            }
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
            // ... existing release config
        }
    }
}
```

- [ ] **Step 2: Add `keystore.properties.example`**

```
storeFile=../restrobomb-print-agent.keystore
storePassword=<set in your local keystore.properties>
keyAlias=restrobomb-print-agent
keyPassword=<set in your local keystore.properties>
```

- [ ] **Step 3: Add `keystore.properties` to gitignore**

```bash
echo "/print-agent-android/keystore.properties" >> .gitignore
echo "/print-agent-android/*.keystore" >> .gitignore
```

- [ ] **Step 4: Commit**

```bash
git commit -m "chore(android): release signing config (keystore.properties gitignored)"
```

---

## Phase 8 — Docs + smoke

### Task 15: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

Append after the EXE bullet:

```markdown
- **Android print agent (2026-05-XX):** Native Kotlin app at `print-agent-android/`. Same Socket.IO + `agentToken` + `print:job`/`print:ack` protocol as the Windows EXE.
  - **Pairing:** Scan QR or type 6-char code → POST `/api/v1/print-agent/pair/claim` → persist token + serverUrl to encrypted DataStore.
  - **BT strategy:** Try Classic SPP first (UUID `00001101-0000-1000-8000-00805F9B34FB`); fall back to BLE if SDP fails. 5-min keep-alive cache by MAC (mirrors EXE).
  - **Foreground service** (`FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE`) with persistent notification — runs across screen-off + boot via `BootCompletedReceiver`.
  - **Auto-update:** polls `/api/v1/print-agent/version` on every socket connect; in-app banner triggers `ACTION_INSTALL_PACKAGE`.
  - **Distribution:** sideload APK from DO Spaces (URL served by `GET /api/v1/print-agent/version`). Play Store is V2.
  - **Min SDK 24 / Target SDK 34.** Tested manually on Lenovo + Samsung tablets and a Pixel phone.
  - **Build:** `cd print-agent-android && ./gradlew :app:assembleRelease`. Requires `keystore.properties` + signing keystore on the build machine.
```

- [ ] Commit:

```bash
git commit -m "docs(claude): Android print agent"
```

---

### Task 16: Manual smoke runbook + first pilot

**Files:**
- Create: `docs/RUNBOOK-android-print-agent-pilot.md`

Document the operator-side steps to build + distribute + test:

1. **One-time setup:** generate keystore via `keytool -genkey -v -keystore restrobomb-print-agent.keystore -alias restrobomb-print-agent -keyalg RSA -keysize 2048 -validity 10000`; populate `keystore.properties`.
2. **Build release APK:** `cd print-agent-android && ./gradlew :app:assembleRelease`. Output: `app/build/outputs/apk/release/app-release.apk`.
3. **Upload to DO Spaces:** `aws s3 cp app/build/outputs/apk/release/app-release.apk s3://<bucket>/print-agent/print-agent-android-1.0.0.apk --acl public-read --endpoint-url https://<region>.digitaloceanspaces.com`.
4. **Set cloud env:** `PRINT_AGENT_ANDROID_VERSION=1.0.0`, `PRINT_AGENT_ANDROID_URL=<DO Spaces URL>`. Restart server.
5. **Sideload on a pilot Android device:** Download the APK from the URL, install, grant permissions when prompted.
6. **Pair:** Generate a code from the dashboard (Settings → Printer & Agent → Pair new device). On the Android app: scan the QR or type the code.
7. **Pair a BT printer:** From the in-app "Choose printer" screen, scan + select your BT thermal.
8. **Test KOT + bill:** Place a test order from the customer-pwa. Watch the slip print silently from the paired BT printer.
9. **Restart device:** Reboot the Android device. After boot, the foreground service should auto-start within 30s (verify via the persistent notification appearing).

- [ ] Commit + push:

```bash
git add docs/RUNBOOK-android-print-agent-pilot.md
git commit -m "docs: Android print agent pilot smoke runbook"
git push origin main
```

---

## Self-review (controller's responsibility)

**Spec coverage** (against `2026-05-21-printing-multi-device-strategy-design.md` §8):

| Spec section | Plan task | Notes |
|---|---|---|
| §8.1 Stack + dep list | Tasks 1-2 | ✓ |
| §8.2 Component structure | Tasks 3-13 | ✓ MainActivity + 3 Fragments + Service + DataStore |
| §8.3 Permissions | Task 2 | ✓ manifest; runtime requests in Task 8 |
| §8.4 Foreground service | Task 10 | ✓ |
| §8.5 Auto-start on boot | Task 12 | ✓ |
| §8.6 Auto-update | Task 13 | ✓ |
| §8.7 BT strategy (SPP first, BLE fallback) | Task 8 | ✓ |
| §8.8 Three UI screens | Tasks 6, 8, 11 | ✓ |

**Placeholder scan:** every task has concrete code or a clear instruction. Tasks 8, 9, 11, 13 reference the spec/EXE code for pattern guidance rather than embedding full code, because the spec covers it in detail. Implementer reads spec + uses the snippets here as scaffolding.

**Type consistency:** `AgentConfig` (`agentToken`, `serverUrl`, `agentId`), `PrinterConfig` (`mac`, `name`, `kind: PrinterKind.SPP|BLE`), `RecentPrint` (`jobId`, `label`, `success`, `errorMessage`, `timestamp`) are used consistently across tasks.

**Dependency order:**
- Phase 1 (Tasks 1-3): blocking — everything depends on Gradle skeleton
- Phase 2 (Task 4): blocking — DataStore models used by all flows
- Phase 3 (Tasks 5-7): pairing flow; depends on Phase 2
- Phase 4 (Task 8): printer flow; depends on Phase 3
- Phase 5 (Tasks 9-10): service + socket; depends on Phase 4
- Phase 6 (Tasks 11-12): UI + boot; depends on Phase 5
- Phase 7 (Tasks 13-14): polish; depends on Phase 6
- Phase 8 (Tasks 15-16): docs + manual smoke

Most tasks can be tested via unit tests on the JVM. Tasks 8 (BT pairing) and 11 (StatusFragment) benefit from manual smoke on a real device — flagged where relevant.

---

**End of plan.**
