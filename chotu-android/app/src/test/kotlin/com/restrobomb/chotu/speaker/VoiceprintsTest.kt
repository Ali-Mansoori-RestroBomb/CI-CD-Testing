package com.restrobomb.chotu.speaker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VoiceprintsTest {
    private fun unit(vararg v: Float): FloatArray {
        val n = kotlin.math.sqrt(v.sumOf { (it * it).toDouble() }).toFloat()
        return FloatArray(v.size) { v[it] / n }
    }

    private val raj = unit(1f, 0f, 0f)
    private val mee = unit(0f, 1f, 0f)

    @Test
    fun aClearMatchIsThatPerson() {
        val id = identify(unit(0.95f, 0.1f, 0f), mapOf("raj" to listOf(Print("sco16k", raj)), "mee" to listOf(Print("sco16k", mee))), "sco16k")
        assertEquals("raj", id.staffId)
    }

    @Test
    fun belowThresholdIsNotSure() {
        val id = identify(unit(0.6f, 0.6f, 0.5f), mapOf("raj" to listOf(Print("sco16k", raj)), "mee" to listOf(Print("sco16k", mee))), "sco16k")
        assertNull("nobody clears 0.70 — ask, don't guess", id.staffId)
    }

    @Test
    fun twoPeopleTooCloseToCallIsNotSure() {
        val a = unit(1f, 0.02f, 0f)
        val b = unit(1f, 0f, 0.02f)
        val id = identify(unit(1f, 0.01f, 0.01f), mapOf("a" to listOf(Print("c", a)), "b" to listOf(Print("c", b))), "c")
        assertNull("both score ~1.0: a coin-toss must not mark an order ready", id.staffId)
    }

    @Test
    fun theSameChannelPrintIsPreferred() {
        // Rajesh's laptop-mic print points elsewhere; his earpiece print matches.
        val prints = mapOf(
            "raj" to listOf(Print("mic16k", mee), Print("sco16k", raj)),
            "mee" to listOf(Print("mic16k", unit(0f, 0f, 1f))),
        )
        assertEquals("raj", identify(raj, prints, "sco16k").staffId)
    }

    @Test
    fun nobodyEnrolledIsNotSure() {
        assertNull(identify(raj, emptyMap(), "sco16k").staffId)
    }

    @Test
    fun anAveragedPrintIsUnitLength() {
        val p = averagePrint(listOf(unit(1f, 0f), unit(0.8f, 0.6f), unit(0.9f, 0.3f)))
        assertEquals(1f, kotlin.math.sqrt(p.sumOf { (it * it).toDouble() }).toFloat(), 1e-5f)
    }

    @Test
    fun printsSurviveStorage() {
        val m = mapOf("raj" to listOf(Print("sco16k", raj)))
        val back = PrintStore.decode(PrintStore.encode(m))
        assertEquals(raj.toList(), back.getValue("raj").first().vector.toList())
        assertEquals(emptyMap<String, List<Print>>(), PrintStore.decode("junk"))
    }
}
