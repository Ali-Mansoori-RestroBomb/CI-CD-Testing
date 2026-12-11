package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Test

class GuestCaptureGateTest {
    @Test
    fun startsOnlyWhenTheWakeEngineIsReadyAndTheWindowIsOpen() {
        assertEquals(true, shouldStartGuestCapture(wakeReady = true, windowOpen = true))
        assertEquals(false, shouldStartGuestCapture(wakeReady = true, windowOpen = false))
        assertEquals(false, shouldStartGuestCapture(wakeReady = false, windowOpen = true))
        assertEquals(false, shouldStartGuestCapture(wakeReady = false, windowOpen = false))
    }
}
