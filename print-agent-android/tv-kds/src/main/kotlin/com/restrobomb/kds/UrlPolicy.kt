package com.restrobomb.kds

import java.net.URI

/**
 * Only the paired server's own origin may load in the board's WebView. The
 * RbKds bridge is exposed to whatever page is loaded, so a link elsewhere must
 * open nowhere rather than inside the shell.
 */
fun isBoardUrl(url: String, serverUrl: String): Boolean = try {
    val u = URI(url); val s = URI(serverUrl.trimEnd('/'))
    u.scheme == s.scheme && u.host != null && u.host.equals(s.host, ignoreCase = true) && u.port == s.port
} catch (e: Exception) { false }
