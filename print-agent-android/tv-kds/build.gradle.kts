import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Release signing, read from a gitignored `keystore.properties` at the repo's
 * android root — the same file and the same mechanism the print agent already
 * uses (see ../app/build.gradle.kts and ../keystore.properties.example).
 *
 * Unlike the print agent, this module NEEDS release signing to work at all:
 * Digital Asset Links match the APK's signing-certificate SHA-256 against
 * `.well-known/assetlinks.json` on the board's origin. A debug-signed build has
 * a different fingerprint, so the TWA falls back to showing a URL bar.
 *
 * Losing the keystore means a new fingerprint, a new assetlinks.json, and a
 * reinstall on every paired TV.
 */
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = if (keystorePropsFile.exists()) {
    Properties().apply { load(keystorePropsFile.inputStream()) }
} else null

android {
    namespace = "com.restrobomb.kds"
    compileSdk = 34

    defaultConfig {
        // Deliberately distinct from com.restrobomb.printagent: one device can run both.
        applicationId = "com.restrobomb.kds"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"

        /**
         * The origin the TV talks to, for BOTH the pairing claim
         * (<origin>/api/v1/kds/pair/claim) and the board (<origin>/kitchen).
         *
         * One origin, not two, because that is how the deployment is actually
         * laid out: nginx serves client/dist at app.restrobomb.com and proxies
         * /api/ and /socket.io/ to the API from the same host
         * (docs/nginx-restrobomb-example.conf). It is also what Digital Asset
         * Links require — the fingerprint is checked against the origin the TWA
         * opens, so board and asset-links must share a host.
         *
         * Overridable on the pairing screen for staging / self-hosted outlets.
         */
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://app.restrobomb.com\"")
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
            isMinifyEnabled = true
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isMinifyEnabled = false
            // A debug build is a DIFFERENT app to Android, so it can sit beside a
            // paired release build on the same TV without unpairing it.
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        viewBinding = true
        buildConfig = true
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.8.4")
    implementation("androidx.datastore:datastore-preferences:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Trusted Web Activity. androidbrowserhelper is Google's maintained wrapper over
    // androidx.browser: it binds the CustomTabsService, waits for the session and only
    // then launches — the sequence a hand-rolled TrustedWebActivityIntentBuilder call
    // gets subtly wrong (launching before the session binds silently degrades to a
    // plain Custom Tab, i.e. a URL bar on the wall).
    implementation("androidx.browser:browser:1.8.0")
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.5.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    testImplementation("org.json:json:20240303")
}
