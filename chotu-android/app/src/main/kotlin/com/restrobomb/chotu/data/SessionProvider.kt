package com.restrobomb.chotu.data

import android.util.Log
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Turns the WebView's login into a token the native layer can use.
 *
 * The dashboard sets an httpOnly cookie; a native socket handshake needs a bearer
 * token (order.socket.js reads `handshake.auth.token`). /auth/socket-token bridges
 * the two: authenticated by the cookie, returns a short-lived JWT.
 *
 * This is why there is no second login screen — the staff member signs in once,
 * on the real dashboard, and everything native follows from that session.
 */
class SessionProvider(
    private val baseUrl: String,
    private val cookieFor: (String) -> String? = { CookieManager.getInstance().getCookie(it) },
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    @Volatile
    var token: SessionToken = SessionToken.NONE
        private set

    val isSignedIn: Boolean get() = authCookieValue(cookieFor(baseUrl)) != null

    /** @return a usable token, refreshing if needed. Null when nobody is signed in. */
    fun ensureToken(): SessionToken? {
        val current = token
        if (current.isUsable && !current.needsRefresh(nowMs())) return current
        return refresh()
    }

    private fun refresh(): SessionToken? {
        val cookie = authCookieValue(cookieFor(baseUrl)) ?: run {
            // Not signed in yet — expected on first launch, not an error.
            token = SessionToken.NONE
            return null
        }
        return try {
            val conn = (URL("$baseUrl/api/v1/auth/socket-token").openConnection() as HttpURLConnection)
                .apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Cookie", "$AUTH_COOKIE=$cookie")
                }
            try {
                if (conn.responseCode !in 200..299) {
                    Log.w(TAG, "socket-token refused: HTTP ${conn.responseCode}")
                    return null
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val value = JSONObject(body).optString("token")
                if (value.isEmpty()) return null
                SessionToken(value, nowMs(), SessionToken.DEFAULT_LIFETIME_MS)
                    .also { token = it }
            } finally {
                conn.disconnect()
            }
        } catch (e: Exception) {
            // Keep the old token: it may still have minutes left, and a transient
            // wifi drop should not sign the earpiece out mid-service.
            Log.w(TAG, "socket-token refresh failed: ${e.message}")
            null
        }
    }

    private companion object { const val TAG = "ChotuSession" }
}
