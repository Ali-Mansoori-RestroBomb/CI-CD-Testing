package com.restrobomb.chotu.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionTokenTest {

    @Test
    fun aFreshTokenNeedsNoRefresh() {
        val t = SessionToken(value = "jwt", issuedAtMs = 1000, lifetimeMs = 15 * 60_000)
        assertFalse(t.needsRefresh(nowMs = 1000 + 60_000))
    }

    @Test
    fun refreshesWellBeforeExpiryNotAtIt() {
        // Waiting until expiry means the socket drops mid-shift and a whisper is
        // lost. Refresh at two-thirds of life, so a failed attempt still has
        // several minutes of slack to retry in.
        val t = SessionToken("jwt", issuedAtMs = 0, lifetimeMs = 15 * 60_000)
        assertFalse(t.needsRefresh(nowMs = 9 * 60_000))
        assertTrue(t.needsRefresh(nowMs = 11 * 60_000))
    }

    @Test
    fun anExpiredTokenObviouslyNeedsRefresh() {
        val t = SessionToken("jwt", issuedAtMs = 0, lifetimeMs = 15 * 60_000)
        assertTrue(t.needsRefresh(nowMs = 20 * 60_000))
    }

    @Test
    fun anAbsentTokenAlwaysNeedsRefresh() {
        assertTrue(SessionToken.NONE.needsRefresh(nowMs = 0))
        assertFalse(SessionToken.NONE.isUsable)
    }

    @Test
    fun aTokenWithAValueIsUsable() {
        assertTrue(SessionToken("jwt", 0, 900_000).isUsable)
    }

    @Test
    fun theAuthCookieIsPickedOutOfAFullCookieHeader() {
        // CookieManager hands back everything for the host; we want one of them.
        val header = "other=1; rb_auth=abc.def.ghi; theme=dark"
        assertEquals("abc.def.ghi", authCookieValue(header))
    }

    @Test
    fun aMissingAuthCookieReadsAsNotLoggedIn() {
        assertEquals(null, authCookieValue("theme=dark; other=1"))
        assertEquals(null, authCookieValue(""))
        assertEquals(null, authCookieValue(null))
    }

    @Test
    fun aCookieWithoutSurroundingSpacesStillParses() {
        assertEquals("xyz", authCookieValue("rb_auth=xyz"))
    }
}
