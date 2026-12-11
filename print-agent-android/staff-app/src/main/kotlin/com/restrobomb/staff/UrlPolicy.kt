package com.restrobomb.staff

import java.net.URI

/**
 * What the staff WebView may load: https, same host and port as the configured server,
 * nothing else. Everything else is handed to the system browser by StaffActivity.
 *
 * Decided by PARSING with `java.net.URI` (not string matching, not `android.net.Uri`):
 * userinfo tricks like `https://app.restrobomb.com@evil.com` have a host of evil.com,
 * and userinfo is refused outright anyway. Same reasoning as :pos-shell's UrlPolicy.
 */
object UrlPolicy {

    /** True when [url] may be loaded inside the WebView. */
    fun allows(url: String?, serverUrl: String): Boolean {
        val target = parse(url) ?: return false
        return sameOrigin(target, parse(serverUrl) ?: return false)
    }

    /**
     * True when [origin] (as WebChromeClient hands it to onPermissionRequest, e.g.
     * `https://app.restrobomb.com/`) is our server. Gates camera access.
     */
    fun isServerOrigin(origin: String?, serverUrl: String): Boolean = allows(origin, serverUrl)

    private fun sameOrigin(a: URI, b: URI): Boolean =
        a.host.equals(b.host, ignoreCase = true) && portOf(a) == portOf(b)

    private fun portOf(u: URI): Int = if (u.port == -1) 443 else u.port

    private fun parse(raw: String?): URI? {
        if (raw.isNullOrBlank()) return null
        val uri = try { URI(raw.trim()) } catch (_: Throwable) { return null }
        if (!"https".equals(uri.scheme, ignoreCase = true)) return null
        if (uri.rawUserInfo != null) return null
        if (uri.host.isNullOrEmpty()) return null
        return uri
    }
}
