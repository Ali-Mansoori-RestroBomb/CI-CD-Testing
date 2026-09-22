package com.restrobomb.chotu.service

/**
 * Hears the answer to a question Chotu just asked — without the wake word.
 *
 * The S0 rule is that right after Chotu asks, the addressee is unambiguous, so
 * "ho gaya" needs no "Suno Chotu" first. The server always honoured that; the
 * phone never did — it only recorded after a wake, so an answer arrived as
 * whatever slice a misfiring wake model happened to catch ("5 * 6" for
 * "ho gaya hai, tayyar hai", on a real device).
 *
 * Pure (no Android types) so the timing rules are unit-tested:
 *  - opens when a question whisper arrives, for its replyWindowSec;
 *  - never triggers while Chotu is speaking, nor for [echoGuardMs] after — the
 *    tail of its own voice in the earpiece must not count as an answer;
 *  - speech onset = [onsetFrames] consecutive frames above [onsetRms];
 *  - keeps [preRollFrames] of recent audio so the first syllable is not lost;
 *  - ONE answer per question, like one wake per utterance.
 */
class ReplyListener(
    private val preRollFrames: Int = 8,
    private val onsetRms: Double = 0.02,
    private val onsetFrames: Int = 2,
    private val echoGuardMs: Long = 300,
) {
    private var openUntil = 0L
    private var loudRun = 0
    private var lastSpeakingAt = Long.MIN_VALUE / 2
    private val recent = ArrayDeque<FloatArray>()

    fun open(nowMs: Long, windowMs: Long) {
        openUntil = nowMs + windowMs
        loudRun = 0
    }

    fun isOpen(nowMs: Long): Boolean = nowMs <= openUntil

    /**
     * Feed every mic frame. Returns the pre-roll (oldest first, including this
     * frame) the moment an answer starts; null otherwise. Firing closes the window.
     */
    fun feed(frame: FloatArray, nowMs: Long, chotuSpeaking: Boolean): List<FloatArray>? {
        recent.addLast(frame)
        while (recent.size > preRollFrames) recent.removeFirst()

        if (chotuSpeaking) {
            lastSpeakingAt = nowMs
            loudRun = 0
            return null
        }
        if (!isOpen(nowMs) || nowMs - lastSpeakingAt < echoGuardMs) {
            loudRun = 0
            return null
        }
        loudRun = if (rms(frame) >= onsetRms) loudRun + 1 else 0
        if (loudRun < onsetFrames) return null

        openUntil = 0L
        loudRun = 0
        return recent.toList()
    }

    private fun rms(frame: FloatArray): Double {
        if (frame.isEmpty()) return 0.0
        var sum = 0.0
        for (v in frame) sum += v * v
        return kotlin.math.sqrt(sum / frame.size)
    }
}
