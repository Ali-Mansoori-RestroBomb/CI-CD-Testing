# The shell is a WebView host with no reflection-driven surfaces of its own.
# Keep any @JavascriptInterface members intact if one is ever added — R8 would
# otherwise rename the very methods the page calls by name.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# OkHttp ships its own consumer rules; these two silence its optional-dependency
# warnings under R8 without weakening anything it actually needs.
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**

# Firebase / Play services ship consumer rules.
