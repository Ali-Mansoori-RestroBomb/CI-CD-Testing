# The WebView shell has almost no surface to keep: no reflection, no JSON binding by
# field name (org.json is read key-by-key), no Parcelable/Serializable of our own.
#
# The activities are named in AndroidManifest.xml, which R8 already treats as roots.
-keepattributes SourceFile,LineNumberTable

# The page calls RbKds.alive() by name through the JS bridge; R8 would rename or strip it.
-keepclassmembers class com.restrobomb.kds.KdsActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
