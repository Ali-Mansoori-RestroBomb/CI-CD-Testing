package com.restrobomb.kds

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlPolicyTest {
    private val server = "https://app.restrobomb.com"
    @Test fun sameOriginIsTheBoard() = assertTrue(isBoardUrl("https://app.restrobomb.com/kitchen#kdsToken=x", server))
    @Test fun otherHostIsNot() = assertFalse(isBoardUrl("https://evil.example/kitchen", server))
    @Test fun lookalikeHostIsNot() = assertFalse(isBoardUrl("https://app.restrobomb.com.evil.example/", server))
    @Test fun httpDowngradeIsNot() = assertFalse(isBoardUrl("http://app.restrobomb.com/kitchen", server))
    @Test fun garbageIsNot() = assertFalse(isBoardUrl("not a url", server))
    @Test fun explicitDefaultPortIsTheSameOrigin() = assertTrue(isBoardUrl("https://app.restrobomb.com:443/kitchen", server))
    @Test fun otherPortIsNot() = assertFalse(isBoardUrl("https://app.restrobomb.com:8443/kitchen", server))
}
