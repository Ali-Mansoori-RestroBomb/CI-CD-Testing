package com.restrobomb.kds

import org.junit.Assert.assertEquals
import org.junit.Test

class WatchdogTest {
    // Existing rules, measured after the board's first ping (round 4: before it, the
    // 90 s startup grace applies instead of the 30 s silence).
    @Test fun quietUntil30sOfSilence() {
        val w = Watchdog(); w.start(0); w.alive(0)
        assertEquals(Watchdog.Action.NONE, w.tick(29_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
    }
    @Test fun aliveResetsTheClock() {
        // Past the startup grace (first ping at 0), so the 30 s silence rule is live:
        // without the ping at 25 s this would reload at 30 s.
        val w = Watchdog(); w.start(0); w.alive(0)
        w.alive(25_000)
        assertEquals(Watchdog.Action.NONE, w.tick(30_000))
        assertEquals(Watchdog.Action.NONE, w.tick(54_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(55_000))
    }
    @Test fun reloadOnlyOnceThenRestart() {
        // Round 4: RESTART now waits the startup grace (90 s) after the reload, not 30 s.
        val w = Watchdog(); w.start(0); w.alive(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
        assertEquals(Watchdog.Action.NONE, w.tick(45_000))
        assertEquals(Watchdog.Action.NONE, w.tick(119_999))
        assertEquals(Watchdog.Action.RESTART, w.tick(120_000))
    }
    @Test fun aliveAfterReloadRecovers() {
        val w = Watchdog(); w.start(0); w.alive(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(30_000))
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

    // Round 4: startup grace.
    @Test fun firstPingGetsTheStartupGrace() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.NONE, w.tick(30_000))
        assertEquals(Watchdog.Action.NONE, w.tick(89_000))
        assertEquals(Watchdog.Action.NONE, w.tick(89_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(90_000))
    }
    @Test fun afterTheFirstPingThirtySecondsOfSilenceReloads() {
        val w = Watchdog(); w.start(0)
        w.alive(40_000) // slow first load
        assertEquals(Watchdog.Action.NONE, w.tick(69_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(70_000))
    }
    @Test fun reloadThatNeverPingsRestartsOnlyAfterTheGrace() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(90_000))
        assertEquals(Watchdog.Action.NONE, w.tick(120_000))
        assertEquals(Watchdog.Action.NONE, w.tick(179_999))
        assertEquals(Watchdog.Action.RESTART, w.tick(180_000))
    }
    @Test fun pingAfterReloadRestoresThe30sRule() {
        val w = Watchdog(); w.start(0); w.alive(5_000)
        assertEquals(Watchdog.Action.RELOAD, w.tick(35_000))
        w.alive(80_000) // reloaded page took 45 s to ping: no RESTART
        assertEquals(Watchdog.Action.NONE, w.tick(80_000))
        assertEquals(Watchdog.Action.NONE, w.tick(109_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(110_000))
    }
    @Test fun afterRestartTheNextLoadGetsTheGraceAgain() {
        val w = Watchdog(); w.start(0)
        assertEquals(Watchdog.Action.RELOAD, w.tick(90_000))
        assertEquals(Watchdog.Action.RESTART, w.tick(180_000))
        assertEquals(Watchdog.Action.NONE, w.tick(269_999))
        assertEquals(Watchdog.Action.RELOAD, w.tick(270_000))
    }
}
