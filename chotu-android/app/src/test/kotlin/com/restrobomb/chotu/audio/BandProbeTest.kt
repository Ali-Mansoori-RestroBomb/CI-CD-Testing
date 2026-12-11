package com.restrobomb.chotu.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class BandProbeTest {
    private val rate = 16_000

    /** A 1024-sample frame of summed sines, [amps] per frequency. */
    private fun frame(vararg tones: Pair<Double, Double>, offset: Int = 0) = FloatArray(1024) { i ->
        tones.sumOf { (hz, amp) -> amp * sin(2 * PI * hz * (i + offset) / rate) }.toFloat()
    }

    private fun run(probe: BandProbe, make: (Int) -> FloatArray): BandProbe.Verdict? {
        var v: BandProbe.Verdict? = null
        for (i in 0 until 100) { v = probe.feed(make(i * 1024)) ?: v; if (v != null) break }
        return v
    }

    @Test
    fun speechWithNothingAbove4kHzIsNarrowband() {
        // What CVSD looks like after Android upsamples it: all energy under 4 kHz.
        val v = run(BandProbe()) { off -> frame(300.0 to 0.2, 1_000.0 to 0.2, 3_000.0 to 0.1, offset = off) }
        assertNotNull(v)
        assertEquals(Band.NARROW_8K, v!!.band)
        assertTrue("share was ${v.highBandShare}", v.highBandShare < 0.01)
    }

    @Test
    fun realEnergyAbove4kHzIsWideband() {
        // mSBC keeps fricatives ("s", "ch") up to ~7 kHz.
        val v = run(BandProbe()) { off -> frame(1_000.0 to 0.2, 5_500.0 to 0.08, offset = off) }
        assertEquals(Band.WIDE_16K, v!!.band)
    }

    @Test
    fun silenceNeverDecides() {
        val p = BandProbe()
        repeat(200) { assertNull(p.feed(FloatArray(1024) { 0.001f })) }
        assertNull(p.verdict)
    }

    @Test
    fun decidesOnceThenStaysQuietUntilReset() {
        val p = BandProbe(framesNeeded = 3)
        val loud = frame(1_000.0 to 0.2)
        assertNull(p.feed(loud)); assertNull(p.feed(loud))
        assertNotNull(p.feed(loud))
        assertNull("already decided", p.feed(loud))
        p.reset()
        assertNull(p.verdict)
    }
}
