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
// The Android TV KDS shell. A separate module (and a separate applicationId) so a
// device could run both: the counter tablet prints, the kitchen TV displays.
include(":tv-kds")
// The counter/captain POS shell. A plain WebView, NOT a Trusted Web Activity like
// :tv-kds — a TWA needs HTTPS plus Digital Asset Links and therefore cannot load
// http://192.168.x.x, which is the whole point of the offline hub.
include(":pos-shell")
// The staff attendance shell: a WebView on /staff-app with native location (mock
// detection) and an FCM token behind a JavaScript bridge.
include(":staff-app")
