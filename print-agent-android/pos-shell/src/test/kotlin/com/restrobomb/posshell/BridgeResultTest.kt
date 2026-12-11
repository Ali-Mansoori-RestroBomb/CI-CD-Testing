package com.restrobomb.posshell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * `WebView.evaluateJavascript` hands back the JSON ENCODING of the expression's
 * value, not the value. A page returning the string `http://a/b#c=d` arrives here as
 * the six-plus-two characters `"http://a/b#c=d"` — quotes included — and any
 * backslash or non-ASCII inside it arrives escaped.
 *
 * This is the seam where the whole failover dies quietly: strip the quotes with
 * `removeSurrounding` and a URL containing an escaped character becomes a subtly
 * wrong address that UrlPolicy then rejects, so the till just never fails over and
 * nothing anywhere says why. Hence a real JSON parse, and hence these tests.
 */
class BridgeResultTest {

    @Test
    fun `a quoted json string is unwrapped to the plain url`() {
        assertEquals(
            "http://192.168.0.10:7180/spot-map",
            parseBridgeResult("\"http://192.168.0.10:7180/spot-map\""),
        )
    }

    /**
     * The real shape once a cart is aboard: buildHandoffUrl base64s the cart, and
     * base64 contains '/' and '+'. JSON escapes neither, but it DOES escape the
     * forward slash in some encoders, and it escapes any '"' or '\' outright.
     */
    @Test
    fun `an escaped forward slash decodes back to a slash`() {
        assertEquals(
            "http://192.168.0.10:7180/qsr-pos#rbhandoff=ab+c/d=",
            parseBridgeResult("\"http:\\/\\/192.168.0.10:7180\\/qsr-pos#rbhandoff=ab+c\\/d=\""),
        )
    }

    /** The normal "no hub designated" answer. */
    @Test
    fun `a json null is no url`() {
        assertNull(parseBridgeResult("null"))
    }

    /**
     * What arrives when the page has not finished loading, when the bridge threw, or
     * when the WebView was destroyed mid-call. None of them are a URL.
     */
    @Test
    fun `undefined, empty and absent all read as no url`() {
        assertNull(parseBridgeResult("undefined"))
        assertNull(parseBridgeResult(""))
        assertNull(parseBridgeResult("   "))
        assertNull(parseBridgeResult(null))
    }

    /** An empty string from the page is not an address either. */
    @Test
    fun `an empty json string is no url`() {
        assertNull(parseBridgeResult("\"\""))
    }

    /**
     * A page that returned an object, a number or a bare token is not speaking this
     * contract. Refusing beats coercing something into a URL.
     */
    @Test
    fun `a non-string json value is no url`() {
        assertNull(parseBridgeResult("{\"hubUrl\":\"http://192.168.0.10:7180\"}"))
        assertNull(parseBridgeResult("7180"))
        assertNull(parseBridgeResult("true"))
    }

    /** Malformed JSON must return, not throw: this runs on the UI thread. */
    @Test
    fun `malformed json is no url rather than an exception`() {
        assertNull(parseBridgeResult("\"unterminated"))
        assertNull(parseBridgeResult("<html>"))
    }
}
