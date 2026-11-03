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
    fun once_speech_starts_the_usual_silence_rule_ends_it() {
        val p = PushToTalk(waitMs = 5_000)
        p.startWaiting(0)
        assertEquals(PushToTalk.Frame.NORMAL, p.onFrame(speech = true, nowMs = 1_000))
        assertEquals(PushToTalk.Frame.NORMAL, p.onFrame(speech = false, nowMs = 1_100))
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
