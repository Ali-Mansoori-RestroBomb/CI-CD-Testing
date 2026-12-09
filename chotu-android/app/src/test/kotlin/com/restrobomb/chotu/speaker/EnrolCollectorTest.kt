package com.restrobomb.chotu.speaker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class EnrolCollectorTest {
    private val speech = FloatArray(1024) { 0.1f }
    private val quiet = FloatArray(1024) { 0.001f }

    @Test
    fun collectsThreeClipsOfSpeechOnly() {
        val c = EnrolCollector(clipSamples = 2048, clips = 3)
        var out: List<FloatArray>? = null
        repeat(10) { c.feed(quiet) }
        assertEquals("silence adds nothing", 0, c.clipsDone)
        for (i in 0 until 6) { out = c.feed(speech) ?: out }
        assertNotNull(out)
        assertEquals(3, out!!.size)
        assertEquals(2048, out[0].size)
    }

    @Test
    fun staysQuietOnceComplete() {
        val c = EnrolCollector(clipSamples = 1024, clips = 1)
        assertNotNull(c.feed(speech))
        assertNull(c.feed(speech))
    }
}
