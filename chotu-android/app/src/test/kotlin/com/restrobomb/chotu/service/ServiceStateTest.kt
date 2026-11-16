package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceStateTest {

    @Test
    fun everyStateHasHumanReadableNotificationText() {
        val states = listOf(
            ServiceState.Idle,
            ServiceState.Connecting,
            ServiceState.Listening,
            ServiceState.Muted,
            ServiceState.Failed("no headset"),
        )
        states.forEach { assertTrue(notificationTextFor(it).isNotBlank()) }
    }

    @Test
    fun failureTextSaysWhy() {
        // The notification is the only surface a staff member sees — the phone is in
        // an apron. "Chotu" alone is indistinguishable from working.
        assertTrue(notificationTextFor(ServiceState.Failed("no headset")).contains("no headset"))
    }

    @Test
    fun listeningIsDistinctFromMuted() {
        assertNotEquals(
            notificationTextFor(ServiceState.Listening),
            notificationTextFor(ServiceState.Muted),
        )
    }

    @Test
    fun idleReadsAsOffNotAsWorking() {
        assertTrue(notificationTextFor(ServiceState.Idle).contains("off", ignoreCase = true))
    }

    @Test
    fun listeningNamesTheWakePhraseSoStaffKnowWhatToSay() {
        assertTrue(notificationTextFor(ServiceState.Listening).contains("Suno Chotu"))
    }

    @Test
    fun onlyListeningCountsAsActuallyHearing() {
        assertEquals(true, ServiceState.Listening.isHearing)
        assertEquals(true, ServiceState.ListeningOnPhone().isHearing)
        assertEquals(false, ServiceState.Muted.isHearing)
        assertEquals(false, ServiceState.Connecting.isHearing)
        assertEquals(false, ServiceState.Failed("x").isHearing)
        assertEquals(false, ServiceState.Idle.isHearing)
    }

    @Test
    fun noEarpieceSaysWhatIsMissingAndThatChotuStillWorks() {
        val loud = notificationTextFor(ServiceState.ListeningOnPhone(loud = true))
        assertTrue(loud.contains("No earpiece"))
        assertTrue(loud.contains("loudspeaker"))
        assertTrue(notificationTextFor(ServiceState.ListeningOnPhone(loud = false)).contains("call speaker"))
        assertTrue(notificationTextFor(ServiceState.ListeningOnPhone(loud = true, chosen = true)).contains("Loudspeaker mode"))
    }
}
