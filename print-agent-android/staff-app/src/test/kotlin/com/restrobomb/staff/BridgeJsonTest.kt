package com.restrobomb.staff

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeJsonTest {
    @Test fun `location json has lat lng accuracy isMock`() {
        val j = JSONObject(BridgeJson.location(19.2183, 72.9781, 12.5f, true))
        assertEquals(19.2183, j.getDouble("lat"), 1e-9)
        assertEquals(72.9781, j.getDouble("lng"), 1e-9)
        assertEquals(12.5, j.getDouble("accuracy"), 1e-6)
        assertTrue(j.getBoolean("isMock"))
    }

    @Test fun `isMock false is a real boolean`() {
        val j = JSONObject(BridgeJson.location(1.0, 2.0, 3f, false))
        assertFalse(j.getBoolean("isMock"))
    }

    @Test fun `error json carries only the message so the page treats it as a failed fix`() {
        val j = JSONObject(BridgeJson.error("no_permission"))
        assertEquals("no_permission", j.getString("error"))
        assertFalse(j.has("lat"))
        assertFalse(j.has("lng"))
    }
}
