package com.restrobomb.kds

import java.net.URI

/**
 * Only the paired server's own origin may load in the board's WebView. The
 * RbKds bridge is exposed to whatever page is loaded, so a link elsewhere must
 * open nowhere rather than inside the shell.
 */
fun isBoardUrl(url: String, serverUrl: String): Boolean = try {
    val u = URI(url); val s = URI(serverUrl.trimEnd('/'))
    u.scheme == s.scheme && u.host != null && u.host.equals(s.host, ignoreCase = true) &&
        effectivePort(u) == effectivePort(s)
} catch (e: Exception) { false }

/** -1 (no port written) means the scheme's default, so https://h and https://h:443 are one origin. */
private fun effectivePort(u: URI): Int = when {
    u.port != -1 -> u.port
    u.scheme.equals("https", ignoreCase = true) -> 443
    u.scheme.equals("http", ignoreCase = true) -> 80
    else -> -1
}
