package com.restrobomb.kds

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The two cases the brief specified, unchanged in substance.
 *
 * The assertion SHAPE changed in fix round 1: `claim` used to return
 * `ClaimResult?`, collapsing every refusal to null and discarding what the
 * server said. "Expired", "already claimed" and "not valid" are different
 * problems with different fixes, so the refusal now carries the server's own
 * wording and the return type is a sealed `ClaimOutcome`. The alternative —
 * keeping the nullable method alive purely so a literal assertion still
 * compiled — would have been production code that exists only for a test.
 */
class PairingApiTest {

    @Test
    fun `a successful claim yields the device token`() = runTest {
        val api = PairingApi { _, _ -> """{"token":"tok-1","serverUrl":"https://restrobomb.com"}""" }
        val result = api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
        assertTrue("$result", result is ClaimOutcome.Paired)
        assertEquals("tok-1", (result as ClaimOutcome.Paired).result.token)
        assertEquals("https://restrobomb.com", result.result.serverUrl)
    }

    @Test
    fun `a rejected code is reported as a rejection rather than throwing`() = runTest {
        val api = PairingApi { _, _ -> """{"error":"That code is not valid. Ask for a new one."}""" }
        val result = api.claim(code = "BADBAD", deviceId = "tv-1", appVersion = "1.0.0")
        assertTrue("$result", result is ClaimOutcome.Rejected)
    }

    @Test
    fun `the server's own wording survives to the screen`() = runTest {
        // The operator needs to know WHICH thing went wrong: a code that expired
        // needs a new one, a code someone else already claimed needs a different
        // conversation. One house-written sentence for both hides that.
        val api = PairingApi { _, _ -> """{"error":"That code was already claimed."}""" }
        val result = api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
        assertEquals("That code was already claimed.", (result as ClaimOutcome.Rejected).serverMessage)
    }

    @Test
    fun `an answer that is not JSON is not a bad code`() = runTest {
        // A proxy's HTML error page, i.e. almost always a mistyped address.
        val api = PairingApi { _, _ -> "<html><body>404 Not Found</body></html>" }
        try {
            api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            throw AssertionError("expected NotOurServerException")
        } catch (expected: NotOurServerException) {
            assertTrue(expected.message!!, expected.message!!.contains("not JSON"))
        }
    }

    @Test
    fun `an answer with neither token nor error is not a bad code either`() = runTest {
        val api = PairingApi { _, _ -> """{"hello":"world"}""" }
        try {
            api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            throw AssertionError("expected NotOurServerException")
        } catch (expected: NotOurServerException) {
            assertTrue(expected.message!!, expected.message!!.contains("neither token nor error"))
        }
    }
}
