import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Optional release signing, read from a gitignored `keystore.properties` at the
 * android root — the same file the print agent and the TV KDS already use.
 *
 * "Optional" is the important word, and it is the one thing NOT copied from
 * `../tv-kds/build.gradle.kts`. The KDS is a Trusted Web Activity: Chrome matches
 * the APK's signing fingerprint against `.well-known/assetlinks.json`, so a
 * debug-signed KDS is a broken KDS. This module is a plain WebView with no such
 * check, and it goes onto counter tablets before any keystore ceremony happens.
 * A `./gradlew :pos-shell:assembleDebug` APK must therefore be a fully working
 * till, not a degraded one.
 *
 * Consequence to know about before you ship a release build later: debug and
 * release share ONE applicationId (see the debug block below), and Android refuses
 * to upgrade an app across a signing-key change. Moving a tablet from the debug
 * APK to a release APK is uninstall-then-install, and the uninstall clears this
 * app's DataStore — i.e. the operator re-enters the server URL. That is the price
 * of one icon on the counter, which is the thing staff actually need.
 */
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = if (keystorePropsFile.exists()) {
    Properties().apply { load(keystorePropsFile.inputStream()) }
} else null

android {
    namespace = "com.restrobomb.posshell"
    compileSdk = 34

    defaultConfig {
        // Deliberately distinct from com.restrobomb.printagent and com.restrobomb.kds:
        // a counter machine could plausibly run the print agent and the POS shell at once.
        applicationId = "com.restrobomb.posshell"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"

        /**
         * The origin the till loads when the internet is up. One origin, because
         * that is how the deployment is laid out: nginx serves client/dist at
         * app.restrobomb.com and proxies /api/ and /socket.io/ to the API from the
         * same host (docs/nginx-restrobomb-example.conf).
         *
         * Overridable on the setup screen for staging and self-hosted outlets.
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
            // Only when there is actually a keystore. Wiring an empty signingConfig in
            // fails the release build with a confusing "storeFile is null"; a missing
            // keystore should mean "unsigned release", not a broken project.
            if (keystoreProps != null) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isMinifyEnabled = false
            // NO applicationIdSuffix, unlike tv-kds and the print agent. Those suffix so
            // a debug build can sit beside a PAIRED release build without unpairing it.
            // This shell has no pairing to protect, and the debug APK is the one going
            // onto real tablets — a ".debug" package would put a second, differently
            // named icon on the counter the day a release build lands.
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
    implementation("androidx.datastore:datastore-preferences:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // The hub probe (HubProbe.kt) needs a hard connect timeout against a LAN address
    // that may simply not answer. The plan calls for OkHttp; note that its claim that
    // tv-kds "already uses" it is not true — tv-kds hand-rolls HttpURLConnection — so
    // this IS a new dependency for this module, entered deliberately.
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    testImplementation("org.json:json:20240303")
}
