package com.restrobomb.kds

/**
 * Decides when a silent board gets reloaded, then restarted. The page calls
 * RbKds.alive() every 5 s from a timer (client kdsHealth.js) — so silence means
 * the page's JavaScript has stopped, not that the network is down.
 *
 * The page only starts pinging once the document, the JS bundle and React have
 * loaded, which on a slow box can take well over 30 s. So until the first ping
 * after start() (or after a RELOAD, which starts a fresh load) the watchdog waits
 * [startupGraceMs]; once the page has pinged, [silenceMs] of silence reloads it.
 * A reload that never pings within [startupGraceMs] escalates to RESTART.
 * Pure (time is passed in) so the rules are unit-tested.
 */
class Watchdog(
    private val silenceMs: Long = 30_000,
    private val startupGraceMs: Long = 90_000,
) {
    enum class Action { NONE, RELOAD, RESTART }

    private var lastAlive = 0L
    private var pinged = false
    private var reloadedAt: Long? = null

    fun start(now: Long) { lastAlive = now; pinged = false; reloadedAt = null }

    fun alive(now: Long) { lastAlive = now; pinged = true; reloadedAt = null }

    fun tick(now: Long): Action {
        val r = reloadedAt
        if (r != null) {
            if (now - r < startupGraceMs) return Action.NONE
            // The activity recreates; whatever loads next starts with the grace again.
            start(now)
            return Action.RESTART
        }
        val limit = if (pinged) silenceMs else startupGraceMs
        if (now - lastAlive >= limit) { reloadedAt = now; pinged = false; return Action.RELOAD }
        return Action.NONE
    }
}
