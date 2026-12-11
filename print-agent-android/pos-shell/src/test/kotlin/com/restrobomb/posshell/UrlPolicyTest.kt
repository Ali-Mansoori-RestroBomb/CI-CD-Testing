package com.restrobomb.posshell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The real cleartext restriction.
 *
 * res/xml/network_security_config.xml permits cleartext for the whole module, because
 * Android's config has no CIDR form and the hub's address is a per-shop DHCP lease
 * discovered at runtime. That makes THIS the thing standing between a WebView with
 * cleartext enabled and any plain-http server in the world.
 *
 * Every case below is a host the policy must get right by PARSING, never by matching
 * a string. The web side of this feature shipped exactly that defect — an unanchored
 * regex let `192.168.1.1@evil.com` through into `location.assign`, because the string
 * contains a private-looking address while the host the network stack resolves is
 * `evil.com`. That input has its own test here and must never come back.
 */
class UrlPolicyTest {

    private val cloud = "https://app.restrobomb.com"

    private fun allowed(url: String?) = UrlPolicy.allows(url, cloud)

    // ---- the defect that must never come back ----

    /**
     * `192.168.1.1@evil.com` is userinfo, not a host. Everything before the '@' in an
     * authority is a credential the network stack discards; the host is `evil.com`.
     * A validator that pattern-matches the string sees a private address and says yes.
     */
    @Test
    fun `userinfo that looks like a private address is refused`() {
        assertFalse(allowed("http://192.168.1.1@evil.com:7180/"))
        assertFalse(allowed("http://192.168.1.1@evil.com/"))
        assertFalse(allowed("http://192.168.1.1@evil.com:7180/spot-map"))
        // The same trick against the cloud rule.
        assertFalse(allowed("https://app.restrobomb.com@evil.com/"))
        // And with a password segment, which is where a naive '@'-split goes wrong.
        assertFalse(allowed("http://192.168.1.1:7180@evil.com:7180/"))
    }

    /** Userinfo is refused even when the host after it IS legitimate. */
    @Test
    fun `userinfo is refused even on an otherwise valid host`() {
        assertFalse(allowed("http://someone@192.168.0.10:7180/"))
        assertFalse(allowed("https://someone@app.restrobomb.com/"))
    }

    // ---- http is for the LAN and nothing else ----

    @Test
    fun `a private-range hub address on a designatable port is permitted`() {
        assertTrue(allowed("http://192.168.0.10:7180/"))
        assertTrue(allowed("http://192.168.0.10:7180/spot-map"))
        assertTrue(allowed("http://192.168.0.10:7180/qsr-pos#rbhandoff=eyJhIjoxfQ=="))
        assertTrue(allowed("http://10.0.0.5:7180/"))
        assertTrue(allowed("http://10.255.255.254:7180/"))
        assertTrue(allowed("http://172.16.0.1:7180/"))
        assertTrue(allowed("http://172.31.255.254:7180/"))
    }

    @Test
    fun `http to a public address is refused`() {
        assertFalse(allowed("http://evil.com:7180/"))
        assertFalse(allowed("http://8.8.8.8:7180/"))
        assertFalse(allowed("http://172.15.0.1:7180/"))  // one below the 172.16/12 block
        assertFalse(allowed("http://172.32.0.1:7180/"))  // one above it
        assertFalse(allowed("http://11.0.0.1:7180/"))
        assertFalse(allowed("http://192.169.0.1:7180/"))
    }

    /** http to the cloud host is a downgrade, not a hub. */
    @Test
    fun `http to the cloud host is refused`() {
        assertFalse(allowed("http://app.restrobomb.com/"))
        assertFalse(allowed("http://app.restrobomb.com:7180/"))
    }

