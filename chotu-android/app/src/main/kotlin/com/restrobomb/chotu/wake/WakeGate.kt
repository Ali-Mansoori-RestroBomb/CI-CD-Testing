package com.restrobomb.chotu.wake

/**
 * Pure decision for whether an utterance should be sent to STT.
 *
 * Mirrors client/src/pages/owner/voice/wakeGate.js EXACTLY. Two clients
 * disagreeing about when to send would be a bug nobody thinks to look for —
 * it would present as "the phone behaves differently from the tablet".
 *
 *   ttsPlaying → never (echo guard: the mic must not hear Chotu and act on it)
 *   !wakeReady → always (FALLBACK: exactly the pre-wake behaviour)
 *   wakeReady  → only while awake (the on-device wake gated the send)
 */
fun shouldSend(wakeReady: Boolean, awake: Boolean, ttsPlaying: Boolean): Boolean {
    if (ttsPlaying) return false
    if (!wakeReady) return true
    return awake
}

/**
 * Rolling PCM window: append incoming frames, emit the latest [windowSamples]
 * once full. Mirrors pushFrame() in wakeWord.js — shift left, append newest at
 * the end, and for an oversized frame keep only its tail.
 */
class RollingWindow(private val windowSamples: Int) {
    private val buf = FloatArray(windowSamples)
    private var filled = 0

    fun append(pcm: FloatArray): FloatArray? {
        val n = pcm.size
        if (n >= windowSamples) {
            pcm.copyInto(buf, 0, n - windowSamples, n)
            filled = windowSamples
        } else {
            buf.copyInto(buf, 0, n, windowSamples)          // shift left by n
            pcm.copyInto(buf, windowSamples - n, 0, n)      // newest at the end
            filled = minOf(windowSamples, filled + n)
        }
        return if (filled >= windowSamples) buf else null
    }
}

/**
 * Turns a stream of per-window probabilities into wake events.
 *
 * Kept separate from the ONNX session so the whole firing policy is testable
 * without a model or a microphone — which matters, because this policy is where
 * false wakes come from, and false wakes in a kitchen are what make staff pull
 * the earpiece out.
 *
 * Constants match the web client: EMA 0.6/0.4 to kill single-frame spikes, and a
 * 1500 ms refractory so one spoken phrase cannot fire twice.
 */
class WakeDecider(
    private val threshold: Float,
    private val refractoryMs: Long = 1500,
) {
    private var smooth = 0f
    private var lastFire = 0L
    // Tracked explicitly rather than seeding lastFire with a sentinel. A
    // Long.MIN_VALUE sentinel makes `nowMs - lastFire` OVERFLOW to a negative
    // number for any real epoch clock, so the refractory check never passes and
    // the wake word can never fire — silently, and only on a real device, since
    // the web client's clock starts near zero and hides it.
    private var hasFired = false

    /** @return true when this observation should wake Chotu. */
    fun observe(probability: Float, nowMs: Long): Boolean {
        smooth = 0.6f * smooth + 0.4f * probability
        val outsideRefractory = !hasFired || nowMs - lastFire > refractoryMs
        if (smooth >= threshold && outsideRefractory) {
            lastFire = nowMs
            hasFired = true
            smooth = 0f
            return true
        }
        return false
    }

    fun reset() {
        smooth = 0f
        lastFire = 0L
        hasFired = false
    }
}
