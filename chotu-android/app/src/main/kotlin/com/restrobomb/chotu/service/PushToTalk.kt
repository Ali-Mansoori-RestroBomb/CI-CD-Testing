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
) {
    enum class Frame {
        /** Not a press-started capture, or speech has begun: the usual silence rules apply. */
        NORMAL,
        /** Still waiting for the first word: silence does not count. */
        WAITING,
        /** Nobody spoke. Drop what was captured. */
        NOTHING_SAID,
    }

    private var waitingUntil = 0L
    private var lastPressAt = Long.MIN_VALUE / 2

    /** @return true if this press counts: a bounce or a double tap is one press. */
    fun press(nowMs: Long): Boolean {
        if (nowMs - lastPressAt < debounceMs) return false
        lastPressAt = nowMs
        return true
    }

    fun startWaiting(nowMs: Long) {
        waitingUntil = nowMs + waitMs
    }

    /** [speech]: this frame is the person talking, not silence and not Chotu's own ack. */
    fun onFrame(speech: Boolean, nowMs: Long): Frame {
        if (waitingUntil == 0L) return Frame.NORMAL
        if (speech) {
            waitingUntil = 0L
            return Frame.NORMAL
        }
        if (nowMs >= waitingUntil) {
            waitingUntil = 0L
            return Frame.NOTHING_SAID
        }
        return Frame.WAITING
    }
}