    /**
     * A leading-zero octet can be read as OCTAL by a URL parser, resolving to a
     * different address than the one validated: 0177.0.0.1 is 127.0.0.1. The web
     * validator refuses these for the same reason (hubSwitch.js OCTET).
     */
    @Test
    fun `an octal-looking octet is refused`() {
        assertFalse(allowed("http://192.168.010.1:7180/"))
        assertFalse(allowed("http://010.0.0.1:7180/"))
        assertFalse(allowed("http://192.168.0.010:7180/"))
    }

    @Test
    fun `an out-of-range octet is refused`() {
        assertFalse(allowed("http://192.168.999.1:7180/"))
        assertFalse(allowed("http://256.168.0.1:7180/"))
        assertFalse(allowed("http://192.168.0.256:7180/"))
    }

    @Test
    fun `a host that is not four octets at all is refused`() {
        assertFalse(allowed("http://192.168.0:7180/"))
        assertFalse(allowed("http://192.168.0.10.5:7180/"))
        assertFalse(allowed("http://192.168.0.x:7180/"))
        assertFalse(allowed("http://[::1]:7180/"))
    }

    /**
     * The tablet's own loopback is not the hub — the hub is the counter PC. The web
     * validator accepts 127.0.0.1 because there the page and the hub can genuinely be
     * the same machine; on a captain's tablet it never is, and accepting it would let
     * anything listening locally on the tablet act as the till's server.
     */
    @Test
    fun `loopback is refused — the tablet is never its own hub`() {
        assertFalse(allowed("http://127.0.0.1:7180/"))
        assertFalse(allowed("http://127.0.0.1:7180/spot-map"))
    }

    /**
     * Restaurant.hub.port is bounded 1024-65535 by the server (models/Restaurant.js),
     * so those are exactly the ports a designated hub can ever be on. Accepting a
     * privileged port would let the shell reach services it can never legitimately
     * have been pointed at.
     */
    @Test
    fun `only a port the server could actually designate is permitted`() {
        assertTrue(allowed("http://192.168.0.10:1024/"))
        assertTrue(allowed("http://192.168.0.10:65535/"))
        assertFalse(allowed("http://192.168.0.10:1023/"))
        assertFalse(allowed("http://192.168.0.10:80/"))
        assertFalse(allowed("http://192.168.0.10:22/"))
        // No port at all means 80, which is not designatable either.
        assertFalse(allowed("http://192.168.0.10/"))
    }

    /** The hub speaks plain http. https to a LAN address is not the cloud origin. */
    @Test
    fun `https to a private address is refused`() {
        assertFalse(allowed("https://192.168.0.10:7180/"))
    }

    // ---- the cloud origin ----

    @Test
    fun `any path on the configured cloud origin is permitted`() {
        assertTrue(allowed("https://app.restrobomb.com"))
        assertTrue(allowed("https://app.restrobomb.com/"))
        assertTrue(allowed("https://app.restrobomb.com/spot-map"))
        assertTrue(allowed("https://app.restrobomb.com/qsr-pos?tab=1#x"))
        // An explicit default port is the same origin.
        assertTrue(allowed("https://app.restrobomb.com:443/spot-map"))
    }

    /**
     * The suffix trap. `app.restrobomb.com.evil.com` ends with nothing useful and
     * starts with everything reassuring; a `contains` or `startsWith` check passes it.
     */
    @Test
    fun `a lookalike host is refused`() {
        assertFalse(allowed("https://app.restrobomb.com.evil.com/"))
        assertFalse(allowed("https://evil-app.restrobomb.com.co/"))
        assertFalse(allowed("https://notapp.restrobomb.com/"))
        assertFalse(allowed("https://evil.com/?next=https://app.restrobomb.com/"))
        assertFalse(allowed("https://evil.com/#https://app.restrobomb.com"))
    }

    @Test
    fun `a different port on the cloud host is a different origin`() {
        assertFalse(allowed("https://app.restrobomb.com:8443/"))
    }

