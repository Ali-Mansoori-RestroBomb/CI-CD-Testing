package com.restrobomb.chotu.wake

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeSession(var probability: Float = 0f) : WakeSession {
    var inferCalls = 0
    var lastWindowSize = 0
    override fun infer(window: FloatArray): Float {
        inferCalls++
        lastWindowSize = window.size
        return probability
    }
    override fun close() = Unit
}

class WakeEngineTest {

    private fun engine(
        session: WakeSession,
        threshold: Float = 0.7f,
        onWake: () -> Unit = {},
    ) = WakeEngine(
        session = session,
        windowSamples = 16000,
        threshold = threshold,
        onWake = onWake,
    )

    @Test
    fun doesNotInferUntilAFullWindowHasArrived() {
        val s = FakeSession()
        val e = engine(s)
        e.feed(FloatArray(8000), nowMs = 0)
        assertEquals(0, s.inferCalls)
        e.feed(FloatArray(8000), nowMs = 100)
        assertEquals(1, s.inferCalls)
    }

    @Test
    fun feedsTheModelExactlyOneWindowOfRawPcm() {
        // The log-mel is baked into the ONNX graph, so the model takes raw samples.
        // Handing it anything else is the front-end mismatch the e2e export removed.
        val s = FakeSession()
        engine(s).feed(FloatArray(16000), nowMs = 0)
        assertEquals(16000, s.lastWindowSize)
    }

    @Test
    fun firesOnSustainedConfidence() {
        var woke = false
        val s = FakeSession(probability = 1.0f)
        val e = engine(s, onWake = { woke = true })
        var t = 1_760_000_000_000L
        repeat(10) { e.feed(FloatArray(16000), nowMs = t); t += 100 }
        assertTrue(woke)
    }

    @Test
    fun staysQuietOnAmbientNoise() {
        var woke = false
        val s = FakeSession(probability = 0.1f)
        val e = engine(s, onWake = { woke = true })
        var t = 1_760_000_000_000L
        repeat(50) { e.feed(FloatArray(16000), nowMs = t); t += 100 }
        assertFalse(woke)
    }

    @Test
    fun anInferenceFailureDoesNotKillTheStream() {
        // A model error must degrade to "not hearing", never crash the service —
        // the earpiece going quiet is survivable, the shift losing its POS is not.
        val bad = object : WakeSession {
            override fun infer(window: FloatArray): Float = throw IllegalStateException("boom")
            override fun close() = Unit
        }
        val e = engine(bad)
        e.feed(FloatArray(16000), nowMs = 0)
        e.feed(FloatArray(16000), nowMs = 100)
    }

    @Test
    fun readyIsFalseWhenThereIsNoSession() {
        // No model → WakeGate.shouldSend falls back to sending, exactly as before
        // the wake word existed.
        assertFalse(WakeEngine(session = null, windowSamples = 16000, threshold = 0.7f) {}.ready)
        assertTrue(engine(FakeSession()).ready)
    }
}
