package com.restrobomb.kds

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The board URL is built as a String rather than through android.net.Uri so it can
 * be asserted on the JVM — Uri is stubbed to null in unit tests, which would make
 * a test of the real thing impossible without an emulator.
 */
class BoardUrlTest {

    @Test
    fun `points at the kitchen route on the paired origin`() {
        val url = boardUrl("https://app.restrobomb.com", "tok-1")
        assertTrue(url, url.startsWith("https://app.restrobomb.com/kitchen#"))
    }

    @Test
    fun `carries the device token to the web app`() {
        assertEquals(
            "https://app.restrobomb.com/kitchen#kdsToken=tok-1",
            boardUrl("https://app.restrobomb.com", "tok-1"),
        )
    }

    /**
     * The security property this whole hand-off rests on: a fragment is never put
     * on the wire, so the token cannot reach the web server's access log. Asserted
     * as "no query string at all" rather than as an equality, because a future
     * `?v=2` added alongside the fragment would still leak the Referer of every
     * sub-resource — the point is that the request line stays token-free.
     */
    @Test
    fun `the token is in the fragment, so it never reaches the server`() {
        val url = boardUrl("https://app.restrobomb.com", "tok-1")
        val requestLine = url.substringBefore('#')
        assertFalse(url, requestLine.contains("kdsToken"))
        assertFalse(url, requestLine.contains("?"))
    }

    @Test
    fun `a trailing slash on the stored origin does not double up`() {
        assertEquals(
            "https://app.restrobomb.com/kitchen#kdsToken=tok-1",
            boardUrl("https://app.restrobomb.com/", "tok-1"),
        )
    }

    @Test
    fun `a token with url-unsafe characters is encoded, not pasted raw`() {
        assertEquals(
            "https://x.test/kitchen#kdsToken=a%2Bb%3Dc%26d",
            boardUrl("https://x.test", "a+b=c&d"),
        )
    }
}
