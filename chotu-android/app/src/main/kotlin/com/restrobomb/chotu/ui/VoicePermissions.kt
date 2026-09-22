package com.restrobomb.chotu.ui

import android.Manifest

/**
 * The runtime permissions Chotu asks for before its voice service starts.
 *
 * Declaring them in the manifest is not enough: on Android 6+ they must be
 * requested from an Activity, and a service cannot show that prompt. Without
 * this the service ran on a microphone it was never allowed to open — silence,
 * no error — and on Android 14 a microphone foreground service without
 * RECORD_AUDIO is a crash.
 */
object VoicePermissions {

    /** Everything worth asking for on this OS version. */
    fun required(sdk: Int): List<String> = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        // The earpiece: routing audio to a Bluetooth headset needs this from Android 12.
        if (sdk >= 31) add(Manifest.permission.BLUETOOTH_CONNECT)
        // The "Chotu is listening" status notification, from Android 13.
        if (sdk >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }

    /** Voice can start only with the microphone; the rest degrade, they do not block. */
    fun canStart(isGranted: (String) -> Boolean): Boolean = isGranted(Manifest.permission.RECORD_AUDIO)
}
