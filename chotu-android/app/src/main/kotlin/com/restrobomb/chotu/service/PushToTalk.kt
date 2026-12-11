package com.restrobomb.chotu.service

/**
 * The listening window a button press opens. Unlike a wake word, a press comes BEFORE the
 * person starts talking, so the silence right after it means "about to speak", not "done".
 * Without this the capture ended on that silence and sent nothing useful.
 *
 * If nobody speaks in time the capture is dropped, not sent: a pocket press should not cost
 * a speech-to-text call or reach the order.
 */
class PushToTalk(
    private val waitMs: Long = 5_000,
    private val debounceMs: Long = 700,
    /** About 200 ms of sound in a row: a door bang or a cough is not someone talking. */
    private val speechFramesToStart: Int = 3,
) {
    enum class Frame {
        /** Not a press-started capture, or speech is under way: the usual silence rules apply. */
        NORMAL,
        /** Still waiting for the first word: silence does not count. */
        WAITING,
        /** The person has started talking: only now is this addressed to Chotu. */
        STARTED,
        /** Nobody spoke. Drop what was captured. */
        NOTHING_SAID,
    }

    private var waitingUntil = 0L
    private var speechFrames = 0
    private var lastPressAt = Long.MIN_VALUE / 2

    /** @return true if this press counts: a bounce or a double tap is one press. */
    fun press(nowMs: Long): Boolean {
        if (nowMs - lastPressAt < debounceMs) return false
        lastPressAt = nowMs
        return true
    }

    fun startWaiting(nowMs: Long) {
        waitingUntil = nowMs + waitMs
        speechFrames = 0
    }

    /** The capture was abandoned. A later wake-word capture must not inherit this wait. */
    fun cancel() {
        waitingUntil = 0L
        speechFrames = 0
    }

    /** [speech]: this frame is the person talking, not silence and not Chotu's own ack. */
    fun onFrame(speech: Boolean, nowMs: Long): Frame {
        if (waitingUntil == 0L) return Frame.NORMAL
        speechFrames = if (speech) speechFrames + 1 else 0
        if (speechFrames >= speechFramesToStart) {
            cancel()
            return Frame.STARTED
        }
        if (nowMs >= waitingUntil) {
            cancel()
            return Frame.NOTHING_SAID
        }
        return Frame.WAITING
    }
}
