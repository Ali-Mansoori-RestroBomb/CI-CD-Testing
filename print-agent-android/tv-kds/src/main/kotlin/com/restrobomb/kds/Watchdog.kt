package com.restrobomb.kds

/**
 * Decides when a silent board gets reloaded, then restarted. The page calls
 * RbKds.alive() every 5 s from a timer (client kdsHealth.js) — so silence means
 * the page's JavaScript has stopped, not that the network is down.
 * Pure (time is passed in) so the rules are unit-tested.
 */
class Watchdog(
    private val silenceMs: Long = 30_000,
    private val restartAfterReloadMs: Long = 30_000,
) {
    enum class Action { NONE, RELOAD, RESTART }

    private var lastAlive = 0L
    private var reloadedAt: Long? = null

    fun start(now: Long) { lastAlive = now; reloadedAt = null }

    fun alive(now: Long) { lastAlive = now; reloadedAt = null }

    fun tick(now: Long): Action {
        val r = reloadedAt
        if (r != null) {
            return if (now - r >= restartAfterReloadMs) { reloadedAt = null; lastAlive = now; Action.RESTART } else Action.NONE
        }
        if (now - lastAlive >= silenceMs) { reloadedAt = now; return Action.RELOAD }
        return Action.NONE
    }
}
