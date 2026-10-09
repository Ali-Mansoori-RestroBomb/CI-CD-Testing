package com.restrobomb.kds

import org.junit.Assert.assertEquals
import org.junit.Test

class WatchdogTest {
    @Test fun quietUntil30sOfSilence() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.NONE, w.tick(29_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
    }
    @Test fun aliveResetsTheClock() {
        val w = Watchdog(); w.start(0)
        w.alive(25_000)
        assertEquals(Watchdog.Action.NONE, w.tick(50_000))
    }
    @Test fun reloadOnlyOnceThenRestart() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
        assertEquals(Watchdog.Action.NONE, w.tick(45_000))
        assertEquals(Watchdog.Action.RESTART, w.tick(60_000))
    }
    @Test fun aliveAfterReloadRecovers() {
        val w = Watchdog(); w.start(0)
        w.tick(30_000)
        w.alive(40_000)
        assertEquals(Watchdog.Action.NONE, w.tick(65_000))
        assertEquals(Watchdog.Action.RELOAD, w.tick(70_000))
    }
    @Test fun aliveWithoutNetworkKeepsTheWatchdogQuiet() {
        // The page pings from a timer even with no network (Task 6), so a TV that
        // boots before the wifi never reload-loops.
        val w = Watchdog(); w.start(0)
        for (t in 5_000L..300_000L step 5_000L) { w.alive(t); assertEquals(Watchdog.Action.NONE, w.tick(t)) }
    }
}
