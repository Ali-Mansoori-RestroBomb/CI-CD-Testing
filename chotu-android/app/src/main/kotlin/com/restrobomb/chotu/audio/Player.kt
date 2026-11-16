package com.restrobomb.chotu.audio

import com.restrobomb.chotu.service.Whisper

/**
 * Chotu's one mouth.
 *
 * Lines are played strictly one at a time and in order: two overlapping in an
 * earpiece is unintelligible, and a swallowed "table 4 ready" is worse than a
 * late one.
 *
 * Two sources, matching server/src/services/voice/lines.js:
 *  - `device` — a fixed phrase pre-rendered ONCE with Bulbul and bundled with the
 *    app. Free at the point of use, instant, and it still works when the kitchen
 *    wifi drops. Deliberately not the device's own TTS engine: same cost, but a
 *    different and more robotic voice on the lines staff hear most often.
 *  - `tts` — base64 audio from the server, for lines carrying real content.
 *
 * [onSpeakingChanged] drives the own-echo guard. While Chotu is talking,
 * WakeGate.shouldSend must see ttsPlaying=true, or the mic hears him and acts on
 * his own words.
 */
class Player(
    private val playClip: (String) -> Unit,
    private val hasAsset: (String) -> Boolean,
    private val onSpeakingChanged: (Boolean) -> Unit = {},
    /** Cuts the clip playing right now short (AudioOut.stopNow). */
    private val stopClip: () -> Unit = {},
) {
    @Volatile
    var isSpeaking: Boolean = false
        private set

    private val queue = ArrayDeque<Whisper>()
    private var draining = false

    /** @return true if something was actually spoken. */
    fun play(whisper: Whisper): Boolean {
        synchronized(queue) {
            queue.addLast(whisper)
            if (draining) return true
            draining = true
        }
        var spokeAnything = false
        try {
            while (true) {
                val next = synchronized(queue) { queue.removeFirstOrNull() } ?: break
                spokeAnything = speak(next) || spokeAnything
            }
        } finally {
            synchronized(queue) { draining = false }
        }
        return spokeAnything
    }

    /**
     * #267 barge-in: a captain said "Suno Chotu" while Chotu was talking. Stop the line
     * mid-word and drop everything queued behind it — the captain's new command comes
     * first, and lines about the old one would only talk over the answer to it.
     *
     * Called from the mic thread while [play] blocks on the playback thread.
     * @return true if there was anything to stop.
     */
    fun interrupt(): Boolean {
        val dropped = synchronized(queue) {
            val n = queue.size
            queue.clear()
            n
        }
        if (!isSpeaking && dropped == 0) return false
        if (isSpeaking) stopClip()
        return true
    }

    private fun speak(whisper: Whisper): Boolean {
        val tag = when (whisper.mode) {
            "device" -> if (hasAsset(whisper.lineId)) "asset:${whisper.lineId}" else null
            "tts" -> if (whisper.audio != null) "audio:${whisper.lineId}" else null
            // A clip cached on the phone — the person's name on a shared phone.
            "file" -> "file:${whisper.lineId}"
            else -> null
        } ?: return false // never pretend to have spoken — the caller may need to retry

        setSpeaking(true)
        try {
            playClip(tag)
        } finally {
            setSpeaking(false)
        }
        return true
    }

    private fun setSpeaking(value: Boolean) {
        if (isSpeaking == value) return
        isSpeaking = value
        onSpeakingChanged(value)
    }
}
