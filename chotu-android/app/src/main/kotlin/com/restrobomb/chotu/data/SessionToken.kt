package com.restrobomb.chotu.data

/** Name of the httpOnly auth cookie the dashboard sets on login (server/src/services/cookieAuth.js). */
const val AUTH_COOKIE = "rb_auth"

/**
 * The short-lived JWT the native layer uses for the socket handshake and for
 * posting utterances.
 *
 * There is no native login screen on purpose: the WebView hosts the real
 * dashboard, the staff member signs in exactly as they would in a browser, and
 * the native side lifts a token from that session via /auth/socket-token. One
 * login, one source of truth for who is signed in.
 *
 * The server issues these with a 15-minute life, against shifts that run ten
 * hours — so refreshing is not optional.
 */
data class SessionToken(
    val value: String,
    val issuedAtMs: Long,
    val lifetimeMs: Long,
) {
    val isUsable: Boolean get() = value.isNotEmpty()

    /**
     * Refresh at two-thirds of life rather than at expiry. Waiting until it
     * actually expires means the socket drops mid-shift and a whisper is lost;
     * refreshing early leaves several minutes of slack to retry in if the
     * kitchen wifi happens to be down at that moment.
     */
    fun needsRefresh(nowMs: Long): Boolean {
        if (!isUsable) return true
        return nowMs - issuedAtMs >= lifetimeMs * 2 / 3
    }

    companion object {
        val NONE = SessionToken("", 0, 0)
        const val DEFAULT_LIFETIME_MS = 15 * 60_000L
    }
}

/**
 * Pull the auth cookie out of the full cookie header CookieManager returns for a
 * host. Everything the dashboard has set comes back in one string.
 */
fun authCookieValue(cookieHeader: String?): String? {
    if (cookieHeader.isNullOrBlank()) return null
    return cookieHeader.split(';')
        .asSequence()
        .map { it.trim() }
        .firstOrNull { it.startsWith("$AUTH_COOKIE=") }
        ?.substringAfter('=')
        ?.takeIf { it.isNotEmpty() }
}
