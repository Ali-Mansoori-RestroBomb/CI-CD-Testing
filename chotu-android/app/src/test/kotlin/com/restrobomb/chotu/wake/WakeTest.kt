package com.restrobomb.chotu.wake

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RollingWindowTest {

    @Test
    fun emitsNothingUntilAFullWindowExists() {
        val w = RollingWindow(16000)
        assertNull(w.append(FloatArray(8000)))
        assertNotNull(w.append(FloatArray(8000)))
    }

    @Test
    fun emitsTheMostRecentWindow() {
        val w = RollingWindow(4)
        w.append(floatArrayOf(1f, 2f, 3f, 4f))
        val out = w.append(floatArrayOf(5f, 6f))
        assertArrayEquals(floatArrayOf(3f, 4f, 5f, 6f), out, 0f)
    }

    @Test
    fun aFrameLargerThanTheWindowKeepsOnlyItsTail() {
        val w = RollingWindow(3)
        val out = w.append(floatArrayOf(1f, 2f, 3f, 4f, 5f))
        assertArrayEquals(floatArrayOf(3f, 4f, 5f), out, 0f)
    }

    @Test
    fun staysFullOnceFilled() {
        val w = RollingWindow(4)
        w.append(FloatArray(4))
        assertNotNull(w.append(floatArrayOf(9f)))
    }
}

class WakeGateTest {

    // Semantics must match client/src/pages/owner/voice/wakeGate.js exactly — two
    // clients disagreeing about when to send is a bug nobody would think to look for.

    @Test
    fun neverSendsWhileChotuIsSpeaking() {
        assertFalse(shouldSend(wakeReady = true, awake = true, ttsPlaying = true))
        assertFalse(shouldSend(wakeReady = false, awake = true, ttsPlaying = true))
    }

    @Test
    fun withNoWakeModelItFallsBackToSending() {
        // Total fallback: no model must behave exactly as the pre-wake build did.
        assertTrue(shouldSend(wakeReady = false, awake = false, ttsPlaying = false))
    }

    @Test
    fun withAWakeModelItSendsOnlyWhenAwake() {
        assertFalse(shouldSend(wakeReady = true, awake = false, ttsPlaying = false))
        assertTrue(shouldSend(wakeReady = true, awake = true, ttsPlaying = false))
    }
}

class WakeDeciderTest {

    @Test
    fun aSingleSpikeDoesNotFire() {
        // EMA exists precisely so one noisy frame cannot wake the till.
        val d = WakeDecider(threshold = 0.7f)
        assertFalse(d.observe(1.0f, nowMs = 0))
    }

    @Test
    fun sustainedConfidenceFires() {
        val d = WakeDecider(threshold = 0.7f)
        var fired = false
        var t = 0L
        repeat(10) { fired = fired || d.observe(1.0f, nowMs = t); t += 100 }
        assertTrue(fired)
    }

    @Test
    fun sustainedLowConfidenceNeverFires() {
        val d = WakeDecider(threshold = 0.7f)
        var t = 0L
        repeat(50) { assertFalse(d.observe(0.2f, nowMs = t)); t += 100 }
    }

    @Test
    fun refractoryStopsItFiringTwiceForOnePhrase() {
        val d = WakeDecider(threshold = 0.7f, refractoryMs = 1500)
        var t = 0L
        while (!d.observe(1.0f, nowMs = t)) t += 100
        val firedAt = t
        // Keep feeding certainty; nothing may fire again inside the refractory.
        var again = false
        while (t < firedAt + 1400) { t += 100; again = again || d.observe(1.0f, nowMs = t) }
        assertFalse(again)
    }

    @Test
    fun itCanFireAgainAfterTheRefractoryPasses() {
        val d = WakeDecider(threshold = 0.7f, refractoryMs = 1500)
        var t = 0L
        while (!d.observe(1.0f, nowMs = t)) t += 100
        t += 2000
        var again = false
        repeat(10) { again = again || d.observe(1.0f, nowMs = t); t += 100 }
        assertTrue(again)
    }

    @Test
    fun smoothingMatchesTheWebClient() {
        // smooth = 0.6*smooth + 0.4*p, so one 1.0 frame from rest lands at 0.4.
        val d = WakeDecider(threshold = 0.39f)
        assertTrue("0.4 must clear a 0.39 threshold", d.observe(1.0f, nowMs = 0))
    }

    @Test
    fun exactlyAtThresholdCounts() {
        val d = WakeDecider(threshold = 0.4f)
        assertTrue(d.observe(1.0f, nowMs = 0))
    }

    @Test(timeout = 2000)
    fun firesOnARealEpochClock() {
        // Regression: seeding lastFire with Long.MIN_VALUE made `nowMs - lastFire`
        // overflow negative for any epoch timestamp, so the refractory check never
        // passed and the wake word could NEVER fire on a device — while small
        // test timestamps hid it completely.
        val d = WakeDecider(threshold = 0.7f)
        var t = 1_760_000_000_000L // a plausible System.currentTimeMillis()
        var fired = false
        repeat(20) { fired = fired || d.observe(1.0f, nowMs = t); t += 100 }
        assertTrue("must fire with real epoch timestamps", fired)
    }

    @Test(timeout = 2000)
    fun theFirstWakeIsNotBlockedByTheRefractory() {
        val d = WakeDecider(threshold = 0.7f, refractoryMs = 1500)
        var t = 0L
        var fired = false
        repeat(20) { fired = fired || d.observe(1.0f, nowMs = t); t += 100 }
        assertTrue("nothing has fired yet, so nothing to be refractory against", fired)
    }
}