    /**
     * A WebView normalises schemes and hosts to lower case before it ever resolves
     * them, so refusing on case would be a false negative that breaks a legitimate
     * navigation without preventing anything.
     */
    @Test
    fun `scheme and host compare case-insensitively`() {
        assertTrue(allowed("HTTPS://APP.RESTROBOMB.COM/spot-map"))
        assertTrue(allowed("HTTP://192.168.0.10:7180/"))
    }

    /** A self-hosted outlet's own origin, from SetupActivity. */
    @Test
    fun `the cloud rule follows whatever origin this till is configured for`() {
        assertTrue(UrlPolicy.allows("https://pos.someoutlet.in/spot-map", "https://pos.someoutlet.in"))
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com/", "https://pos.someoutlet.in"))
        // A configured origin carrying a trailing slash must still work: ShellStore
        // strips it, but nothing stops a caller passing one.
        assertTrue(UrlPolicy.allows("https://pos.someoutlet.in/x", "https://pos.someoutlet.in/"))
    }

    // ---- everything else ----

    @Test
    fun `non-http schemes are refused outright`() {
        assertFalse(allowed("javascript:alert(1)"))
        assertFalse(allowed("JavaScript:alert(1)"))
        assertFalse(allowed("file:///etc/passwd"))
        assertFalse(allowed("data:text/html,<script>alert(1)</script>"))
        assertFalse(allowed("about:blank"))
        assertFalse(allowed("intent://scan#Intent;scheme=zxing;end"))
        assertFalse(allowed("content://com.android.providers/x"))
        assertFalse(allowed("//evil.com/"))
    }

    @Test
    fun `nothing, blank and malformed are refused rather than throwing`() {
        assertFalse(allowed(null))
        assertFalse(allowed(""))
        assertFalse(allowed("   "))
        assertFalse(allowed("not a url"))
        assertFalse(allowed("http://"))
        assertFalse(allowed("http://:7180/"))
    }

    /** A junk configured origin must not accidentally permit everything. */
    @Test
    fun `a malformed configured origin permits no cloud url at all`() {
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com/", "not a url"))
        assertFalse(UrlPolicy.allows("https://app.restrobomb.com/", ""))
        // The hub rule is independent of the cloud origin, so it still stands.
        assertTrue(UrlPolicy.allows("http://192.168.0.10:7180/", "not a url"))
    }

    // ---- deriving the probe target ----

    /**
     * HubProbe needs an origin to hit. Taking one off a URL is not a second copy of
     * the handoff format — the fragment stays opaque and is simply dropped.
     */
    @Test
    fun `the probe origin is the handoff url without its path or fragment`() {
        assertEquals(
            "http://192.168.0.10:7180",
            UrlPolicy.hubOrigin("http://192.168.0.10:7180/qsr-pos#rbhandoff=eyJhIjoxfQ=="),
        )
        assertEquals("http://192.168.0.10:7180", UrlPolicy.hubOrigin("http://192.168.0.10:7180"))
        assertEquals("http://10.1.2.3:9000", UrlPolicy.hubOrigin("http://10.1.2.3:9000/spot-map"))
    }

    /** Anything the policy would not navigate to has no probe origin either. */
    @Test
    fun `a url the policy refuses has no probe origin`() {
        assertNull(UrlPolicy.hubOrigin("http://192.168.1.1@evil.com:7180/"))
        assertNull(UrlPolicy.hubOrigin("https://app.restrobomb.com/"))
        assertNull(UrlPolicy.hubOrigin("http://evil.com:7180/"))
        assertNull(UrlPolicy.hubOrigin("http://192.168.0.10:80/"))
        assertNull(UrlPolicy.hubOrigin(null))
        assertNull(UrlPolicy.hubOrigin(""))
    }

    @Test
    fun `the probe origin lower-cases what it returns`() {
        assertEquals("http://192.168.0.10:7180", UrlPolicy.hubOrigin("HTTP://192.168.0.10:7180/x"))
    }
}
