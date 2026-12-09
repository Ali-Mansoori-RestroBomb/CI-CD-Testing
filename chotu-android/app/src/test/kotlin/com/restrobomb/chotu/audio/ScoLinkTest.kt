package com.restrobomb.chotu.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScoLinkTest {

    @Test
    fun classifiesTheNegotiatedLink() {
        assertEquals(Band.NARROW_8K, classifyRate(8000))
        assertEquals(Band.WIDE_16K, classifyRate(16000))
        assertEquals(Band.UNKNOWN, classifyRate(44100))
    }

    @Test
    fun narrowbandIsUsableNotFatal() {
        // gen_data.band_limit trains the model on both bandwidths, so an 8 kHz
        // headset degrades accuracy — it must never refuse to run.
        assertTrue(Band.NARROW_8K.usable)
        assertTrue(Band.WIDE_16K.usable)
        assertTrue(Band.UNKNOWN.usable)
    }

    @Test
    fun everyBandReportsItselfForTheFieldLog() {
        // We cannot trust headset spec sheets, so the field tells us which units
        // really negotiate mSBC.
        for (b in Band.values()) assertTrue(b.label.isNotBlank())
        assertTrue(Band.NARROW_8K.label.contains("CVSD"))
        assertTrue(Band.WIDE_16K.label.contains("mSBC"))
    }

    @Test
    fun theModelIsAlwaysFedSixteenKilohertz() {
        // Whatever the link negotiates, the wake model's input rate is fixed —
        // an 8 kHz link is upsampled, never fed through at its own rate.
        assertEquals(16000, MODEL_SAMPLE_RATE)
    }

    @Test
    fun narrowbandNeedsUpsamplingAndWidebandDoesNot() {
        assertTrue(needsUpsample(Band.NARROW_8K))
        assertTrue(!needsUpsample(Band.WIDE_16K))
    }

    @Test
    fun theEarpieceGetsItsChanceBeforeFallingBack() {
        assertTrue(!scoTimedOut(startedAtMs = 0, nowMs = SCO_CONNECT_TIMEOUT_MS - 1, connected = false))
        assertTrue(scoTimedOut(startedAtMs = 0, nowMs = SCO_CONNECT_TIMEOUT_MS, connected = false))
    }

    @Test
    fun aConnectedLinkNeverTimesOut() {
        assertTrue(!scoTimedOut(startedAtMs = 0, nowMs = 60_000, connected = true))
    }
}
