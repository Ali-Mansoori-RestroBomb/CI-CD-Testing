import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    // The google-services plugin is applied conditionally at the bottom of this file.
    id("com.google.gms.google-services") apply false
}

/**
 * Optional release signing from the gitignored android-root `keystore.properties`,
 * same as :pos-shell. A missing keystore means an unsigned release, not a broken build.
 */
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = if (keystorePropsFile.exists()) {
    Properties().apply { load(keystorePropsFile.inputStream()) }
} else null

android {
    namespace = "com.restrobomb.staff"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.restrobomb.staff"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"

        /**
         * The DASHBOARD origin: the staff screens are served by the dashboard client at
         * `<origin>/staff-app`. The API lives on the same origin (nginx proxies /api/ --
         * docs/nginx-restrobomb-example.conf), which is why the update check reuses this
         * one value, exactly as :pos-shell does. Debug builds only may point elsewhere
         * with `-PstaffServerUrl=https://...`; release always uses this default.
         */
        buildConfigField("String", "SERVER_URL", "\"https://app.restrobomb.com\"")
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
            if (keystoreProps != null) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isMinifyEnabled = false
            versionNameSuffix = "-debug"
            (project.findProperty("staffServerUrl") as String?)?.let {
                buildConfigField("String", "SERVER_URL", "\"$it\"")
            }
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
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // WebMessageListener: an origin-scoped bridge instead of a global JavascriptInterface.
    implementation("androidx.webkit:webkit:1.11.0")

    // Native location (mock detection) and the FCM token. Both are always compiled in;
    // without google-services.json Firebase never initialises, and StaffPush treats
    // that as "no token" rather than crashing.
    implementation("com.google.android.gms:play-services-location:21.3.0")
    implementation(platform("com.google.firebase:firebase-bom:33.1.2"))
    implementation("com.google.firebase:firebase-messaging")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

// google-services.json is per-Firebase-project and is not in the repo. The plugin
// fails the build when the file is missing, so apply it only when it is present.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}
