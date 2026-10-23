package com.restrobomb.staff

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlPolicyTest {
    private val server = "https://app.restrobomb.com"

    @Test fun `allows the staff screens on the server origin`() {
        assertTrue(UrlPolicy.allows("https://app.restrobomb.com/staff-app", server))
        assertTrue(UrlPolicy.allows("https://app.restrobomb.com/staff-app/attendance?x=1#y", server))
        assertTrue(UrlPolicy.allows("https://APP.restrobomb.com/staff-app", server))
    }

    @Test fun `allows the server with a trailing slash configured`() {
        assertTrue(UrlPolicy.allows("https://app.restrobomb.com/staff-app", "$server/"))
    }

    @Test fun `rejects other hosts`() {
        assertFalse(UrlPolicy.allows("https://evil.com/staff-app", server))
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com.evil.com/staff-app", server))
        assertFalse(UrlPolicy.allows("https://sub.app.restrobomb.com/staff-app", server))
    }

    @Test fun `rejects plain http even on the right host`() {
        assertFalse(UrlPolicy.allows("http://app.restrobomb.com/staff-app", server))
    }

    @Test fun `rejects userinfo tricks`() {
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com@evil.com/staff-app", server))
        assertFalse(UrlPolicy.allows("https://user:pw@app.restrobomb.com/staff-app", server))
    }

    @Test fun `rejects a different port`() {
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com:8443/staff-app", server))
        assertTrue(UrlPolicy.allows("https://app.restrobomb.com:443/staff-app", server))
    }

    @Test fun `rejects non-web schemes, blanks and garbage`() {
        assertFalse(UrlPolicy.allows("javascript:alert(1)", server))
        assertFalse(UrlPolicy.allows("file:///etc/passwd", server))
        assertFalse(UrlPolicy.allows("intent://x#Intent;end", server))
        assertFalse(UrlPolicy.allows(null, server))
        assertFalse(UrlPolicy.allows("", server))
        assertFalse(UrlPolicy.allows("not a url", server))
    }

    @Test fun `camera origin check accepts only our origin`() {
        assertTrue(UrlPolicy.isServerOrigin("https://app.restrobomb.com", server))
        assertTrue(UrlPolicy.isServerOrigin("https://app.restrobomb.com/", server))
        assertFalse(UrlPolicy.isServerOrigin("https://evil.com", server))
        assertFalse(UrlPolicy.isServerOrigin("http://app.restrobomb.com", server))
        assertFalse(UrlPolicy.isServerOrigin(null, server))
    }
}
