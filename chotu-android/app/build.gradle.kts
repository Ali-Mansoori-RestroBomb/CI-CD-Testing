import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing is optional locally — debug builds and unit tests work without it,
// matching print-agent-android so a fresh clone can build and test immediately.
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = if (keystorePropsFile.exists()) {
    Properties().apply { load(keystorePropsFile.inputStream()) }
} else null

android {
    namespace = "com.restrobomb.chotu"
    compileSdk = 34

    defaultConfig {
        // Deliberately NOT com.restrobomb.printagent — both apps may be installed
        // on one device, and they are separate products on separate hardware.
        applicationId = "com.restrobomb.chotu"
        minSdk = 24
        targetSdk = 34
        versionCode = 4
        versionName = "0.1.3-DEBUG"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("release") {
            if (keystoreProps != null) {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystoreProps != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    sourceSets {
        getByName("main") { java.srcDirs("src/main/kotlin") }
        getByName("test") { java.srcDirs("src/test/kotlin") }
    }

    testOptions {
        // The android.jar used for local unit tests is stubbed — every method throws
        // "not mocked". Returning defaults keeps incidental framework calls quiet;
        // org.json specifically gets a REAL implementation below, because returning
        // null from JSONObject would make the socket tests meaningless.
        unitTests.isReturnDefaultValues = true
    }
}

/**
 * The wake model has ONE home: client/public/wake/suno_chotu.onnx, which is what
 * the web client serves. Copying it in at build time rather than committing a
 * second copy means a retrain cannot leave the two clients on different models —
 * a drift that would be near-impossible to spot, since both would still "work".
 */
val copyWakeModel by tasks.registering(Copy::class) {
    from(rootProject.file("../client/public/wake/suno_chotu.onnx"))
    // Same one-home rule for the speaker encoder: a voiceprint enrolled on the web
    // and one enrolled on the phone must come from the SAME model to be comparable.
    from(rootProject.file("../client/public/wake/speaker_encoder.onnx"))
    into(layout.projectDirectory.dir("src/main/assets"))
}
tasks.named("preBuild") { dependsOn(copyWakeModel) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.lifecycle:lifecycle-service:2.8.4")
    implementation("androidx.datastore:datastore-preferences:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    // socket.io-client bundles its own org.json, which collides with Android's.
    implementation("io.socket:socket.io-client:2.1.0") {
        exclude(group = "org.json", module = "json")
    }
    // On-device wake model. Fed RAW 16 kHz PCM — the log-mel is baked into the
    // ONNX graph, so there is no front-end to reimplement here.
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.19.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    // Real org.json on the unit-test classpath — the Android stub throws on every call.
    testImplementation("org.json:json:20240303")
}
