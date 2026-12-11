package com.restrobomb.staff

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BridgeProtocolTest {
    @Test fun `parses a request`() {
        assertEquals(BridgeProtocol.Request(7, "getLocation"), BridgeProtocol.parse("""{"id":7,"type":"getLocation"}"""))
    }

    @Test fun `rejects malformed requests`() {
        assertNull(BridgeProtocol.parse(null))
        assertNull(BridgeProtocol.parse("nope"))
        assertNull(BridgeProtocol.parse("""{"type":"getLocation"}"""))
        assertNull(BridgeProtocol.parse("""{"id":1}"""))
    }

    @Test fun `reply carries the id and a string result`() {
        val j = JSONObject(BridgeProtocol.reply(7, BridgeJson.error("no_fix")))
        assertEquals(7, j.getInt("id"))
        assertEquals("no_fix", JSONObject(j.getString("result")).getString("error"))
    }
}
