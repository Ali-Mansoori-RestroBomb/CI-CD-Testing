package com.restrobomb.chotu.service

/**
 * F6 (#176): the stretch between "table chalu kar do" and the punch when Chotu
 * listens without the wake word, for what the GUEST asks the captain.
 *
 * The wake word is the cost boundary (see UtteranceFlow). This window replaces it
 * for a bounded time, which is what makes guest-assist affordable — so the
 * deadline is fixed at opening and never slides. Opened only when the server says
 * so (the store's flag), closed by the punch, a cancel, the server's close event,
 * or the deadline.
 *
 * Pure and synchronised: the mic thread, the IO poster and the socket thread all
 * touch it.
 */
class GuestWindow {
    private var deadline = 0L

    var table: Int? = null
        @Synchronized get
        private set

    /** The captain who opened it — guest speech is posted as them, never "identified". */
    var staffId: String? = null
        @Synchronized get
        private set

    @Synchronized
    fun open(table: Int, staffId: String, nowMs: Long, maxSec: Int) {
        this.table = table
        this.staffId = staffId
        deadline = nowMs + maxSec * 1000L
    }

    @Synchronized
    fun close() {
        table = null
        staffId = null
        deadline = 0L
    }

    /** The server's `voice:guest_window_close`: null means any table. */
    @Synchronized
    fun closeFor(table: Int?) {
        if (table == null || table == this.table) close()
    }

    @Synchronized
    fun isOpen(nowMs: Long): Boolean = table != null && nowMs <= deadline

    @Synchronized
    fun msLeft(nowMs: Long): Long = if (isOpen(nowMs)) deadline - nowMs else 0L
}

/** F6: a guest capture may start only with the wake engine ready (else it would fall to the command route) and the window open. */
fun shouldStartGuestCapture(wakeReady: Boolean, windowOpen: Boolean): Boolean = wakeReady && windowOpen
