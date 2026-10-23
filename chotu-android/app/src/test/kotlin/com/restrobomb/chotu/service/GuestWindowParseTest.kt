package com.restrobomb.chotu.service

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GuestWindowParseTest {
    @Test
    fun readsTheServersWindow() {
        val raw = JSONObject("""{"action":{"action":"open_table","table":4},"guestWindow":{"table":4,"maxSec":300}}""")
        assertEquals(4 to 300, guestWindowOf(raw))
    }

    @Test
    fun noWindowWhenTheServerSentNone() {
        assertNull(guestWindowOf(JSONObject("""{"action":{"action":"open_table","table":4}}""")))
        assertNull(guestWindowOf(null))
    }

    @Test
    fun aBrokenWindowIsIgnored() {
        assertNull(guestWindowOf(JSONObject("""{"guestWindow":{"table":0,"maxSec":300}}""")))
        assertNull(guestWindowOf(JSONObject("""{"guestWindow":{"table":4,"maxSec":0}}""")))
    }
}
