package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PushToTalkTest {
    @Test
    fun silenceAfterAPressMeansAboutToSpeak() {
        val p = PushToTalk(waitMs = 5_000)
        p.startWaiting(0)
        assertEquals(PushToTalk.Frame.WAITING, p.onFrame(speech = false, nowMs = 1_000))
        assertEquals(PushToTalk.Frame.WAITING, p.onFrame(speech = false, nowMs = 4_999))
    }

    @Test
    fun speechMustLastBeforeItCounts() {
        val p = PushToTalk(waitMs = 5_000, speechFramesToStart = 3)
        p.startWaiting(0)
        assertEquals(PushToTalk.Frame.WAITING, p.onFrame(speech = true, nowMs = 100))
        assertEquals(PushToTalk.Frame.WAITING, p.onFrame(speech = true, nowMs = 164))
        assertEquals(PushToTalk.Frame.STARTED, p.onFrame(speech = true, nowMs = 228))
        assertEquals("then the usual silence rule ends it", PushToTalk.Frame.NORMAL, p.onFrame(speech = false, nowMs = 292))
    }

    @Test
    fun aBangIsNotSomeoneTalking() {
        val p = PushToTalk(waitMs = 5_000, speechFramesToStart = 3)
        p.startWaiting(0)
        p.onFrame(speech = true, nowMs = 100)
        p.onFrame(speech = true, nowMs = 164)
        assertEquals(PushToTalk.Frame.WAITING, p.onFrame(speech = false, nowMs = 228))
        assertEquals("the count starts again", PushToTalk.Frame.WAITING, p.onFrame(speech = true, nowMs = 292))
    }

    @Test
    fun anAbandonedWaitDoesNotReachALaterCapture() {
        val p = PushToTalk(waitMs = 5_000)
        p.startWaiting(0)
        p.cancel()
        assertEquals(PushToTalk.Frame.NORMAL, p.onFrame(speech = false, nowMs = 100))
    }

    @Test
    fun nothingSaidIsDropped() {
        val p = PushToTalk(waitMs = 5_000)
        p.startWaiting(0)
        assertEquals(PushToTalk.Frame.NOTHING_SAID, p.onFrame(speech = false, nowMs = 5_000))
        assertEquals("and only once", PushToTalk.Frame.NORMAL, p.onFrame(speech = false, nowMs = 5_100))
    }

    @Test
    fun aWakeWordCaptureIsUntouched() {
        assertEquals(PushToTalk.Frame.NORMAL, PushToTalk().onFrame(speech = false, nowMs = 1_000))
    }

    @Test
    fun aDoubleTapIsOnePress() {
        val p = PushToTalk(debounceMs = 700)
        assertTrue(p.press(10_000))
        assertFalse(p.press(10_300))
        assertTrue(p.press(10_800))
    }

    @Test
    fun theVeryFirstPressCounts() {
        assertTrue(PushToTalk().press(0))
    }
}
