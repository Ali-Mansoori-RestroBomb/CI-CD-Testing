package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplyListenerTest {
    private val loud = FloatArray(1024) { 0.1f }
    private val quiet = FloatArray(1024) { 0.001f }

    @Test
    fun anAnswerInsideTheWindowIsHeardWithoutAWakeWord() {
        val r = ReplyListener(onsetFrames = 2)
        r.open(nowMs = 0, windowMs = 90_000)
        assertNull(r.feed(loud, 1_000, chotuSpeaking = false))
        assertNotNull(r.feed(loud, 1_064, chotuSpeaking = false))
    }

    @Test
    fun nothingIsHeardWhenNoQuestionWasAsked() {
        val r = ReplyListener()
        repeat(10) { assertNull(r.feed(loud, 1_000L + it * 64, chotuSpeaking = false)) }
    }

    @Test
    fun theWindowCloses() {
        val r = ReplyListener()
        r.open(0, 90_000)
        assertFalse(r.isOpen(90_001))
        assertNull(r.feed(loud, 90_100, false))
        assertNull(r.feed(loud, 90_164, false))
    }

    @Test
    fun chotusOwnVoiceIsNeverTakenAsTheAnswer() {
        val r = ReplyListener(echoGuardMs = 300)
        r.open(0, 90_000)
        repeat(20) { assertNull(r.feed(loud, 100L + it * 64, chotuSpeaking = true)) }
        // Stopped at ~1316 ms: the echo tail right after must not count either.
        assertNull(r.feed(loud, 1_400, false))
        assertNull(r.feed(loud, 1_464, false))
        // Past the guard, a real answer is heard.
        assertNull(r.feed(loud, 1_700, false))
        assertNotNull(r.feed(loud, 1_764, false))
    }

    @Test
    fun quietRoomDoesNotTrigger() {
        val r = ReplyListener()
        r.open(0, 90_000)
        repeat(50) { assertNull(r.feed(quiet, 1_000L + it * 64, false)) }
        assertTrue(r.isOpen(5_000))
    }

    @Test
    fun oneAnswerPerQuestion() {
        val r = ReplyListener(onsetFrames = 1)
        r.open(0, 90_000)
        assertNotNull(r.feed(loud, 1_000, false))
        assertFalse("firing closes the window", r.isOpen(1_001))
        assertNull(r.feed(loud, 1_064, false))
    }

    @Test
    fun theFirstSyllableIsKeptAsPreRoll() {
        val r = ReplyListener(preRollFrames = 4, onsetFrames = 2)
        r.open(0, 90_000)
        r.feed(quiet, 1_000, false)
        r.feed(quiet, 1_064, false)
        r.feed(loud, 1_128, false)
        val pre = r.feed(loud, 1_192, false)!!
        assertEquals(4, pre.size)
        assertEquals(0.001f, pre.first()[0], 1e-6f)
    }
}
