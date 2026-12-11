package com.restrobomb.chotu.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoicePermissionsTest {

    @Test
    fun android13AsksForMicBluetoothAndNotifications() {
        assertEquals(
            listOf("android.permission.RECORD_AUDIO", "android.permission.BLUETOOTH_CONNECT", "android.permission.POST_NOTIFICATIONS"),
            VoicePermissions.required(33),
        )
    }

    @Test
    fun android11HasNoBluetoothOrNotificationPrompt() {
        assertEquals(listOf("android.permission.RECORD_AUDIO"), VoicePermissions.required(30))
    }

    @Test
    fun voiceStartsOnlyWithTheMicrophone() {
        assertTrue(VoicePermissions.canStart { it == "android.permission.RECORD_AUDIO" })
        // Bluetooth and notifications granted but no mic: still no start.
        assertFalse(VoicePermissions.canStart { it != "android.permission.RECORD_AUDIO" })
    }
}
