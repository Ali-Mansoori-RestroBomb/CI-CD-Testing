package com.restrobomb.kds

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

data class ClaimResult(val token: String, val serverUrl: String)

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
 *   - a definitive rejection (wrong / expired / already-claimed code) returns
 *     null. Retrying cannot help: the operator has to ask the dashboard for a
 *     new code.
 *   - a transient failure (server unreachable, 5xx) throws. Retrying is exactly
 *     what helps, and [PairingViewModel] backs off and keeps trying — a kitchen
 *     TV routinely boots before its Wi-Fi is up.
 */
class PairingApi(private val post: suspend (String, String) -> String) {

    suspend fun claim(code: String, deviceId: String, appVersion: String): ClaimResult? {
        val body = JSONObject()
            .put("code", code)
            .put("deviceId", deviceId)
            .put("platform", "android_tv")
            .put("appVersion", appVersion)
            .toString()
        val raw = post("/api/v1/kds/pair/claim", body)
        val json = JSONObject(raw)
        if (json.has("error")) return null
        return ClaimResult(json.getString("token"), json.getString("serverUrl"))
    }
}

/**
 * The production [PairingApi.post]: a plain HTTPS POST against one origin.
 *
 * 4xx bodies are RETURNED, not thrown, so a rejected code reaches [PairingApi]
 * as `{"error": ...}` and becomes null. 5xx and I/O failures throw, so they are
 * retried instead of being mistaken for a bad code.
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
            if (status >= 500) throw IOException("Server error $status")
            text
        } finally {
            conn.disconnect()
        }
    }
}
