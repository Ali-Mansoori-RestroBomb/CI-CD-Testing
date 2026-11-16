package com.restrobomb.chotu.ui

import com.restrobomb.chotu.service.VoiceAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceNavTest {

    @Test
    fun openTableCarriesTheTableNumber() {
        val nav = navForAction(VoiceAction("open_table", table = 4), restaurantId = "r1")
        assertEquals(4, nav?.table)
    }

    @Test
    fun openCounterUsesTheCounterSentinel() {
        // SpotMapPage's openTableByVoice treats 0 as "the counter", matching what
        // the web mic already passes.
        assertEquals(0, navForAction(VoiceAction("open_counter"), "r1")?.table)
    }

    @Test
    fun anActionWithNoScreenDoesNotNavigate() {
        // "add 2 chai" changes the cart. Yanking the screen on every add would
        // make it unusable while ordering.
        assertNull(navForAction(VoiceAction("add_line"), "r1"))
        assertNull(navForAction(VoiceAction("punch"), "r1"))
        assertNull(navForAction(VoiceAction("speak_total"), "r1"))
    }

    @Test
    fun openTableWithoutATableNumberIsNotNavigable() {
        assertNull(navForAction(VoiceAction("open_table", table = null), "r1"))
    }

    @Test
    fun theStashMatchesWhatSpotMapPageDrains() {
        // SpotMapPage:418 reads localStorage['sling_pending_open:<rid>'] and expects
        // { table, then, ts }. Reusing the web's own mechanism rather than inventing
        // a second one means the drain logic is already production-tested.
        // The payload is what SpotMapPage.JSON.parse()s, so assert on it directly
        // rather than on the escaped copy embedded in the script.
        val payload = org.json.JSONObject(stashPayload(VoiceNav(table = 4, thenAction = null), nowMs = 1234))
        assertEquals(4, payload.getInt("table"))
        assertEquals(1234L, payload.getLong("ts"))
        assertTrue(payload.isNull("then"))

        val js = stashAndNavigateScript(VoiceNav(table = 4, thenAction = null), restaurantId = "r1")
        assertTrue(js.contains("sling_pending_open:r1"))
        assertTrue("stash must be written before navigating", js.indexOf("setItem") < js.indexOf("/qsr-pos"))
        assertTrue("must land on Fast POS", js.contains("/qsr-pos"))
    }

    @Test
    fun theRestaurantIdIsQuotedNotConcatenated() {
        val js = stashAndNavigateScript(VoiceNav(table = 1, thenAction = null), restaurantId = "r\"1")
        assertTrue(js.contains("\\\""))
    }
}
