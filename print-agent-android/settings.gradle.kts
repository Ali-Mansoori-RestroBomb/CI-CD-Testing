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
