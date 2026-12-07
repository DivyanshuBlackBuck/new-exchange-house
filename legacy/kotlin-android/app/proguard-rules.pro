# Keep line numbers for readable Crashlytics stack traces.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# kotlinx.serialization (backup files, sync payloads)
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keep,includedescriptorclasses class com.newexchangehouse.**$$serializer { *; }
-keepclassmembers class com.newexchangehouse.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
