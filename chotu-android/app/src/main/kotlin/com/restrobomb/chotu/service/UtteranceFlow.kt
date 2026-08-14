package com.restrobomb.chotu.service

import com.restrobomb.chotu.wake.shouldSend

/**
 * Decides which captured speech actually reaches the server.
 *
 * This is the addressing rule from the S0 spec, on the device: one wake
 * authorises ONE utterance. Without that, a single "Suno Chotu" would leave the
 * mic open to everything said afterwards — the 22-second-window leak that made
 * guest chat execute as commands, which is the whole reason per-command wake
 * exists.
 *
 * It is also the cost boundary. Only utterances that clear this gate are sent to
 * STT, so ambient conversation is never transcribed and never billed.
 */
class UtteranceFlow(
    private val post: (FloatArray) -> Unit,
    private val armedMs: Long = 8_000,
    private val isWakeReady: () -> Boolean,
    private val isSpeaking: () -> Boolean,
) {
    private var armedUntil = 0L
    private var armed = false

    fun onWake(nowMs: Long) {
        armed = true
        armedUntil = nowMs + armedMs
    }

    fun onSpeechEnd(pcm: FloatArray, nowMs: Long) {
        if (pcm.isEmpty()) return

        val wakeReady = isWakeReady()
        val awake = armed && nowMs <= armedUntil
        // Same three-way rule as the web client's wakeGate.js, so the phone and the
        // tablet cannot disagree about when Chotu is listening.
        if (!shouldSend(wakeReady = wakeReady, awake = awake, ttsPlaying = isSpeaking())) return

        // Consume the arming: one wake, one utterance.
        armed = false
        post(pcm)
    }
}
