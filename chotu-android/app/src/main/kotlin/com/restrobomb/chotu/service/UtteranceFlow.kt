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
    /** F6 (#176): un-addressed speech inside an open guest window. */
    private val postGuest: (FloatArray) -> Unit = {},
    private val isGuestWindowOpen: () -> Boolean = { false },
) {
    private var armedUntil = 0L
    private var armed = false

    fun onWake(nowMs: Long) {
        armed = true
        armedUntil = nowMs + armedMs
    }

    /** The capture this arming belonged to was abandoned. */
    fun disarm() {
        armed = false
    }

    /**
     * The person started answering a question Chotu just asked. Arms exactly like
     * a wake — one answer, one utterance — because in that window the addressee is
     * already unambiguous (S0 spec: no wake word needed right after an ask).
     */
    fun onReplyStart(nowMs: Long) = onWake(nowMs)

    /**
     * [heardChotu]: Chotu's own voice was playing during this capture, so the
     * transcript would contain its whisper. Un-addressed, that is an echo, not a guest.
     */
    fun onSpeechEnd(pcm: FloatArray, nowMs: Long, heardChotu: Boolean = false) {
        if (pcm.isEmpty()) return

        val wakeReady = isWakeReady()
        val awake = armed && nowMs <= armedUntil
        val speaking = isSpeaking()

        // F6: inside a guest window, speech nobody addressed to Chotu is the GUEST
        // asking the captain. Only when the wake engine is ready — without it the
        // phone cannot tell addressed from not, and the fallback below stands.
        if (wakeReady && !awake && !speaking && isGuestWindowOpen()) {
            if (!heardChotu) postGuest(pcm)
            return
        }

        // Same three-way rule as the web client's wakeGate.js, so the phone and the
        // tablet cannot disagree about when Chotu is listening.
        if (!shouldSend(wakeReady = wakeReady, awake = awake, ttsPlaying = speaking)) {
            // The arming belonged to this capture. Left standing, the next speech overheard
            // inside a guest window would be sent as a command.
            armed = false
            return
        }

        // Consume the arming: one wake, one utterance.
        armed = false
        post(pcm)
    }
}
