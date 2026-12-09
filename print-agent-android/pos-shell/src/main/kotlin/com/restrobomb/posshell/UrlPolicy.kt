package com.restrobomb.posshell

import java.net.URI

/**
 * What this WebView is allowed to load. The real cleartext restriction.
 *
 * res/xml/network_security_config.xml permits cleartext for the whole module — it has
 * to, because Android's network-security-config cannot express a CIDR range and the
 * hub's address is a per-shop DHCP lease discovered at runtime. That makes this object
 * the thing standing between a cleartext-enabled WebView and every plain-http server
 * in the world, so it is deliberately narrow:
 *
 *  - **https** to the configured cloud origin, any path. Nothing else on https.
 *  - **http** to a strict RFC1918 literal (10/8, 172.16/12, 192.168/16) on a port the
 *    server could actually designate. Nothing else on http.
 *
 * Everything is decided by PARSING the URL, never by matching the string. That is the
 * whole point: the web side of this feature shipped a defect where an unanchored regex
 * let `192.168.1.1@evil.com` through into `location.assign`, because the text contains
 * a private-looking address while the authority's host — the thing the network stack
 * actually resolves — is `evil.com`. `java.net.URI` splits userinfo from host properly,
 * and userinfo is refused outright regardless.
 *
 * `android.net.Uri` is NOT used here on purpose: it is far more lenient about
 * malformed authorities, and it is unavailable on the JVM, so the tests that keep
 * `192.168.1.1@evil.com` failing could not run without a device.
 */
object UrlPolicy {

    /**
     * The ports a designated hub can be on.
     *
     * Mirrors `Restaurant.hub.port` in server/src/models/Restaurant.js, which is
     * `{ default: 7180, min: 1024, max: 65535 }`. Bounding to exactly what the server
     * can emit means the shell can reach every legitimately designated hub and no
     * privileged service — an SSH or a printer's admin page on the same LAN is not
     * something the till should ever be navigable to.
     *
     * Hardcoding 7180 alone would have been tighter still, but wrong: the port is
     * per-restaurant and configurable, so a shop that moved it would find the shell
     * silently refusing its own hub.
     */
    private const val MIN_HUB_PORT = 1024
    private const val MAX_HUB_PORT = 65535

    /** Everything this WebView may navigate to. */
    fun allows(url: String?, cloudOrigin: String?): Boolean =
        isCloud(url, cloudOrigin) || isHub(url)

    /** Any path on the configured cloud origin, over https. */
    fun isCloud(url: String?, cloudOrigin: String?): Boolean {
        val candidate = parse(url) ?: return false
        val configured = parse(cloudOrigin) ?: return false
        if (candidate.scheme != "https" || configured.scheme != "https") return false
        // Host equality, not prefix or suffix: "app.restrobomb.com.evil.com" both
        // starts with and contains the real host.
        if (candidate.host != configured.host) return false
        return candidate.port == configured.port
    }

    /** Plain http to a private LAN literal on a designatable port. */
    fun isHub(url: String?): Boolean {
        val candidate = parse(url) ?: return false
        if (candidate.scheme != "http") return false
        if (candidate.port < MIN_HUB_PORT || candidate.port > MAX_HUB_PORT) return false
        return isPrivateIpv4(candidate.host)
    }

    /**
     * `scheme://host:port` for a hub URL — what [HubProbe] hits — or null if the URL
     * is not one this policy would navigate to at all.
     *
     * Dropping the path and fragment is not a second copy of the handoff format: the
     * fragment is never read, only discarded. The format itself stays in
     * client/src/services/hubSwitch.js, where it belongs.
     */
    fun hubOrigin(handoffUrl: String?): String? {
        if (!isHub(handoffUrl)) return null
        val parsed = parse(handoffUrl) ?: return null
        return "${parsed.scheme}://${parsed.host}:${parsed.port}"
    }

    // ---- internals ----

    private data class Parsed(val scheme: String, val host: String, val port: Int)

    /**
     * Split a URL into the three things that decide an origin, or null.
     *
     * Null for anything with userinfo, anything with no host, any scheme other than
     * http/https, and anything `java.net.URI` refuses. Scheme and host are lower-cased
     * because a WebView normalises both before it resolves them, so comparing on case
     * would only produce false negatives on legitimate navigations.
     */
    private fun parse(url: String?): Parsed? {
        val text = url?.trim()
        if (text.isNullOrEmpty()) return null
        val uri = try {
            URI(text)
        } catch (_: Throwable) {
            return null
        }
        // The load-bearing line. Everything before '@' in an authority is a credential
        // the network stack throws away; a URL that carries one is either an attack or
        // a mistake, and this app has no use for either.
        if (uri.userInfo != null) return null
        if (uri.rawAuthority?.contains('@') == true) return null

        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase() ?: return null
        if (host.isEmpty()) return null

        val port = when {
            uri.port != -1 -> uri.port
            scheme == "https" -> 443
            scheme == "http" -> 80
            else -> return null
        }
        if (scheme != "http" && scheme != "https") return null
        return Parsed(scheme, host, port)
    }

    /**
     * A strict RFC1918 dotted quad.
     *
     * "Strict" means four decimal octets, 0-255, with NO leading zeros. A leading zero
     * can be read as octal by a URL parser or a resolver — `0177.0.0.1` is
     * `127.0.0.1` — so an address that validates here could resolve somewhere else
     * entirely. The web validator refuses them for the same reason (the OCTET
     * alternation in client/src/services/hubSwitch.js).
     *
     * Loopback is deliberately NOT included, unlike the web's list. There it can
     * legitimately be the same machine serving the page; on a captain's tablet the hub
     * is always the counter PC, and accepting 127.0.0.1 would let anything listening
     * locally on the tablet act as the till's server.
     */
    private fun isPrivateIpv4(host: String): Boolean {
        val parts = host.split('.')
        if (parts.size != 4) return false
        val octets = IntArray(4)
        for (i in 0..3) {
            val p = parts[i]
            if (p.isEmpty() || p.length > 3) return false
            if (p.length > 1 && p[0] == '0') return false // octal-looking
            if (!p.all { it in '0'..'9' }) return false
            val v = p.toIntOrNull() ?: return false
            if (v > 255) return false
            octets[i] = v
        }
        return when {
            octets[0] == 10 -> true
            octets[0] == 172 && octets[1] in 16..31 -> true
            octets[0] == 192 && octets[1] == 168 -> true
            else -> false
        }
    }
}
