package com.restrobomb.kds

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** The credential a paired screen keeps. */
data class ClaimResult(val token: String, val serverUrl: String)

/**
 * What the server said about a submitted code.
 *
 * [Rejected] carries the server's own words. "That code is not valid", "expired"
 * and "already claimed" are different problems with different fixes, and
 * flattening them into one house-written sentence is how an operator ends up
 * regenerating a code that was never the problem.
 */
sealed class ClaimOutcome {
    data class Paired(val result: ClaimResult) : ClaimOutcome()
    data class Rejected(val serverMessage: String) : ClaimOutcome()
}

/**
 * The claim rate limiter answered (5/min/IP, `kdsClaimRateLimit` in
 * pairing.routes.js). Transient — but every screen in a kitchen shares one NAT
 * IP, so pairing two TVs back to back trips it, and backing off by seconds will
 * not clear it. The caller waits out the window instead of calling the code dead.
 */
class ClaimRateLimitedException : IOException("rate limited")

/**
 * Something answered on that address, but not like a RestroBomb server: a
 * proxy's HTML error page, an empty 200, a JSON body with neither `token` nor
 * `error`. Almost always a mistyped origin — which must not read as "no
 * network", because the operator would sit waiting for a network that is fine.
 */
class NotOurServerException(detail: String) : IOException(detail)

/**
 * Claims a pairing code. [post] is injected so the whole flow is testable on the JVM
 * without a device — it takes (url, jsonBody) and returns the response body.
 *
 * The direction of the flow matters and is easy to get backwards: the code is
 * generated in the DASHBOARD (Settings -> Kitchen screens -> "Pair a kitchen
 * screen" -> POST /restaurants/me/kds/pair/start) and the owner types it HERE.
 * The TV never generates a code; it only ever submits one.
 *
 * Two failure modes, deliberately distinguished:
 *   - a definitive rejection comes back as [ClaimOutcome.Rejected]. Retrying
 *     cannot help: the operator has to ask the dashboard for a new code.
 *   - a transient failure (server unreachable, 5xx, 429, an unrecognisable
 *     answer) throws. Retrying is exactly what helps, and [PairingViewModel]
 *     backs off and keeps trying — a kitchen TV routinely boots before its
 *     Wi-Fi is up.
 */
class PairingApi(private val post: suspend (String, String) -> String) {

    suspend fun claim(code: String, deviceId: String, appVersion: String): ClaimOutcome {
        val body = JSONObject()
            .put("code", code)
            .put("deviceId", deviceId)
            .put("platform", "android_tv")
            .put("appVersion", appVersion)
            .toString()
        val raw = post("/api/v1/kds/pair/claim", body)

        val json = try {
            JSONObject(raw)
        } catch (_: Throwable) {
            throw NotOurServerException("response was not JSON")
        }

        json.optString("error").takeIf { it.isNotBlank() }
            ?.let { return ClaimOutcome.Rejected(it) }

        val token = json.optString("token").takeIf { it.isNotBlank() }
            ?: throw NotOurServerException("response carried neither token nor error")
        val serverUrl = json.optString("serverUrl")
        return ClaimOutcome.Paired(ClaimResult(token, serverUrl))
    }
}

/**
 * The production [PairingApi.post]: a plain HTTPS POST against one origin.
 *
 * 4xx bodies other than 429 are RETURNED, not thrown, so a rejected code reaches
 * [PairingApi] as `{"error": ...}` and the server's wording survives. 429, 5xx
 * and I/O failures throw, so they are retried instead of being mistaken for a
 * bad code.
 */
class HttpPoster(private val origin: String) {

    suspend fun post(path: String, jsonBody: String): String = withContext(Dispatchers.IO) {
        val conn = (URL(origin.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 10_000
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            conn.outputStream.use { it.write(jsonBody.toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            when {
                status == HTTP_TOO_MANY_REQUESTS -> throw ClaimRateLimitedException()
                status >= 500 -> throw IOException("Server error $status")
                else -> text
            }
        } finally {
            conn.disconnect()
        }
    }

    private companion object {
        /** java.net.HttpURLConnection has no constant for it. */
        const val HTTP_TOO_MANY_REQUESTS = 429
    }
}
