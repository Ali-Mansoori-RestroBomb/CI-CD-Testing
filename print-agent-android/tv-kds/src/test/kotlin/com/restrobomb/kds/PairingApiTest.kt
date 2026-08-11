package com.restrobomb.kds

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingApiTest {

    @Test
    fun `a successful claim yields the device token`() = runTest {
        val api = PairingApi { _, _ -> """{"token":"tok-1","serverUrl":"https://restrobomb.com"}""" }
        val result = api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
        assertEquals("tok-1", result?.token)
        assertEquals("https://restrobomb.com", result?.serverUrl)
    }

    @Test
    fun `a rejected code yields null rather than throwing`() = runTest {
        val api = PairingApi { _, _ -> """{"error":"That code is not valid. Ask for a new one."}""" }
        assertNull(api.claim(code = "BADBAD", deviceId = "tv-1", appVersion = "1.0.0"))
    }
}
