# The TWA shell has almost no surface to keep: no reflection, no JSON binding by
# field name (org.json is read key-by-key), no Parcelable/Serializable of our own.
# androidx.browser and androidbrowserhelper ship their own consumer rules.
#
# The activities are named in AndroidManifest.xml, which R8 already treats as roots.
-keepattributes SourceFile,LineNumberTable
